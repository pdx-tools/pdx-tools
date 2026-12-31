import { ensurePermissions } from "@/lib/auth";
import { getAuth } from "@/server-lib/auth/session";
import { log } from "@/server-lib/logging";
import { withCore } from "@/server-lib/middleware";
import { pdxOg } from "@/server-lib/og";
import { pdxStorage } from "@/server-lib/storage";
import { getCloudflare } from "@/server-lib/cloudflare-context";
import { z } from "zod";
import type { Route } from "./+types/api.admin.og";

const saveSchema = z.object({
  saveId: z.string(),
  game: z.enum(["eu4", "eu5"]).default("eu4"),
});
export const action = withCore(async ({ request, context }: Route.ActionArgs) => {
  const session = await getAuth({ request, context });
  ensurePermissions(session, "savefile:og-request");
  const body = await request.json();
  const { saveId, game } = saveSchema.parse(body);
  const storage = pdxStorage({ context, game });
  const task = pdxOg({ storage, context, game })
    .generateOgIntoStorage(saveId)
    .catch((err) => {
      log.exception(err, {
        msg: "unable to generate og image",
        saveId,
        game,
      });
    });
  getCloudflare(context).ctx.waitUntil(task);
  return Response.json({ msg: "done" });
});
