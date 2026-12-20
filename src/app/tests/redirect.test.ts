import { safeRedirect } from "@/server-lib/auth/redirect";
import { describe, expect, it } from "vitest";

const origin = "https://pdx.tools";

describe("safeRedirect", () => {
  it.each(["/account", "/users/123?tab=saves#top"])("keeps same-origin path %j", (to) => {
    expect(safeRedirect(to, origin).href).toBe(`${origin}${to}`);
  });

  it.each([null, undefined, ""])("goes home when given %j", (to) => {
    expect(safeRedirect(to, origin).href).toBe(`${origin}/`);
  });

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/\t\\evil.example",
    "https://evil.example",
    "https://pdx.tools@evil.example",
    "https://pdx.tools.evil.example",
    "//evil.example'@pdx.tools/",
    "http://pdx.tools/account",
    "javascript:alert(1)",
    'blob:https://pdx.tools/"><script>alert(1)</script>',
  ])("goes home instead of following %j", (to) => {
    expect(safeRedirect(to, origin).href).toBe(`${origin}/`);
  });

  it("stays on the origin when the path itself starts with two slashes", () => {
    expect(safeRedirect("/.//evil.example", origin).origin).toBe(origin);
  });
});
