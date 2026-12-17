import { describe, expect, it } from "vitest";
import { steamIdFromAssertion } from "./steam.server";

const callback = new URL("https://pdx.tools/api/login/steam-callback?returnTo=%2Fsaves");
const now = Date.parse("2026-12-17T14:19:46Z");

function assertion(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "id_res",
    "openid.op_endpoint": "https://steamcommunity.com/openid/login",
    "openid.claimed_id": "https://steamcommunity.com/openid/id/76561197960287930",
    "openid.identity": "https://steamcommunity.com/openid/id/76561197960287930",
    "openid.return_to": "https://pdx.tools/api/login/steam-callback?returnTo=%2Fsaves",
    "openid.response_nonce": "2026-12-17T14:18:30ZRGzqLAQ9",
    ...overrides,
  });
}

describe("steamIdFromAssertion", () => {
  it("returns the Steam ID of an assertion for this callback", () => {
    expect(steamIdFromAssertion(assertion(), callback, now)).toBe("76561197960287930");
  });

  it.each([
    ["another site", { "openid.return_to": "https://evil.example/api/login/steam-callback" }],
    ["another path", { "openid.return_to": "https://pdx.tools/api/other" }],
    ["another provider", { "openid.op_endpoint": "https://evil.example/openid/login" }],
    ["a foreign claimed_id", { "openid.claimed_id": "https://evil.example/openid/id/1" }],
    ["a malformed claimed_id", { "openid.claimed_id": "https://steamcommunity.com/openid/id/1/x" }],
    ["a stale nonce", { "openid.response_nonce": "2026-12-17T14:13:30ZRGzqLAQ9" }],
    ["a nonce without a time", { "openid.response_nonce": "RGzqLAQ9" }],
  ])("rejects an assertion for %s", (_, overrides) => {
    expect(() => steamIdFromAssertion(assertion(overrides), callback, now)).toThrow();
  });

  it("rejects an assertion with a repeated field", () => {
    const data = assertion();
    data.append("openid.return_to", "https://evil.example/api/login/steam-callback");
    expect(() => steamIdFromAssertion(data, callback, now)).toThrow();
  });

  it("rejects an assertion without a return_to", () => {
    const data = assertion();
    data.delete("openid.return_to");
    expect(() => steamIdFromAssertion(data, callback, now)).toThrow();
  });
});
