import { describe, expect, it, vi } from "vitest";
import type { Eu5App, LastingFilter } from "@/wasm/wasm_eu5";
import type { Eu5Carry } from "../../campaignCarry";
import { clickChange, restoreCampaignView } from "./restoreCampaignView";

const PLAYERS: LastingFilter = [{ include: { kind: "players" } }];
const carry = (extra: Partial<Eu5Carry> = {}): Eu5Carry => ({
  mapMode: "population",
  viewport: null,
  insetOpen: true,
  mapNames: true,
  filter: [],
  focusedLocation: null,
  ...extra,
});

function save() {
  const change = () => ({ colorsChanged: false, flagsChanged: true, gradient: undefined });
  return {
    set_map_mode: vi.fn((mapMode) => ({
      ...change(),
      mapMode,
      date: { year: 1, month: 1, day: 1 },
    })),
    restore_filter: vi.fn(change),
    focus_in_selection: vi.fn(change),
    click: vi.fn(change),
    clear_focus_or_selection: vi.fn(change),
    get_selection_summary: vi.fn(() => ({})),
  };
}
const asApp = (s: ReturnType<typeof save>) => s as unknown as Eu5App;

describe("a click on the map", () => {
  it("adds with Shift, removes with Alt, and otherwise replaces", () => {
    const app = save();
    clickChange(asApp(app), { kind: "update", locationIdx: 4, modifiers: 1 });
    clickChange(asApp(app), { kind: "update", locationIdx: 4, modifiers: 4 });
    clickChange(asApp(app), { kind: "update", locationIdx: 4, modifiers: 0 });
    clickChange(asApp(app), { kind: "clear" });
    expect(app.click.mock.calls).toEqual([
      ["add", 4],
      ["remove", 4],
      ["replace", 4],
    ]);
    expect(app.clear_focus_or_selection).toHaveBeenCalledOnce();
  });

  it("from a snapshot applies after the filter and the focus of the last save", () => {
    const app = save();
    restoreCampaignView(
      asApp(app),
      carry({
        filter: PLAYERS,
        focusedLocation: 9,
        inspection: { click: { kind: "update", locationIdx: 42, modifiers: 1 } },
      }),
    );
    expect(app.restore_filter).toHaveBeenCalledExactlyOnceWith(PLAYERS);
    expect(app.focus_in_selection).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.click).toHaveBeenCalledExactlyOnceWith("add", 42);
    const [filter, focus, click] = [app.restore_filter, app.focus_in_selection, app.click].map(
      ({ mock }) => mock.invocationCallOrder[0],
    );
    expect(filter).toBeLessThan(focus);
    expect(focus).toBeLessThan(click);
  });
});

it("combines the buffer changes of a restore", () => {
  const app = save();
  app.restore_filter.mockReturnValue({
    colorsChanged: true,
    flagsChanged: false,
    gradient: undefined,
  });
  const result = restoreCampaignView(asApp(app), carry({ filter: PLAYERS }));
  expect(app.set_map_mode).toHaveBeenCalledWith("population");
  expect(result.change).toMatchObject({ colorsChanged: true, flagsChanged: true });
});
