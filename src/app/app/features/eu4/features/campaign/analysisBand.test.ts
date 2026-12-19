import { expect, it } from "vitest";
import { analysisBands } from "./analysisBand";
import type { BandInput } from "./analysisBand";

const save = (status: BandInput["saves"][number]["status"], retry = false) => ({ status, retry });
const base: BandInput = {
  saves: [save("ready"), save("analyzing"), save("pending")],
  identifying: 0,
  reading: null,
  pause: null,
  waitingUploads: 0,
};
const kinds = (input: Partial<BandInput>) =>
  analysisBands({ ...base, ...input }).map((x) => x.kind);

it("counts from each save's status, as the axis does", () => {
  expect(analysisBands({ ...base, reading: { downloading: false } })[0].text).toBe(
    "Reading 1 of 3 saves",
  );
  expect(
    analysisBands({
      ...base,
      saves: [save("pending"), save("ready")],
      identifying: 1,
      pause: "stopped",
    })[0].text,
  ).toBe("Stopped: 1 of 3 saves read.");
  const texts = (input: Partial<BandInput>) =>
    analysisBands({ ...base, ...input }).map((x) => x.text);
  expect(texts({ saves: [...base.saves, save("failed", true)] })).toEqual([
    "Couldn't download 1 upload.",
  ]);
  expect(texts({ waitingUploads: 2 })).toEqual(["2 uploads not read."]);
  expect(texts({ pause: "failed" })).toEqual(["Stopped unexpectedly: 1 of 3 saves read."]);
});

it("shows no band while the only save is read, but says when that stopped", () => {
  const one = { saves: [save("pending")] };
  expect(kinds({ ...one, reading: { downloading: false } })).toEqual([]);
  expect(kinds({ ...one, reading: { downloading: false }, identifying: 1 })).toEqual(["reading"]);
  expect(kinds({ ...one, pause: "stopped" })).toEqual(["stopped"]);
});

it("keeps one band per kind in a fixed order", () => {
  expect(kinds({ reading: { downloading: false }, waitingUploads: 2 })).toEqual(["reading"]);
  expect(kinds({ waitingUploads: 2 })).toEqual(["uploads"]);
  expect(kinds({ pause: "stopped", waitingUploads: 2 })).toEqual(["stopped"]);
  const lost = [...base.saves, save("failed", true)];
  expect(kinds({ saves: lost })).toEqual(["lost"]);
  // An upload that keeps failing does not hold back the others.
  expect(kinds({ saves: lost, waitingUploads: 2 })).toEqual(["lost", "uploads"]);
  // Retry would resume reading, so a paused campaign offers Resume alone.
  expect(kinds({ pause: "failed", saves: lost })).toEqual(["stopped"]);
});
