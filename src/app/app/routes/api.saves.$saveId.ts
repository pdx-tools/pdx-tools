import { ensurePermissions } from "@/lib/auth";
import { getAuth } from "@/server-lib/auth/session";
import { table } from "@/server-lib/db";
import { withDb } from "@/server-lib/db/middleware";
import { ValidationError } from "@/server-lib/errors";
import { getSave } from "@/server-lib/fn/save";
import { captureEvent } from "@/server-lib/posthog";
import { withCore } from "@/server-lib/middleware";
import { savePatch } from "@/server-lib/models";
import { pdxStorage } from "@/server-lib/storage";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Route } from "./+types/api.saves.$saveId";

const SaveParam = z.object({
  saveId: z.string(),
});

export const loader = withCore(
  withDb(async ({ params: rawParams }: Route.LoaderArgs, { db }) => {
    const params = SaveParam.parse(rawParams);
    return Response.json(await getSave(db, params));
  }),
);

export const action = withCore(
  withDb(async ({ request, params: rawParams, context }: Route.ActionArgs, { db }) => {
    const params = SaveParam.parse(rawParams);
    const session = await getAuth({ request, context });
    switch (request.method) {
      case "PATCH": {
        const body: unknown = await request.json().catch(() => {
          throw new ValidationError("request body is not valid JSON");
        });
        const { leaderboard_qualified: leaderboardQualified, ...details } = savePatch.parse(body);
        const updates = { ...details, leaderboardQualified };
        if (Object.values(updates).every((x) => x === undefined)) {
          throw new ValidationError("no changes to the save were given");
        }

        // Leaderboard changes should be restricted to very privileged users.
        if (leaderboardQualified !== undefined) {
          ensurePermissions(session, "savefile:leaderboard-qualification");
        }

        await db.transaction(async (tx) => {
          const rows = await tx
            .update(table.eu4Saves)
            .set(updates)
            .where(eq(table.eu4Saves.id, params.saveId))
            .returning({ userId: table.eu4Saves.userId });

          ensurePermissions(session, "savefile:update", rows.at(0));
        });

        const eventProps: Record<string, string> = { key: params.saveId };
        if (leaderboardQualified !== undefined) {
          eventProps.leaderboard_qualified = String(leaderboardQualified);
        }
        captureEvent({
          userId: session.id,
          event: "Save patched",
          ...eventProps,
        });
        return new Response(null, { status: 204 });
      }
      case "DELETE": {
        const storage = pdxStorage({ context });
        await db.transaction(async (tx) => {
          const saves = await tx
            .delete(table.eu4Saves)
            .where(eq(table.eu4Saves.id, params.saveId))
            .returning({ userId: table.eu4Saves.userId });
          ensurePermissions(session, "savefile:delete", saves.at(0));
          await Promise.all([
            storage.saves.delete(params.saveId),
            storage.previews.delete(params.saveId),
          ]);
        });
        captureEvent({
          userId: session.id,
          event: "Save deleted",
          key: params.saveId,
        });
        return new Response(null, { status: 204 });
      }
      default: {
        throw Response.json(
          { msg: "Method not allowed" },
          {
            status: 405,
          },
        );
      }
    }
  }),
);
