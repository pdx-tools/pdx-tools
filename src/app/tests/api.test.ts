import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { fetchOk, fetchOkJson, sendJsonAs } from "@/lib/fetch";
import { check } from "@/lib/isPresent";
import { userId } from "@/lib/auth";
import { eu4AchievementBests, eu4Saves, eu5Saves, users } from "@/server-lib/db/schema";
import type { NewEu5Save, NewSave, UserSaves } from "@/server-lib/db";
import { beforeEach, expect, test } from "vitest";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { REPROCESS_MAX_ENTRIES } from "@/server-lib/models";
import type { ReprocessResponse, SavePostResponse } from "@/server-lib/models";
import { pdxFns } from "@/server-lib/functions";
import type { AchievementApiResponse } from "@/routes/api.achievements.$achievementId";
import type { FeedResponse } from "@/routes/api.feed";
import type { CampaignResponse } from "@/routes/api.campaign";
import type { PdxSession } from "@/server-lib/auth/session";
import type { SaveResponse } from "@/server-lib/fn/save";
import type { NewKeyResponse } from "@/services/appApi";
import type { UserFeaturesResponse } from "@/routes/api.admin.users.$userId.features";
import type { LatestPodium } from "@/server-lib/fn/achievement";
import { appUrl, parseApiUrl, readSaveFixture, resetDb, withDb } from "./support";

beforeEach(resetDb);

// Save files live in the Worker's local R2 simulation (miniflare), which is only
// reachable from inside the Worker. Save ids are random (genId), so leftover
// objects can't collide across tests and an explicit per-test purge is
// unnecessary — the db reset above is enough.

const pdxUrl = (path: string) => `${appUrl}${path}`;

async function getNewCookies(): Promise<string> {
  const resp = await fetchOk(pdxUrl("/api/login/steam-callback"), {
    redirect: "manual",
  });
  return check(resp.headers.get("set-cookie"));
}

class HttpClient {
  private constructor(private cookies: string) {}

  async uploadSaveHeaders(filepath: string, headers: RequestInit["headers"]) {
    const data = await readSaveFixture("eu4", filepath);
    const file = new Blob([data], { type: "application/octet-stream" });

    return await fetchOkJson<SavePostResponse>(pdxUrl("/api/saves"), {
      method: "POST",
      body: file,
      headers: {
        ...headers,
        cookie: this.cookies,
      },
    });
  }

  async uploadSaveCore<T extends object>(filepath: string, metadata?: T) {
    const data = await readSaveFixture("eu4", filepath);
    const file = new Blob([data], { type: "application/octet-stream" });

    const meta = JSON.stringify({
      aar: "",
      filename: "myfile.eu4",
      content_type: "application/zip",
      ...metadata,
    });

    const formData = new FormData();
    formData.append("file", file);
    formData.append("metadata", meta);

    return await fetch(pdxUrl("/api/saves"), {
      method: "POST",
      headers: {
        cookie: this.cookies,
      },
      body: formData,
    });
  }

  public async uploadSave<T extends object>(filepath: string, metadata?: T) {
    const resp = await this.uploadSaveCore(filepath, metadata);

    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`failed to upload (${resp.status}): ${body}`);
    }

    return await resp.json<SavePostResponse>();
  }

  public async uploadSaveReq(filepath: string) {
    return await this.uploadSaveCore(filepath);
  }

  /** Upload an EU5 save as a bare zstd body with the metadata in headers. */
  async uploadEu5SaveReq(filepath: string, filename = "myfile.eu5") {
    const data = zstdCompressSync(await readSaveFixture("eu5", filepath));
    return await fetch(pdxUrl("/api/eu5/saves"), {
      method: "POST",
      body: new Blob([data]),
      headers: {
        "Content-Type": "application/zstd",
        "pdx-tools-filename": encodeURIComponent(filename),
        cookie: this.cookies,
      },
    });
  }

  public async uploadEu5Save(filepath: string, filename?: string) {
    const resp = await this.uploadEu5SaveReq(filepath, filename);
    if (!resp.ok) {
      throw new Error(`failed to upload (${resp.status}): ${await resp.text()}`);
    }
    return await resp.json<SavePostResponse>();
  }

  public async getReq(path: string) {
    return await fetch(pdxUrl(path), {
      headers: {
        cookie: this.cookies,
      },
    });
  }

  public async get<T>(path: string): Promise<T> {
    return fetchOkJson(pdxUrl(path), { headers: { cookie: this.cookies } });
  }

  public async post<T>(path: string, data?: unknown): Promise<T> {
    return await sendJsonAs<T>(pdxUrl(path), {
      body: data,
      headers: {
        Cookie: this.cookies,
      },
    });
  }

  public async delete(path: string): Promise<void> {
    await fetchOk(pdxUrl(path), {
      method: "DELETE",
      headers: {
        Cookie: this.cookies,
      },
    });
  }

  public async patch(path: string, data: unknown): Promise<void> {
    await fetchOk(pdxUrl(path), {
      method: "PATCH",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
        Cookie: this.cookies,
      },
    });
  }

  public get cookieHeader() {
    return this.cookies;
  }

  public static async create() {
    const cookie = await getNewCookies();
    return new HttpClient(cookie.substring(0, cookie.indexOf(";") + 1));
  }
}

const fns = pdxFns({ endpoint: parseApiUrl });

async function parseFile(path: string) {
  const fileData = await readSaveFixture("eu4", path);
  const data = await fns.parseSave(fileData);

  if (data.kind !== "Parsed") {
    throw new Error("unable to parse");
  } else {
    return data;
  }
}

test("same campaign", async () => {
  // Uploading 3 saves from the same campaign
  const client = await HttpClient.create();

  const startPath = "ita2.eu4";
  const midPath = "ita2_later.eu4";
  const endPath = "ita2_later13.eu4";

  const start = await parseFile(startPath);
  const mid = await parseFile(midPath);
  const end = await parseFile(endPath);

  // sanity check to ensure we're dealing with the files from the same campaign
  expect(start.playthrough_id).toBe(mid.playthrough_id);
  expect(mid.playthrough_id).toBe(end.playthrough_id);

  // Sanity check that these are separate files
  expect(start.hash).not.toBe(mid.hash);
  expect(mid.hash).not.toBe(end.hash);

  // Now upload the halfway save. We should still be able to upload the later one
  const midUpload = await client.uploadSave(midPath);
  expect(midUpload.save_id).toBeDefined();

  const endUpload = await client.uploadSave(endPath);
  expect(endUpload.save_id).toBeDefined();

  const startUpload = await client.uploadSave(startPath);
  expect(startUpload.save_id).toBeDefined();

  // When retrieving the achievements, we should only see the save with the earliest date
  const achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievementLeaderboard.saves).toHaveLength(1);
  expect(achievementLeaderboard.saves[0].id).toEqual(startUpload.save_id);

  // But all saves will be exposed when viewing user saves
  const userProfile = await client.get<UserSaves>("/api/users/100");
  expect(userProfile.saves).toHaveLength(3);
  expect(userProfile.saves[0].id).toEqual(startUpload.save_id);
  expect(userProfile.saves[1].id).toEqual(endUpload.save_id);
  expect(userProfile.saves[2].id).toEqual(midUpload.save_id);
});

test("invalid ironman", async () => {
  const client = await HttpClient.create();

  const newSave = await client.uploadSaveReq("Ruskies.eu4");

  expect(newSave.status).toEqual(400);
  const data = await newSave.json();
  expect(data).toHaveProperty("name", "ValidationError");
  expect(data).toHaveProperty("msg", "unsupported patch: 1.28");
});

test("same playthrough id", async () => {
  // This test will ensure that content id will catch two saves from the
  // same playthrough with differing campaign id and not allow
  // duplicated achievements to be detected.

  const client = await HttpClient.create();
  const startPath = "arda-shahansha.eu4";
  const midPath = "arda-persia.eu4";

  const start = await parseFile(startPath);
  const mid = await parseFile(midPath);

  // sanity check to ensure we're dealing with the files that have different
  // campaign id but same playthrough_id
  expect(start.playthrough_id).toBe(mid.playthrough_id);

  const shahansha = await client.uploadSave(startPath);
  const persia = await client.uploadSave(midPath);
  expect(persia.save_id).toBeDefined();

  // When retrieving the shahanshah achievement we should only see the start data
  const achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/89");
  expect(achievementLeaderboard.saves).toHaveLength(1);
  expect(achievementLeaderboard.saves[0].id).toEqual(shahansha.save_id);

  const newest = await client.get<FeedResponse>("/api/feed");
  // Both uploads belong to one playthrough by one user: one campaign.
  expect(newest.campaigns).toHaveLength(1);
  expect(newest.campaigns[0]).toMatchObject({
    game: "eu4",
    save_count: 2,
    furthest: { game_difficulty: "Normal" },
  });
});

test("campaign feed folds, splits, and pages campaigns", async () => {
  // Rows go into the database directly: the feed only reads them, and saves
  // from more than one uploader need more than the one test login.
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
  const eu4 = (
    id: string,
    user: string,
    playthroughId: string,
    players: string[],
    date: string,
    minute: number,
  ): NewSave => ({
    id,
    createdOn: at(minute),
    filename: `${id}.eu4`,
    userId: userId(user),
    hash: id,
    date,
    days: 0,
    playerTag: "FRA",
    saveVersionFirst: 1,
    saveVersionSecond: 37,
    saveVersionThird: 0,
    saveVersionFourth: 0,
    achieveIds: [],
    players,
    gameDifficulty: "normal",
    playthroughId,
  });
  const eu5 = (id: string, date: string, minute: number): NewEu5Save => ({
    id,
    createdOn: at(minute),
    filename: `${id}.eu5`,
    userId: userId("u1"),
    hash: id,
    date,
    playthroughId: "e",
    playthroughName: "Castile",
    players: ["a"],
    versionMajor: 1,
    versionMinor: 0,
    versionPatch: 0,
  });

  await withDb(async (db) => {
    await db.insert(users).values([
      { userId: userId("u1"), steamId: "s1", steamName: "Alice" },
      { userId: userId("u2"), steamId: "s2", steamName: "Bob" },
    ]);
    await db.insert(eu4Saves).values([
      // Multiplayer: one campaign across both uploaders.
      eu4("mp1", "u1", "mp", ["a", "b"], "1445-01-01", 1),
      eu4("mp2", "u2", "mp", ["a", "b"], "1450-01-01", 3),
      // Single player with a shared playthrough id: one campaign per uploader.
      eu4("solo1", "u1", "solo", ["a"], "1500-01-01", 2),
      eu4("solo2", "u2", "solo", ["b"], "1500-01-01", 4),
    ]);
    // The newest upload is not the furthest save.
    await db.insert(eu5Saves).values([eu5("e1", "1400-01-01", 0), eu5("e2", "1340-01-01", 5)]);
  });

  const client = await HttpClient.create();
  const first = await client.get<FeedResponse>("/api/feed?pageSize=2");
  expect(first.campaigns.map((x) => x.key)).toEqual(["e:u1", "solo:u2"]);
  expect(first.campaigns[0]).toMatchObject({
    save_count: 2,
    first_date: "1340-01-01",
    latest_date: "1400-01-01",
    furthest: { id: "e1" },
  });
  expect(first.cursor).toBeDefined();

  const cursor = encodeURIComponent(first.cursor ?? "");
  const second = await client.get<FeedResponse>(`/api/feed?pageSize=2&cursor=${cursor}`);
  expect(second.campaigns.map((x) => x.key)).toEqual(["mp", "solo:u1"]);
  expect(second.campaigns[0]).toMatchObject({
    save_count: 2,
    multiplayer: true,
    furthest: { id: "mp2" },
    contributors: [
      { user_id: "u2", user_name: "Bob" },
      { user_id: "u1", user_name: "Alice" },
    ],
  });
  expect(second.cursor).toBeUndefined();

  const eu5Only = await client.get<FeedResponse>("/api/feed?game=eu5");
  expect(eu5Only.campaigns.map((x) => x.key)).toEqual(["e:u1"]);

  const bob = await client.get<FeedResponse>("/api/feed?user=u2");
  expect(bob.campaigns.map((x) => x.key)).toEqual(["solo:u2", "mp"]);

  const campaign = await client.get<CampaignResponse>("/api/campaign?game=eu4&key=mp");
  expect(campaign.saves.map((x) => x.id)).toEqual(["mp2", "mp1"]);
  expect(campaign.truncated).toBe(false);

  const badCursor = await client.getReq("/api/feed?cursor=yesterday");
  expect(badCursor.status).toBe(400);
  const { name, msg } = (await badCursor.json()) as { name: string; msg: string };
  expect(name).toBe("ValidationError");
  expect(Object.keys(JSON.parse(msg))).toEqual(["cursor"]);
});

test("same playthrough disjoint set", async () => {
  // This test will ensure that saves from the same playthrough that
  // have a disjoint set of completed achievements can both be uploaded

  const client = await HttpClient.create();
  const tatarPath = "tartartar.eu4";
  const goldenPath = "tartar-gold.eu4";

  const tatar = await parseFile(tatarPath);
  const golden = await parseFile(goldenPath);

  // sanity check to ensure we're dealing with the files with same playthrough id
  expect(tatar.playthrough_id).toBe(golden.playthrough_id);

  const tatarUpload = await client.uploadSave(tatarPath);
  expect(tatarUpload.save_id).toBeDefined();

  const goldenUpload = await client.uploadSave(goldenPath);
  expect(goldenUpload.save_id).toBeDefined();
});

test("reject duplicate uploads", async () => {
  const client = await HttpClient.create();
  const tatarPath = "tartartar.eu4";

  const tatarUpload = await client.uploadSave(tatarPath);
  expect(tatarUpload.save_id).toBeDefined();

  const duplicate = await client.uploadSaveReq(tatarPath);
  expect(duplicate.status).toBe(400);
  expect(await duplicate.json()).toMatchObject({
    name: "SaveExistsError",
    save_id: tatarUpload.save_id,
  });
});

test("eu5 upload, file download, and delete", async () => {
  // The test user is an admin, which passes the eu5-upload feature gate.
  const client = await HttpClient.create();
  const upload = await client.uploadEu5Save("debug-1.4.eu5", "Ostsiedlung ünd Co.eu5");
  expect(upload.save_id).toBeDefined();

  const file = await fetch(pdxUrl(`/api/eu5/saves/${upload.save_id}/file`));
  expect(file.status).toBe(200);
  expect(file.headers.get("content-type")).toBe("application/zstd");
  const stored = zstdDecompressSync(Buffer.from(await file.arrayBuffer()));
  expect(stored.equals(await readSaveFixture("eu5", "debug-1.4.eu5"))).toBe(true);

  const profile = await client.get<UserSaves>("/api/users/100");
  expect(profile.eu5_saves).toHaveLength(1);
  expect(profile.eu5_saves[0].filename).toBe("Ostsiedlung ünd Co.eu5");

  const duplicate = await client.uploadEu5SaveReq("debug-1.4.eu5");
  expect(duplicate.status).toBe(400);
  expect(await duplicate.json()).toMatchObject({
    name: "SaveExistsError",
    save_id: upload.save_id,
  });

  await client.delete(`/api/eu5/saves/${upload.save_id}`);
  const gone = await client.getReq(`/api/eu5/saves/${upload.save_id}`);
  expect(gone.status).toBe(404);
  const after = await client.get<UserSaves>("/api/users/100");
  expect(after.eu5_saves).toEqual([]);
});

test("delete save", async () => {
  const client = await HttpClient.create();
  const ita1Path = "ita1.eu4";
  const kandyPath = "kandy2.bin.eu4";

  const kandy = await client.uploadSave(kandyPath);
  expect(kandy.save_id).toBeDefined();

  const ita1 = await client.uploadSave(ita1Path);
  expect(ita1.save_id).toBeDefined();

  await client.delete(`/api/saves/${ita1.save_id}`);

  let userProfile = await client.get<UserSaves>("/api/users/100");
  expect(userProfile.saves).toHaveLength(1);

  await client.delete(`/api/saves/${kandy.save_id}`);

  userProfile = await client.get<UserSaves>("/api/users/100");
  expect(userProfile.saves).toHaveLength(0);

  const achievement = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievement.saves).toHaveLength(0);

  const kandy2 = await client.uploadSave(kandyPath);
  expect(kandy2.save_id).not.toBe(kandy.save_id);
});

test("edit save details", async () => {
  const client = await HttpClient.create();
  const { save_id } = await client.uploadSave("ita1.eu4", { aar: "hello world" });
  const path = `/api/saves/${save_id}`;
  const details = async () => {
    const { aar, filename } = await client.get<SaveResponse>(path);
    return { aar, filename };
  };
  expect(await details()).toEqual({ aar: "hello world", filename: "myfile.eu4" });

  // A patch changes only the fields it has.
  await client.patch(path, { filename: "renamed.eu4" });
  expect(await details()).toEqual({ aar: "hello world", filename: "renamed.eu4" });
  const longest = "a".repeat(5000);
  await client.patch(path, { aar: longest });
  expect(await details()).toEqual({ aar: longest, filename: "renamed.eu4" });
  await client.patch(path, { aar: null });
  expect(await details()).toEqual({ aar: null, filename: "renamed.eu4" });

  const rejected = [
    JSON.stringify({ aar: "a".repeat(5001) }),
    JSON.stringify({ aar: "valid", filename: "a/b.eu4" }),
    JSON.stringify({ filename: null }),
    JSON.stringify({ filename: "a".repeat(256) }),
    "{}",
    "{",
  ];
  for (const body of rejected) {
    const resp = await fetch(pdxUrl(path), {
      method: "PATCH",
      body,
      headers: { "Content-Type": "application/json", Cookie: client.cookieHeader },
    });
    expect(resp.status, body.slice(0, 50)).toBe(400);
  }
  expect(await details()).toEqual({ aar: null, filename: "renamed.eu4" });
});

test("chinese supplementary", async () => {
  const client = await HttpClient.create();
  const path = "chinese-supplementary.eu4";
  const newSave = await client.uploadSave(path);
  const meta = await client.get<SaveResponse>(`/api/saves/${newSave.save_id}`);
  expect(meta.player_tag_name).toBe("Saluzzo");
});

test("plain saves", async () => {
  const client = await HttpClient.create();
  const path = "Granada1468_05_09.eu4.zst";
  const upload = await client.uploadSave(path, {
    content_type: "application/zstd",
  });
  const fileReq = await client.getReq(`/api/saves/${upload.save_id}/file`);
  const save = await fns.parseSave(await fileReq.arrayBuffer());
  expect(save.kind).toBe("Parsed");
  if (save.kind == "Parsed") {
    expect(save.encoding).toBe("text");
  }
});

test("get profile", async () => {
  const client = await HttpClient.create();
  const profile = await client.get<PdxSession>("/api/profile");
  expect(profile).toHaveProperty("userId", "100");
});

test("get profile with api key", async () => {
  const client = await HttpClient.create();
  const key = await client.post<NewKeyResponse>("/api/key", undefined);

  const kandyPath = "kandy2.bin.eu4";

  const kandy = await client.uploadSave(kandyPath);
  expect(kandy.save_id).toBeDefined();

  await fetchOk(pdxUrl(`/api/saves/${kandy.save_id}`), {
    method: "DELETE",
    headers: {
      Authorization: "Basic " + Buffer.from(`100:${key.api_key}`).toString("base64"),
    },
  });

  const newest = await client.get<FeedResponse>("/api/feed");
  expect(newest.campaigns).toHaveLength(0);
});

test("admin grants and revokes a feature", async () => {
  const client = await HttpClient.create();

  const before = await client.get<UserFeaturesResponse>("/api/admin/users/100/features");
  expect(before.features).toEqual([]);

  await client.patch("/api/admin/users/100/features", { feature: "eu5-upload", enabled: true });
  // Granting twice lands in the same state.
  await client.patch("/api/admin/users/100/features", { feature: "eu5-upload", enabled: true });
  const granted = await client.get<UserFeaturesResponse>("/api/admin/users/100/features");
  expect(granted.features).toEqual(["eu5-upload"]);

  await client.patch("/api/admin/users/100/features", { feature: "eu5-upload", enabled: false });
  const revoked = await client.get<UserFeaturesResponse>("/api/admin/users/100/features");
  expect(revoked.features).toEqual([]);

  const unknown = await fetch(pdxUrl("/api/admin/users/100/features"), {
    method: "PATCH",
    body: JSON.stringify({ feature: "not-a-feature", enabled: true }),
    headers: { "Content-Type": "application/json", Cookie: client.cookieHeader },
  });
  expect(unknown.status).toBe(400);

  const malformed = await fetch(pdxUrl("/api/admin/users/100/features"), {
    method: "PATCH",
    body: "{",
    headers: { "Content-Type": "application/json", Cookie: client.cookieHeader },
  });
  expect(malformed.status).toBe(400);

  const missing = await fetch(pdxUrl("/api/admin/users/does-not-exist/features"), {
    headers: { Cookie: client.cookieHeader },
  });
  expect(missing.status).toBe(404);

  const missingChange = await fetch(pdxUrl("/api/admin/users/does-not-exist/features"), {
    method: "PATCH",
    body: JSON.stringify({ feature: "eu5-upload", enabled: true }),
    headers: { "Content-Type": "application/json", Cookie: client.cookieHeader },
  });
  expect(missingChange.status).toBe(404);
});

test("user page lists eu5 saves", async () => {
  const client = await HttpClient.create();
  const profile = await client.get<UserSaves>("/api/users/100");
  expect(profile.eu5_saves).toEqual([]);
});

test("admin rebalance", async () => {
  const client = await HttpClient.create();

  // test with empty database
  await client.post("/api/admin/rebalance");

  // upload a save at patch 1.29 and recalculate the score
  // if EU4 ever gets to 1.243
  const midUpload = await client.uploadSave("ita2.eu4");
  expect(midUpload.save_id).toBeDefined();

  // test with empty database
  await client.post("/api/admin/rebalance?__patch_override_for_testing=243");

  const achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievementLeaderboard.saves).toHaveLength(1);
  expect(achievementLeaderboard.saves[0].patch).toBe("1.29");
  expect(achievementLeaderboard.saves[0].days).toBe(30527);
  expect(achievementLeaderboard.saves[0].weighted_score?.days).toBe(683804);
});

test("api post new save", async () => {
  const client = await HttpClient.create();
  const path = "Granada1468_05_09.eu4.zst";
  const upload = await client.uploadSaveHeaders(path, {
    "pdx-tools-filename": "granada.eu4",
    "Content-Type": "application/zstd",
  });

  // The save is not ironman, so it has no achievements, which the upload
  // stores as an empty list.
  expect((await parseFile(path)).achievements).toBeNull();
  const [row] = await withDb((db) =>
    db
      .select({ achieveIds: eu4Saves.achieveIds })
      .from(eu4Saves)
      .where(eq(eu4Saves.id, upload.save_id)),
  );
  expect(row.achieveIds).toEqual([]);
});

test("leaderboard disqualification", async () => {
  const client = await HttpClient.create();
  const ita1Path = "ita1.eu4";

  // Upload a save with achievement 18
  const upload = await client.uploadSave(ita1Path);
  expect(upload.save_id).toBeDefined();

  // Verify save appears on achievement leaderboard
  let achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievementLeaderboard.saves).toHaveLength(1);
  expect(achievementLeaderboard.saves[0].id).toEqual(upload.save_id);

  // Verify save detail includes leaderboard_qualified field (defaults to true)
  let saveDetail = await client.get<SaveResponse>(`/api/saves/${upload.save_id}`);
  expect(saveDetail.leaderboard_qualified).toBe(true);

  // Disqualify the save from leaderboards
  await client.patch(`/api/saves/${upload.save_id}`, {
    leaderboard_qualified: false,
  });

  // Verify save no longer appears on achievement leaderboard
  achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievementLeaderboard.saves).toHaveLength(0);

  // Verify save detail reflects disqualification
  saveDetail = await client.get<SaveResponse>(`/api/saves/${upload.save_id}`);
  expect(saveDetail.leaderboard_qualified).toBe(false);

  // Re-qualify the save for leaderboards
  await client.patch(`/api/saves/${upload.save_id}`, {
    leaderboard_qualified: true,
  });

  // Verify save reappears on achievement leaderboard
  achievementLeaderboard = await client.get<AchievementApiResponse>("/api/achievements/18");
  expect(achievementLeaderboard.saves).toHaveLength(1);
  expect(achievementLeaderboard.saves[0].id).toEqual(upload.save_id);

  // Verify save detail reflects re-qualification
  saveDetail = await client.get<SaveResponse>(`/api/saves/${upload.save_id}`);
  expect(saveDetail.leaderboard_qualified).toBe(true);
});

/** Achievement 18 is a real leaderboard, so its API route resolves. */
const BOARD = 18;

/**
 * A qualified EU4 save of `BOARD`, written to the database directly. The
 * leaderboard reads only these columns, so no save file is needed.
 */
function boardSave(id: string, playthroughId: string, scoreDays: number, minute: number): NewSave {
  return {
    id,
    createdOn: new Date(Date.UTC(2026, 0, 1, 0, minute)),
    filename: `${id}.eu4`,
    userId: userId("u1"),
    hash: id,
    date: "1500-01-01",
    days: scoreDays,
    scoreDays,
    playerTag: "FRA",
    saveVersionFirst: 1,
    saveVersionSecond: 37,
    saveVersionThird: 0,
    saveVersionFourth: 0,
    achieveIds: [BOARD],
    players: ["a"],
    gameDifficulty: "normal",
    playthroughId,
  };
}

async function insertBoardSaves(saves: NewSave[]) {
  await withDb(async (db) => {
    await db.insert(users).values({ userId: userId("u1"), steamId: "s1", steamName: "Alice" });
    await db.insert(eu4Saves).values(saves);
  });
}

async function boardIds(client: HttpClient) {
  const board = await client.get<AchievementApiResponse>(`/api/achievements/${BOARD}`);
  return board.saves.map((x) => x.id);
}

test("achievement bests follow deletes, ties, and updates", async () => {
  await insertBoardSaves([
    // One playthrough: the best of its three saves takes the place.
    boardSave("p1-early", "p1", 100, 0),
    boardSave("p1-late", "p1", 100, 1),
    boardSave("p1-slow", "p1", 200, 2),
    // Equal days: the earlier upload goes first, then the lower id.
    boardSave("p3", "p3", 150, 4),
    boardSave("p4", "p4", 150, 3),
    boardSave("p2", "p2", 150, 3),
  ]);

  const client = await HttpClient.create();
  expect(await boardIds(client)).toEqual(["p1-early", "p2", "p4", "p3"]);

  // A deleted best gives its place to the next save of the playthrough.
  await client.delete("/api/saves/p1-early");
  expect(await boardIds(client)).toEqual(["p1-late", "p2", "p4", "p3"]);
  await client.delete("/api/saves/p1-late");
  expect(await boardIds(client)).toEqual(["p2", "p4", "p3", "p1-slow"]);

  // An update to a column the leaderboard does not read leaves the rows as
  // they are. A row that the trigger wrote again would have a new xmin.
  const versions = () =>
    withDb((db) =>
      db
        .select({ save: eu4AchievementBests.saveId, xmin: sql<string>`xmin::text` })
        .from(eu4AchievementBests)
        .orderBy(asc(eu4AchievementBests.saveId)),
    );
  const before = await versions();
  await withDb((db) => db.update(eu4Saves).set({ filename: "renamed.eu4", aar: "notes" }));
  expect(await versions()).toEqual(before);

  // A faster run and a disqualification both move the board.
  await withDb(async (db) => {
    await db.update(eu4Saves).set({ scoreDays: 50 }).where(eq(eu4Saves.id, "p3"));
    await db
      .update(eu4Saves)
      .set({ leaderboardQualified: false })
      .where(inArray(eu4Saves.id, ["p2", "p1-slow"]));
  });
  expect(await boardIds(client)).toEqual(["p3", "p4"]);
});

test("achievement bests rebuild after a bulk update", async () => {
  // More rows than the per-pair rebuild takes, so the trigger rebuilds the
  // whole table.
  const count = 1001;
  const ids = Array.from({ length: count }, (_, i) => `bulk${String(i).padStart(4, "0")}`);
  await insertBoardSaves(ids.map((id, i) => boardSave(id, id, 1000 + i, 0)));

  const client = await HttpClient.create();
  expect(await boardIds(client)).toEqual(ids);

  // Reverse the order of the board in one statement.
  await withDb((db) =>
    db.update(eu4Saves).set({ scoreDays: sql`${3000} - ${eu4Saves.scoreDays}` }),
  );
  expect(await boardIds(client)).toEqual(ids.toReversed());
});

test("reprocess changes only the fields of the update", async () => {
  await insertBoardSaves([
    boardSave("p1-best", "p1", 100, 0),
    {
      ...boardSave("p1-moved", "p1", 200, 1),
      playerTagName: "France",
      playerStartTag: "FRA",
      playerStartTagName: "France",
    },
    { ...boardSave("full", "p2", 300, 2), playerStartTag: "FRA" },
    boardSave("cleared", "p3", 400, 3),
    boardSave("same", "p4", 500, 4),
  ]);
  const client = await HttpClient.create();
  expect(await boardIds(client)).toEqual(["p1-best", "full", "cleared", "same"]);
  const xmin = () =>
    withDb((db) =>
      db
        .select({ xmin: sql<string>`xmin::text` })
        .from(eu4Saves)
        .where(eq(eu4Saves.id, "same")),
    );
  const sameBefore = await xmin();

  // `pdx-admin reprocess --reference` leaves out the fields that did not
  // change. Without it, every field is there, and `null` clears a field.
  const counts = await client.post<ReprocessResponse>("/api/admin/reprocess", [
    { saveId: "p1-moved", save: { playthrough_id: "p5" } },
    {
      saveId: "full",
      save: {
        hash: "full-new",
        date: "1600-02-03",
        days: 310,
        score_days: 320,
        player_tag: "TUR",
        player_tag_name: "Ottomans",
        player_start_tag: null,
        player_start_tag_name: "Anatolia",
        player_names: ["b", "c, d"],
        playthrough_id: "p2-new",
        achievements: [BOARD, 19],
        game_difficulty: "VeryHard",
        patch: { first: 2, second: 38, third: 4, fourth: 5 },
      },
    },
    { saveId: "cleared", save: { achievements: [] } },
    { saveId: "same", save: { playthrough_id: "p4", achievements: [BOARD], days: 500 } },
    { saveId: "unknown", save: { playthrough_id: "p6" } },
  ]);
  expect(counts).toEqual({ updated: 3, unchanged: 1, notFound: ["unknown"] });

  const rows = await withDb((db) =>
    db
      .select()
      .from(eu4Saves)
      .where(inArray(eu4Saves.id, ["cleared", "full", "p1-moved"]))
      .orderBy(asc(eu4Saves.id)),
  );
  expect(rows).toMatchObject([
    { id: "cleared", playthroughId: "p3", achieveIds: [] },
    {
      id: "full",
      hash: "full-new",
      date: "1600-02-03",
      days: 310,
      scoreDays: 320,
      playerTag: "TUR",
      playerTagName: "Ottomans",
      playerStartTag: null,
      playerStartTagName: "Anatolia",
      players: ["b", "c, d"],
      playthroughId: "p2-new",
      achieveIds: [BOARD, 19],
      gameDifficulty: "very_hard",
      saveVersionFirst: 2,
      saveVersionSecond: 38,
      saveVersionThird: 4,
      saveVersionFourth: 5,
    },
    {
      id: "p1-moved",
      playthroughId: "p5",
      achieveIds: [BOARD],
      playerTagName: "France",
      playerStartTag: "FRA",
      playerStartTagName: "France",
    },
  ]);
  // A save that leaves its playthrough takes its own place on the board.
  expect(await boardIds(client)).toEqual(["p1-best", "p1-moved", "full", "same"]);
  // A row that the update would not change is not written.
  expect(await xmin()).toEqual(sameBefore);
});

test("reprocess rejects a bad request and changes nothing", async () => {
  await insertBoardSaves([boardSave("a", "p1", 100, 0), boardSave("b", "p2", 200, 1)]);
  const client = await HttpClient.create();
  const change = { saveId: "a", save: { playthrough_id: "changed" } };
  const reprocess = (body: unknown) =>
    fetch(pdxUrl("/api/admin/reprocess"), {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Cookie: client.cookieHeader },
    });

  const rejected = [
    [change, { saveId: "b", save: { score_date: "1500.1.1" } }],
    [change, { saveId: "b", save: { days: "200" } }],
    [change, { saveId: "a", save: { days: 1 } }],
    Array.from({ length: REPROCESS_MAX_ENTRIES + 1 }, (_, i) => ({ saveId: `s${i}`, save: {} })),
  ];
  for (const body of rejected) {
    expect((await reprocess(body)).status).toBe(400);
  }

  // A database error in one entry undoes the others.
  const conflict = await reprocess([change, { saveId: "b", save: { hash: "a" } }]);
  expect(conflict.status).toBe(400);

  const rows = await withDb((db) =>
    db
      .select({ id: eu4Saves.id, playthroughId: eu4Saves.playthroughId })
      .from(eu4Saves)
      .orderBy(asc(eu4Saves.id)),
  );
  expect(rows).toEqual([
    { id: "a", playthroughId: "p1" },
    { id: "b", playthroughId: "p2" },
  ]);
});

test("latest podium needs three places", async () => {
  const client = await HttpClient.create();
  expect(await client.get<LatestPodium | null>("/api/achievements/latest-podium")).toBeNull();

  await insertBoardSaves([boardSave("gold", "p1", 100, 0), boardSave("silver", "p2", 200, 1)]);
  const partial = await client.getReq("/api/achievements/latest-podium");
  expect(partial.headers.get("cache-control")).toContain("max-age=");
  expect(await partial.json()).toBeNull();

  await withDb((db) => db.insert(eu4Saves).values(boardSave("bronze", "p3", 300, 2)));
  const full = await client.get<LatestPodium>("/api/achievements/latest-podium");
  expect(full.achievement.id).toBe(BOARD);
  expect(full.saves.map((x) => x.id)).toEqual(["gold", "silver", "bronze"]);
  expect(full.newSaveId).toBe("bronze");

  // A newer run off the podium does not count as the latest finish.
  await withDb((db) => db.insert(eu4Saves).values(boardSave("fourth", "p4", 400, 3)));
  const after = await client.get<LatestPodium>("/api/achievements/latest-podium");
  expect(after.newSaveId).toBe("bronze");

  // A newer run that takes a place does.
  await withDb((db) => db.insert(eu4Saves).values(boardSave("new-gold", "p5", 50, 4)));
  const moved = await client.get<LatestPodium>("/api/achievements/latest-podium");
  expect(moved.saves.map((x) => x.id)).toEqual(["new-gold", "gold", "silver"]);
  expect(moved.newSaveId).toBe("new-gold");
});

test("achievement index redirects to the hub", async () => {
  const resp = await fetch(pdxUrl("/eu4/achievements"), { redirect: "manual" });
  expect(resp.status).toBe(301);
  expect(new URL(check(resp.headers.get("location")), pdxUrl("/")).href).toBe(
    pdxUrl("/eu4#achievements"),
  );
});

test("unknown pages are not found and old site assets are gone", async () => {
  const page = await fetch(pdxUrl("/akp.php"));
  expect(page.status).toBe(404);
  expect(await page.text()).toContain("Page not found");

  const asset = await fetch(pdxUrl("/_next/static/media/302.f96d6560.png"));
  expect(asset.status).toBe(410);

  const retired = await fetch(pdxUrl("/assets/data-K5l5vNvI.bin"));
  expect(retired.status).toBe(404);
  expect(await retired.text()).toBe("Not found");
});

test("the server names the build that it serves", async () => {
  const resp = await fetch(pdxUrl("/api/version"));
  expect(resp.status).toBe(200);
});
