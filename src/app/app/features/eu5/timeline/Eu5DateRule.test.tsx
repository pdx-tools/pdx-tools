import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { CampaignSave } from "@/features/campaign/types";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import type { MapHistoryValue } from "../history/MapHistory";
import type * as HistoryStore from "../history/store";

const mocks = vi.hoisted(() => ({
  mode: "political",
  pending: 0,
  inputKind: "file" as "file" | "server",
  saves: [] as CampaignSave[],
  history: null as MapHistoryValue | null,
  status: undefined as ((save: CampaignSave) => SaveAnalysisStatus) | undefined,
  entry: null as { ref: { kind: "file"; file: { size: number; lastModified: number } } } | null,
}));
vi.mock("@/features/campaign/CampaignProvider", () => ({
  useCampaign: () => ({ pending: mocks.pending, saves: mocks.saves }),
}));
vi.mock("@/features/campaign/CampaignStepper", () => ({
  CampaignStepper: () => <span>Stepper</span>,
}));
vi.mock("../history/context", () => ({ useMapHistory: () => mocks.history }));
vi.mock("../history/store", async (original) => {
  const actual = await original<typeof HistoryStore>();
  return {
    ...actual,
    useHistory: Object.assign(
      (select: (state: ReturnType<typeof actual.useHistory.getState>) => unknown) =>
        select(actual.useHistory.getState()),
      actual.useHistory,
    ),
  };
});
vi.mock("@/features/campaign/localSaves", () => ({
  localSaveRegistry: { get: () => mocks.entry },
}));
vi.mock("@/features/campaign/SaveMarks", () => ({
  useTimelineCampaign: (_start: unknown, status: typeof mocks.status) => {
    mocks.status = status;
    return undefined;
  },
}));
vi.mock("../store", () => ({
  useEu5Input: () => ({ kind: mocks.inputKind }),
  useEu5MapMode: () => mocks.mode,
  useEu5SaveDate: () => ({ year: 1444, month: 11, day: 11 }),
}));
vi.mock("./useTimelineController", () => ({
  useTimelineController: () => ({
    timeline: { start: { year: 1337, month: 1, day: 1 } },
    date: { year: 1337, month: 1, day: 1 },
    mapDayOffset: 0,
  }),
}));
vi.mock("@/features/timeline/controller", () => ({ useTimelineKeyboard: vi.fn() }));
vi.mock("@/features/timeline/TimelineTransport", () => ({
  TimelineTransport: () => <span>Transport</span>,
}));
vi.mock("@/features/timeline/TimelineScrubber", () => ({ TimelineScrubber: () => null }));
vi.mock("./TimelapseExport", () => ({ TimelapseExport: () => <span>Timelapse export</span> }));

import { Eu5DateRule } from "./Eu5DateRule";
import { SaveAnalysisKey } from "../plate/SaveAnalysisKey";
import type { AddEu5Saves } from "../plate/AddCampaignSaves";
import { useHistory } from "../history/store";

const addSaves = {} as AddEu5Saves;

beforeEach(() => {
  mocks.mode = "political";
  mocks.pending = 0;
  mocks.inputKind = "file";
  mocks.saves = [];
  mocks.history = null;
  mocks.status = undefined;
  mocks.entry = { ref: { kind: "file", file: { size: 10, lastModified: 1 } } };
  useHistory.setState({ sources: {}, analyzingEntryIds: [], failedSources: {} });
});

it("preserves political playback and exports without analysis", () => {
  const html = renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(html).toContain("Transport");
  expect(html).toContain("Timelapse export");
  expect(renderToStaticMarkup(<SaveAnalysisKey />)).not.toContain("Save analysis status");
  expect(mocks.status).toBeUndefined();
});

it("does not expose a saved-date controller before activation", () => {
  mocks.mode = "control";
  const html = renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(html).not.toContain("Saved-date playback speed");
  expect(html).not.toContain("Timelapse export");
});

it("shows the timeline while analysis has no completed frames", () => {
  mocks.mode = "control";
  mocks.history = {
    enabled: true,
    readyIds: new Set(),
    controller: { timeline: { start: { year: 1337, month: 1, day: 1 } }, locked: true },
  } as unknown as MapHistoryValue;
  const html = renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(html).toContain("Saved-date playback speed");
  expect(renderToStaticMarkup(<SaveAnalysisKey />)).toContain("Save analysis status");
  expect(html).not.toContain("Timelapse export");
});

it("marks only matching file versions with resident map frames as ready", () => {
  mocks.history = { enabled: true, readyIds: new Set(["hash"]) } as MapHistoryValue;
  const save = { source: { kind: "local", entryId: "entry" } } as CampaignSave;
  useHistory.setState({
    sources: { entry: { snapshotId: "hash", version: { size: 10, lastModified: 1 } } },
  });
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(save)).toBe("ready");
  mocks.entry!.ref.file.lastModified = 2;
  expect(mocks.status?.(save)).toBe("pending");
  useHistory.setState({ analyzingEntryIds: ["entry"] });
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(save)).toBe("analyzing");
  expect(
    mocks.status?.({
      ...save,
      source: { kind: "upload", saveId: "upload", uploaderId: null, userName: "" },
    }),
  ).toBeUndefined();
});

it("gives a save of another campaign no analysis status", () => {
  mocks.history = { enabled: true, readyIds: new Set() } as MapHistoryValue;
  const save = {
    source: { kind: "local", entryId: "entry" },
    membership: "different",
  } as CampaignSave;
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(save)).toBeUndefined();
});

it("shows a reading indicator while new timeline dates are withheld", () => {
  mocks.pending = 12;
  expect(renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />)).toContain("Reading 12 dates…");
});
it("uses red for a failed file until it succeeds or its version changes", () => {
  mocks.history = { enabled: true, readyIds: new Set() } as MapHistoryValue;
  const save = { source: { kind: "local", entryId: "entry" } } as CampaignSave;
  useHistory.setState({
    failedSources: { entry: { version: { size: 10, lastModified: 1 }, error: "parse error" } },
  });
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(save)).toBe("failed");
  mocks.entry!.ref.file.lastModified = 2;
  expect(mocks.status?.(save)).toBe("pending");
  mocks.entry!.ref.file.lastModified = 1;
  useHistory.setState({ analyzingEntryIds: ["entry"] });
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(save)).toBe("analyzing");
});

it("keeps uploaded-only timelines out of analysis status and its pulsing legend", () => {
  mocks.inputKind = "server";
  mocks.history = { enabled: true, readyIds: new Set() } as MapHistoryValue;
  const upload = {
    source: { kind: "upload", saveId: "uploaded", uploaderId: null, userName: "" },
  } as CampaignSave;
  mocks.saves = [upload, { ...upload, key: "other" }];
  expect(renderToStaticMarkup(<SaveAnalysisKey />)).not.toContain("Save analysis status");
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(upload)).toBeUndefined();
});
it("shows local analysis status alongside uploaded campaign saves", () => {
  mocks.inputKind = "server";
  mocks.history = { enabled: true, readyIds: new Set() } as MapHistoryValue;
  const local = { source: { kind: "local", entryId: "local", uploadedBy: null } } as CampaignSave;
  mocks.saves = [local];
  expect(renderToStaticMarkup(<SaveAnalysisKey />)).toContain("Save analysis status");
  renderToStaticMarkup(<Eu5DateRule addSaves={addSaves} />);
  expect(mocks.status?.(local)).toBe("pending");
});
