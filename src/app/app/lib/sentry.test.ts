import type { Event } from "@sentry/react-router";
import { expect, it } from "vitest";
import { filterEvent } from "./sentry";
import { UnsupportedEnvironmentError } from "./unsupportedEnvironment";

const event: Event = { exception: { values: [{ type: "Error", value: "message" }] } };

it("sends bugs", () => {
  expect(filterEvent(event, { originalException: new Error("shader failed to link") })).toBe(event);
});

it("drops an unsupported environment", () => {
  const error = new UnsupportedEnvironmentError("unable to acquire webgl2 context");
  expect(filterEvent(event, { originalException: error })).toBeNull();
});

it("sends a bug caused by an unsupported environment", () => {
  const cause = new UnsupportedEnvironmentError("unable to acquire webgl2 context");
  const error = new Error("map setup failed", { cause });
  expect(filterEvent(event, { originalException: error })).toBe(event);
});
