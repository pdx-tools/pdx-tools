import { getAuth } from "@/server-lib/auth/session";
import { table, toDbDifficulty } from "@/server-lib/db";
import { withDb } from "@/server-lib/db/middleware";
import { ValidationError } from "@/server-lib/errors";
import { log } from "@/server-lib/logging";
import { withCore } from "@/server-lib/middleware";
import { REPROCESS_MAX_ENTRIES } from "@/server-lib/models";
import type { ReprocessResponse } from "@/server-lib/models";
import { sql } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import postgres from "postgres";
import { z } from "zod";
import { ensurePermissions } from "@/lib/auth";
import type { Route } from "./+types/api.admin.reprocess";

const saves = table.eu4Saves;

/** The columns that a reprocess can change, and the only ones it writes. */
const columns = [
  saves.hash,
  saves.date,
  saves.days,
  saves.scoreDays,
  saves.playerTag,
  saves.playerTagName,
  saves.playerStartTag,
  saves.playerStartTagName,
  saves.players,
  saves.playthroughId,
  saves.achieveIds,
  saves.gameDifficulty,
  saves.saveVersionFirst,
  saves.saveVersionSecond,
  saves.saveVersionThird,
  saves.saveVersionFourth,
] as const;

/**
 * A patch for `jsonb_populate_record`: a value for each column, keyed by its
 * database name. `undefined` leaves the column as it is and `null` clears a
 * nullable column, as `JSON.stringify` leaves out the undefined values.
 */
type SavePatch = {
  [C in (typeof columns)[number] as C["_"]["name"]]:
    | (C["_"]["notNull"] extends true ? C["_"]["data"] : C["_"]["data"] | null)
    | undefined;
};

const smallint = z.int().min(0).max(32767);

/** The fields of a save that `pdx-admin reprocess` sends. */
const SaveUpdate = z
  .strictObject({
    hash: z.string(),
    date: z.string(),
    days: z.int32(),
    score_days: z.int32(),
    player_tag: z.string(),
    player_tag_name: z.string(),
    player_start_tag: z.string().nullable(),
    player_start_tag_name: z.string().nullable(),
    player_names: z.array(z.string()),
    playthrough_id: z.string(),
    achievements: z.array(z.int32()),
    game_difficulty: z.enum(["VeryEasy", "Easy", "Normal", "Hard", "VeryHard"]),
    patch: z.strictObject({ first: smallint, second: smallint, third: smallint, fourth: smallint }),
  })
  .partial()
  .transform((save): SavePatch => ({
    hash: save.hash,
    date: save.date,
    days: save.days,
    score_days: save.score_days,
    player_tag: save.player_tag,
    player_tag_name: save.player_tag_name,
    player_start_tag: save.player_start_tag,
    player_start_tag_name: save.player_start_tag_name,
    players: save.player_names,
    playthrough_id: save.playthrough_id,
    achieve_ids: save.achievements,
    game_difficulty: save.game_difficulty && toDbDifficulty(save.game_difficulty),
    save_version_first: save.patch?.first,
    save_version_second: save.patch?.second,
    save_version_third: save.patch?.third,
    save_version_fourth: save.patch?.fourth,
  }));

const ReprocessBody = z
  .array(z.strictObject({ saveId: z.string(), save: SaveUpdate }))
  .max(REPROCESS_MAX_ENTRIES);

const ReprocessResult = z.object({ updated: z.int(), not_found: z.array(z.string()) });

const columnList = sql.join(
  columns.map((column) => sql.identifier(column.name)),
  sql`, `,
);

export const action = withCore(
  withDb(async ({ request, context }: Route.ActionArgs, { db }) => {
    const session = await getAuth({ request, context });
    ensurePermissions(session, "savefile:reprocess");

    const body: unknown = await request.json().catch(() => {
      throw new ValidationError("request body is not valid JSON");
    });
    // Report the first problem only: a schema mismatch with the CLI would
    // otherwise repeat for every save.
    const parsed = ReprocessBody.safeParse(body);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      throw new ValidationError([...issue.path, issue.message].join(": "));
    }
    const entries = parsed.data;
    const ids = new Set<string>();
    const dupe = entries.find((x) => ids.size === ids.add(x.saveId).size);
    if (dupe) {
      throw new ValidationError(`save ${dupe.saveId} is in the request more than once`);
    }

    // One statement is one transaction, so the request is all or nothing,
    // and the update trigger runs once. `jsonb_populate_record` takes the
    // columns that a patch leaves out from the row. Only a row that the
    // patch changes is written, so a full update costs as little as a diff.
    const patches = JSON.stringify(entries.map((x) => ({ id: x.saveId, patch: x.save })));
    // A unique violation is two saves with the same hash, a conflict in the
    // data that sending the request again does not fix.
    const [row] = await db
      .execute(sql`
      WITH input AS (
        SELECT x.id, x.patch
        FROM jsonb_to_recordset(${patches}::jsonb) AS x(id text, patch jsonb)
      ), updated AS (
        UPDATE ${saves} s
        -- The subquery's columns shadow those of s.
        SET (${columnList}) = (
          SELECT ${columnList} FROM jsonb_populate_record(s, input.patch)
        )
        FROM input
        WHERE s.id = input.id AND s IS DISTINCT FROM jsonb_populate_record(s, input.patch)
        RETURNING s.id
      )
      SELECT
        (SELECT count(*) FROM updated)::int AS updated,
        -- jsonb, as the driver does not parse arrays without fetch_types.
        (
          SELECT COALESCE(jsonb_agg(input.id ORDER BY input.id), '[]') FROM input
          WHERE NOT EXISTS (SELECT 1 FROM ${saves} s WHERE s.id = input.id)
        ) AS not_found
    `)
      .catch((ex: unknown) => {
        if (
          ex instanceof DrizzleQueryError &&
          ex.cause instanceof postgres.PostgresError &&
          ex.cause.code === "23505"
        ) {
          throw new ValidationError(`save hash conflict: ${ex.cause.detail}`);
        }
        throw ex;
      });
    // Not `parse`: a ZodError would be reported as a bad request.
    const parsedResult = ReprocessResult.safeParse(row);
    if (!parsedResult.success) {
      throw new Error("unexpected reprocess result", { cause: parsedResult.error });
    }
    const result = parsedResult.data;

    const response: ReprocessResponse = {
      updated: result.updated,
      unchanged: entries.length - result.updated - result.not_found.length,
      notFound: result.not_found,
    };
    log.info({
      msg: "reprocessed saves",
      by: session.id,
      updated: response.updated,
      unchanged: response.unchanged,
      notFound: response.notFound.length,
    });
    return Response.json(response);
  }),
);
