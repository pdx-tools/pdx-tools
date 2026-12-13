import { eventFiltersIntegration } from "@sentry/react-router";
import type { Event } from "@sentry/react-router";
import { expect, it } from "vitest";
import { denyUrls, filterEvent, ignoreErrors } from "./sentry";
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

const inboundFilter = eventFiltersIntegration({ ignoreErrors, denyUrls });
const sent = (type: string, value: string, filename = "https://pdx.tools/assets/app.js") => {
  const exception = { type, value, stacktrace: { frames: [{ filename }] } };
  const event: Event = { exception: { values: [exception] } };
  return inboundFilter.processEvent!(event, {}, { getOptions: () => ({}) } as never) !== null;
};

it.each([
  ["TypeError", "Failed to fetch"],
  ["TypeError", "NetworkError when attempting to fetch resource. (pdx.tools)"],
  ["TypeError", "Load failed (pdx.tools)"],
  [
    "Error",
    "NotFoundError: A requested file or directory could not be found at the time an operation was processed.",
  ],
  ["ReferenceError", "Can't find variable: __firefox__"],
])("ignores %s: %s", (type, value) => {
  expect(sent(type, value)).toBe(false);
});

it("ignores errors from browser extensions", () => {
  const message = "Cannot read properties of undefined (reading 'M_ID')";
  const extension = "chrome-extension://eppiocemhmnlbhjplcgkofciiegomcon/executors/200.js";
  expect(sent("TypeError", message, extension)).toBe(false);
});

it.each([
  ["Error", "failed to fetch (404): <!DOCTYPE html>"],
  ["TypeError", "Failed to fetch (example.com)"],
  ["TypeError", "Failed to fetch dynamically imported module: https://pdx.tools/assets/app.js"],
  ["RuntimeError", "unreachable"],
  [
    "NotFoundError",
    "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
  ],
])("reports %s: %s", (type, value) => {
  expect(sent(type, value)).toBe(true);
});

it("drops a cancellation", () => {
  const controller = new AbortController();
  controller.abort();
  expect(filterEvent(event, { originalException: controller.signal.reason })).toBeNull();
});
