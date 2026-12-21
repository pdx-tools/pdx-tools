import { campaignKey, dbDifficulty, table, userView } from "@/server-lib/db";
import type { Eu5Save, Save } from "@/server-lib/db";
import { userId } from "@/lib/auth";
import { loadAchievements } from "@/server-lib/game";
import { and, count, desc, eq, gt, inArray, lt, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { DbConnection } from "../db/connection";

export const FeedGame = z.enum(["eu4", "eu5"]);
export type FeedGame = z.infer<typeof FeedGame>;

export const FeedSchema = z.object({
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .nullish()
    .transform((x) => x ?? 25),
  /** Latest upload of the last campaign on the previous page, as ISO 8601. */
  cursor: z.iso
    .datetime({ offset: true })
    .nullish()
    .transform((x) => (x ? new Date(x) : undefined)),
  game: FeedGame.nullish(),
  /** Filter to campaigns this user uploaded to. */
  user: z.string().transform(userId).nullish(),
});

export type FeedParams = z.infer<typeof FeedSchema>;

export const CampaignSchema = z.object({
  game: FeedGame,
  key: z.string().min(1),
});

const Contributor = z.object({ user_id: z.string().transform(userId), user_name: z.string() });
export type FeedContributor = z.infer<typeof Contributor>;

type SaveTable = typeof table.eu4Saves | typeof table.eu5Saves;

type GameConfig = {
  game: FeedGame;
  table: SaveTable;
};

/** The playthrough id that a campaign key was built from. */
function keyPlaythrough(key: string): string {
  return key.split(":", 1)[0] ?? key;
}

// Both games keep the save date as a zero-padded ISO 8601 date, which sorts
// in date order as text.
const eu4: GameConfig = { game: "eu4", table: table.eu4Saves };
const eu5: GameConfig = { game: "eu5", table: table.eu5Saves };

const games = { eu4, eu5 };

/**
 * The newest save of each campaign, newest first, one more than a page so
 * that the caller knows whether a next page exists.
 *
 * The scan walks `created_on` backwards and keeps a save only when the
 * campaign has no newer save. The anti-join looks the campaign up through
 * the playthrough index, so the scan stops as soon as the page is full
 * instead of aggregating every save.
 */
function latestSaves(
  db: DbConnection,
  { game, table: saves }: GameConfig,
  { pageSize, cursor, user }: FeedParams,
) {
  const s = alias(saves, "s");
  const newer = alias(saves, "newer");
  return db
    .select({
      game: sql<FeedGame>`${game}::text`.as("game"),
      id: s.id,
      playthroughId: s.playthroughId,
      userId: s.userId,
      campaignKey: campaignKey(s).as("campaign_key"),
      createdOn: s.createdOn,
    })
    .from(s)
    .where(
      and(
        cursor && lt(s.createdOn, cursor),
        user ? eq(s.userId, user) : undefined,
        notExists(
          db
            .select({ one: sql`1` })
            .from(newer)
            .where(
              and(
                eq(newer.playthroughId, s.playthroughId),
                eq(campaignKey(newer), campaignKey(s)),
                user ? eq(newer.userId, user) : undefined,
                gt(newer.createdOn, s.createdOn),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(s.createdOn))
    .limit(pageSize + 1);
}

/** One page of shared campaigns across games, ordered by latest upload. */
function feedQuery(db: DbConnection, params: FeedParams) {
  const eu4Latest = latestSaves(db, eu4, params);
  const eu5Latest = latestSaves(db, eu5, params);
  const latest =
    params.game === "eu4"
      ? eu4Latest
      : params.game === "eu5"
        ? eu5Latest
        : eu4Latest
            .unionAll(eu5Latest)
            .orderBy(desc(sql`created_on`))
            .limit(params.pageSize + 1);
  const page = db.$with("page").as(latest);

  // Aggregates over every save of the campaigns on the page. Each game
  // contributes its own rows, joined back through the playthrough index.
  const stats = ({ game, table: s }: GameConfig) => {
    // Every save of the campaign, furthest first. Two saves can share the
    // furthest date, so the newer upload of them comes first and the entry
    // keeps the same face between requests. Postgres computes the two
    // identical aggregates below one time.
    const furthestFirst = sql`array_agg(${s.id} ORDER BY ${s.date} DESC, ${s.createdOn} DESC)`;
    return db
      .select({
        // Named apart from `page.game`: drizzle refers to an aliased SQL
        // field by its bare name, and a join on `"game" = "game"` is
        // ambiguous.
        latestGame: sql<FeedGame>`${page.game}`.as("latest_game"),
        latestId: page.id,
        saveCount: count().as("save_count"),
        firstDate: sql<string>`min(${s.date})`.as("first_date"),
        latestDate: sql<string>`max(${s.date})`.as("latest_date"),
        // The save that got the furthest in the campaign, which is the one
        // the entry shows. It is not always the newest upload: a player
        // catching up on an old campaign uploads its saves in any order.
        furthestId: sql<string>`(${furthestFirst})[1]`.as("furthest_id"),
        saveIds: sql<string[]>`(${furthestFirst})[1:${sql.raw(String(CAMPAIGN_SAVE_LIMIT))}]`.as(
          "save_ids",
        ),
        contributors:
          sql<unknown>`jsonb_agg(DISTINCT jsonb_build_object('user_id', ${table.users.userId}, 'user_name', ${userView.userName}))`.as(
            "contributors",
          ),
      })
      .from(page)
      .innerJoin(
        s,
        and(eq(s.playthroughId, page.playthroughId), eq(campaignKey(s), page.campaignKey)),
      )
      .innerJoin(table.users, eq(table.users.userId, s.userId))
      .where(eq(page.game, game))
      .groupBy(page.game, page.id);
  };
  const campaigns = db.$with("campaigns").as(stats(eu4).unionAll(stats(eu5)));

  return (
    db
      .with(page, campaigns)
      .select({
        game: page.game,
        key: page.campaignKey,
        latestUpload: page.createdOn,
        saveCount: campaigns.saveCount,
        firstDate: campaigns.firstDate,
        latestDate: campaigns.latestDate,
        saveIds: campaigns.saveIds,
        contributors: campaigns.contributors,
        userName: userView.userName,
        eu4: table.eu4Saves,
        eu5: table.eu5Saves,
      })
      .from(page)
      .innerJoin(
        campaigns,
        and(eq(campaigns.latestGame, page.game), eq(campaigns.latestId, page.id)),
      )
      .leftJoin(
        table.eu4Saves,
        and(eq(page.game, "eu4"), eq(table.eu4Saves.id, campaigns.furthestId)),
      )
      .leftJoin(
        table.eu5Saves,
        and(eq(page.game, "eu5"), eq(table.eu5Saves.id, campaigns.furthestId)),
      )
      // The uploader shown is whoever shared the save on display, which in a
      // multiplayer campaign need not be whoever uploaded most recently.
      .innerJoin(
        table.users,
        eq(table.users.userId, sql`coalesce(${table.eu4Saves.userId}, ${table.eu5Saves.userId})`),
      )
      .orderBy(desc(page.createdOn))
  );
}

type FeedRow = Awaited<ReturnType<typeof feedQuery>>[number];

let achievementNames: Map<number, string> | undefined;

/**
 * The achievements of a save, each with its name for the icon's alt text.
 * An id without a known achievement has no leaderboard, so it is dropped.
 */
function namedAchievements(ids: readonly number[]) {
  achievementNames ??= new Map(loadAchievements().map((x) => [x.id, x.name]));
  return ids.flatMap((id) => {
    const name = achievementNames?.get(id);
    return name === undefined ? [] : [{ id, name }];
  });
}

export function toEu4Save(save: Save, userName: string) {
  return {
    game: "eu4" as const,
    id: save.id,
    upload_time: save.createdOn.toISOString(),
    date: save.date,
    filename: save.filename,
    playthrough_id: save.playthroughId,
    player_tag: save.playerTag,
    player_tag_name: save.playerTagName,
    player_start_tag: save.playerStartTag,
    player_start_tag_name: save.playerStartTagName,
    patch: `${save.saveVersionFirst}.${save.saveVersionSecond}.${save.saveVersionThird}.${save.saveVersionFourth}`,
    game_difficulty: dbDifficulty(save.gameDifficulty),
    achievements: namedAchievements(save.achieveIds),
    leaderboard_qualified: save.leaderboardQualified,
    players: save.players.length,
    user_id: save.userId,
    user_name: userName,
  };
}

function toEu5Save(save: Eu5Save, userName: string) {
  return {
    game: "eu5" as const,
    id: save.id,
    upload_time: save.createdOn.toISOString(),
    date: save.date,
    filename: save.filename,
    playthrough_id: save.playthroughId,
    playthrough_name: save.playthroughName,
    players: save.players,
    player_tag: save.playerTag,
    player_flag: save.playerFlag,
    player_country_name: save.playerCountryName,
    version_major: save.versionMajor,
    version_minor: save.versionMinor,
    version_patch: save.versionPatch,
    user_id: save.userId,
    user_name: userName,
  };
}

export type FeedSave = ReturnType<typeof toEu4Save> | ReturnType<typeof toEu5Save>;

/** The most saves of one campaign that a request returns. */
const CAMPAIGN_SAVE_LIMIT = 200;

/** The most saves of one campaign that a feed entry shows as frames. */
const SAMPLE_SIZE = 8;

/**
 * Spread `SAMPLE_SIZE` picks evenly across the ids, from the first to the
 * last. A long campaign then shows its whole span and not only its end.
 */
function sampleIds(ids: readonly string[]): string[] {
  if (ids.length <= SAMPLE_SIZE) {
    return [...ids];
  }

  const picks = new Set<number>();
  for (let i = 0; i < SAMPLE_SIZE; i++) {
    picks.add(Math.round((i * (ids.length - 1)) / (SAMPLE_SIZE - 1)));
  }
  return [...picks].sort((a, b) => a - b).flatMap((i) => ids[i] ?? []);
}

function toCampaign(row: FeedRow, sample: FeedSave[]) {
  const furthest =
    row.game === "eu4" && row.eu4
      ? toEu4Save(row.eu4, row.userName)
      : row.game === "eu5" && row.eu5
        ? toEu5Save(row.eu5, row.userName)
        : undefined;
  if (furthest === undefined) {
    throw new Error(`feed row ${row.key} has no ${row.game} save`);
  }

  const contributors = z.array(Contributor).parse(row.contributors);
  const others = contributors
    .filter((x) => x.user_id !== furthest.user_id)
    .sort((a, b) => a.user_name.localeCompare(b.user_name));
  return {
    game: row.game,
    key: row.key,
    multiplayer: furthest.game === "eu4" ? furthest.players > 1 : furthest.players.length > 1,
    save_count: row.saveCount,
    latest_upload: row.latestUpload.toISOString(),
    first_date: row.firstDate,
    latest_date: row.latestDate,
    // Whoever shared the save on display leads; the rest follow in name order.
    contributors: [{ user_id: furthest.user_id, user_name: furthest.user_name }, ...others],
    /** The save that reached the latest game date, not the newest upload. */
    furthest,
    /**
     * Up to eight saves spread across the campaign, oldest game date first.
     * The last one is `furthest`.
     */
    sample,
  };
}

export type FeedCampaign = ReturnType<typeof toCampaign>;

/** The saves with these ids, with the name of the user that uploaded each. */
async function savesByIds(db: DbConnection, game: FeedGame, ids: readonly string[]) {
  if (ids.length === 0) {
    return [];
  }

  const userName = userView.userName;
  if (game === "eu4") {
    const rows = await db
      .select({ save: table.eu4Saves, userName })
      .from(table.eu4Saves)
      .innerJoin(table.users, eq(table.users.userId, table.eu4Saves.userId))
      .where(inArray(table.eu4Saves.id, [...ids]));
    return rows.map((row) => toEu4Save(row.save, row.userName));
  }

  const rows = await db
    .select({ save: table.eu5Saves, userName })
    .from(table.eu5Saves)
    .innerJoin(table.users, eq(table.users.userId, table.eu5Saves.userId))
    .where(inArray(table.eu5Saves.id, [...ids]));
  return rows.map((row) => toEu5Save(row.save, row.userName));
}

/**
 * One page of shared campaigns across games, ordered by each campaign's
 * latest upload.
 */
export async function getFeed(db: DbConnection, params: FeedParams) {
  const all = await feedQuery(db, params);
  const rows = all.slice(0, params.pageSize);

  // One more query per game loads the saves that the entries show as frames.
  const samples = rows.map((row) => sampleIds([...row.saveIds].reverse()));
  const idsOf = (game: FeedGame) => rows.flatMap((row, i) => (row.game === game ? samples[i] : []));
  const saves = (
    await Promise.all([savesByIds(db, "eu4", idsOf("eu4")), savesByIds(db, "eu5", idsOf("eu5"))])
  ).flat();
  const savesById = new Map(saves.map((x) => [x.id, x]));

  const campaigns = rows.map((row, i) =>
    toCampaign(
      row,
      samples[i].flatMap((id) => savesById.get(id) ?? []),
    ),
  );
  const cursor = all.length > params.pageSize ? campaigns.at(-1)?.latest_upload : undefined;
  return { campaigns, cursor };
}

/**
 * The newest uploads of one campaign, newest first, up to
 * `CAMPAIGN_SAVE_LIMIT`. `truncated` is true when the campaign has more.
 * `hash` is of the save's uncompressed content, so it equals the content hash
 * that the browser computes for a local copy of the save.
 */
export async function getCampaignSaves(
  db: DbConnection,
  { game, key }: z.infer<typeof CampaignSchema>,
) {
  const { table: s } = games[game];
  // The playthrough id lets the lookup use its index; the key does the rest.
  const where = and(eq(s.playthroughId, keyPlaythrough(key)), eq(campaignKey(s), key));
  const order = desc(s.createdOn);
  const userName = userView.userName;
  const join = eq(table.users.userId, s.userId);

  const saves: (FeedSave & { hash: string })[] =
    game === "eu4"
      ? (
          await db
            .select({ save: table.eu4Saves, userName })
            .from(table.eu4Saves)
            .innerJoin(table.users, join)
            .where(where)
            .orderBy(order)
            .limit(CAMPAIGN_SAVE_LIMIT + 1)
        ).map((row) => ({ ...toEu4Save(row.save, row.userName), hash: row.save.hash }))
      : (
          await db
            .select({ save: table.eu5Saves, userName })
            .from(table.eu5Saves)
            .innerJoin(table.users, join)
            .where(where)
            .orderBy(order)
            .limit(CAMPAIGN_SAVE_LIMIT + 1)
        ).map((row) => ({ ...toEu5Save(row.save, row.userName), hash: row.save.hash }));
  return {
    saves: saves.slice(0, CAMPAIGN_SAVE_LIMIT),
    truncated: saves.length > CAMPAIGN_SAVE_LIMIT,
  };
}
