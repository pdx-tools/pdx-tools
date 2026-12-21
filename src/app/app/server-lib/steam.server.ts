import { ValidationError } from "./errors";
import { fetchOk, fetchOkJson } from "@/lib/fetch";
import { check } from "@/lib/isPresent";
import { log } from "./logging";
import { z } from "zod";
import { getCloudflare } from "./cloudflare-context";
import type { PdxRouteContext } from "./cloudflare-context";

const SteamSchema = z.object({
  response: z.object({
    players: z
      .array(
        z.object({
          personaname: z.string(),
        }),
      )
      .nonempty(),
  }),
});

const STEAM_OPENID_ENDPOINT = "https://steamcommunity.com/openid/login";
const STEAM_CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d+)$/;
const NONCE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/;
const MAX_ASSERTION_AGE_MS = 5 * 60 * 1000;

/**
 * The Steam ID of a Steam OpenID assertion issued for `callback`. Steam's
 * signature check alone accepts an assertion that Steam issued for another
 * site, which could then be replayed here.
 */
export function steamIdFromAssertion(
  data: URLSearchParams,
  callback: URL,
  now = Date.now(),
): string {
  // Steam might verify a different copy of a repeated field than the one
  // checked here.
  for (const key of data.keys()) {
    if (key.startsWith("openid.") && data.getAll(key).length > 1) {
      throw new ValidationError(`repeated OpenID field: ${key}`);
    }
  }

  if (data.get("openid.op_endpoint") !== STEAM_OPENID_ENDPOINT) {
    throw new ValidationError("unexpected OpenID provider");
  }

  const returnTo = URL.parse(data.get("openid.return_to") ?? "");
  if (returnTo?.origin !== callback.origin || returnTo.pathname !== callback.pathname) {
    throw new ValidationError("OpenID assertion is for another site");
  }

  // A leaked callback URL stays usable only briefly.
  const issued = Date.parse(NONCE_TIME.exec(data.get("openid.response_nonce") ?? "")?.[0] ?? "");
  if (!(Math.abs(now - issued) <= MAX_ASSERTION_AGE_MS)) {
    throw new ValidationError("stale OpenID assertion");
  }

  const steamId = STEAM_CLAIMED_ID.exec(data.get("openid.claimed_id") ?? "")?.[1];
  if (steamId === undefined) {
    throw new ValidationError("unexpected OpenID claimed_id");
  }

  return steamId;
}

export const pdxSteam = ({ context }: { context: PdxRouteContext }) => {
  const { env } = getCloudflare(context);
  const apiKey = env.STEAM_API_KEY;

  return {
    /** Verify the Steam OpenID assertion that `callback`, the request URL, carries. */
    loginVerify: async (callback: URL) => {
      const data = new URLSearchParams(callback.searchParams);
      const uid = steamIdFromAssertion(data, callback);
      data.set("openid.mode", "check_authentication");

      log.info({ msg: "Steam verification request", uid });
      const response = await fetchOk("https://steamcommunity.com/openid/login", {
        method: "POST",
        body: data,
        headers: {
          // https://github.com/cloudflare/workerd/issues/3066
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
      });

      const body = await response.text();
      if (body.indexOf("is_valid:true") === -1) {
        throw new ValidationError(`steam unable to validate request: ${body}`);
      } else {
        log.info({ msg: "Steam verified", uid });
        return uid;
      }
    },
    getPlayerName: async (steamUid: string) => {
      const params = new URLSearchParams([
        ["key", check(apiKey, "missing steam api key")],
        ["steamids", steamUid],
      ]);
      const body = await fetchOkJson(
        `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002?${params}`,
      );
      const resp = SteamSchema.safeParse(body);
      if (!resp.success) {
        throw new ValidationError("could not retrieve player name from steam");
      }

      return resp.data.response.players[0].personaname;
    },
  };
};
