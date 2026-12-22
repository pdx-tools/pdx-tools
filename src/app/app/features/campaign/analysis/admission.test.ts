import { describe, expect, it } from "vitest";
import {
  AnalysisAdmission,
  IMPORT_BUSY_ERROR,
  parserMemoryLimit,
  residentMemoryLimit,
} from "./admission";

describe("import lease", () => {
  it("allows one import at a time", () => {
    const admission = new AnalysisAdmission({ residentBytes: 100, parserBytes: 100 });
    const lease = admission.acquireImport();
    expect(() => admission.acquireImport()).toThrow(
      expect.objectContaining({ name: IMPORT_BUSY_ERROR }),
    );
    lease.release();
    expect(lease.active()).toBe(false);
    // A second release does not end the next import.
    const next = admission.acquireImport();
    lease.release();
    expect(next.active()).toBe(true);
    next.release();
  });

  it("tells a refused import when the running one ends", async () => {
    const admission = new AnalysisAdmission({ residentBytes: 100, parserBytes: 100 });
    await admission.idle();
    const lease = admission.acquireImport();
    let idle = false;
    const waiting = admission.idle().then(() => (idle = true));
    await Promise.resolve();
    expect(idle).toBe(false);
    lease.release();
    await waiting;
    expect(idle).toBe(true);
  });

  it("fits parsers next to the resident data of the session", () => {
    const admission = new AnalysisAdmission({ residentBytes: 100, parserBytes: 100 });
    const lease = admission.acquireImport();
    admission.setResident("eu5", 40);
    expect(lease.fits(60)).toBe(true);
    expect(lease.fits(61)).toBe(false);
    // The tab keeps one session. The next session replaces the count, and
    // a late release of the previous session does not clear it.
    admission.setResident("eu4", 60);
    admission.setResident("eu5", 0);
    expect(admission.residentBytes()).toBe(60);
    admission.setResident("eu4", 0);
    expect(admission.residentBytes()).toBe(0);
  });
});

it("starts parsers in order as others end, and one of any size when none runs", async () => {
  const admission = new AnalysisAdmission({ residentBytes: 100, parserBytes: 100 });
  const releases = new Map<number, () => void>();
  for (const bytes of [300, 60, 50, 10])
    void admission.parser(bytes).then((release) => releases.set(bytes, release));
  const running = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    return [...releases.keys()];
  };
  expect(await running()).toEqual([300]);
  releases.get(300)!();
  expect(await running()).toEqual([300, 60]);
  // The third would fit next to resident data that grows meanwhile no more.
  admission.setResident("eu4", 45);
  releases.get(60)!();
  expect(await running()).toEqual([300, 60, 50]);
  admission.setResident("eu4", 0);
  expect(await running()).toEqual([300, 60, 50, 10]);
});

it("uses conservative limits without device memory", () => {
  const MiB = 1024 ** 2;
  expect(residentMemoryLimit()).toBe(1024 * MiB);
  expect(residentMemoryLimit(0.5)).toBe(256 * MiB);
  expect(residentMemoryLimit(8)).toBe(1536 * MiB);
  // Two EU5 parsers (about 850 MiB each) fit on a 4 GiB device, but not three.
  expect(parserMemoryLimit()).toBe(parserMemoryLimit(4));
  expect(Math.floor(parserMemoryLimit(4) / (850 * MiB))).toBe(2);
  expect(Number.isInteger(parserMemoryLimit(4))).toBe(true);
  expect(parserMemoryLimit(0.25)).toBe(0);
});
