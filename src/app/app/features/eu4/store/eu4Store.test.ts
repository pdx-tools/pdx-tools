import { expect, it, vi } from "vitest";
const timeline = vi.hoisted(() => ({
  start: { year: 1444, month: 11, day: 11 },
  end: { year: 1444, month: 11, day: 21 },
}));
const worker = vi.hoisted(() => ({
  eu4MapColors: vi.fn(async () => ({})),
  eu4TimelineAdvance: vi.fn(async (kind: string, days: number) => ({ days, primary: kind })),
}));
vi.mock("../worker/getEu4Worker", () => ({
  getEu4Worker: () => ({ eu4GetTimeline: async () => ({ ...timeline }), ...worker }),
}));
vi.mock("@/services/appApi", () => ({ pdxApi: {} }));
vi.mock("../features/map/resources", () => ({ webgl2Capabilities: () => null }));
vi.mock("@/features/timeline/datePlate", () => ({
  readDatePlateColors: () => ({}),
  readDatePlateFonts: () => ({}),
}));
// A film of a hidden page doesn't wait between frames
vi.stubGlobal("document", { visibilityState: "hidden" });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
// Playback's frames never come, so a test sees only what pauses it
vi.stubGlobal("requestAnimationFrame", () => 1);
vi.stubGlobal("cancelAnimationFrame", () => {});
import { createEu4Store } from "./eu4Store";

type Init = Parameters<typeof createEu4Store>[0];

it("keeps the date on a new write of the save, unless the view is at the end", async () => {
  timeline.end = { year: 1444, month: 11, day: 21 };
  const save = {
    meta: { total_days: 10 },
    countries: [],
    defaultSelectedCountry: "FRA",
    input: { kind: "server", saveId: "save" },
  } as unknown as Init["save"];
  const map = {
    update: () => {},
    updateProvinceColors: () => {},
    redrawMap: () => {},
  } as unknown as Init["map"];
  const store = await createEu4Store({ store: null, save, map, settings: {} as Init["settings"] });
  const write = async (days: number) => {
    timeline.end = { year: 1444, month: 11, day: 11 + days };
    await store.getState().actions.updateSave({
      meta: { ...save.meta, total_days: days },
      achievements: save.achievements,
      countries: [],
      fileVersion: null,
      input: store.getState().save.input,
    });
  };

  // At the end, the view moves to the new end.
  await write(20);
  expect(store.getState().requestedDay).toBe(20);

  // Looking back, the date stays.
  await store.getState().actions.setSelectedDateDay(5);
  await write(30);
  expect(store.getState().requestedDay).toBe(5);

  // A reload writes an earlier date than the kept one: the view lands on the end.
  await store.getState().actions.setSelectedDateDay(25);
  await write(10);
  expect(store.getState().requestedDay).toBe(10);
});

it("closes the war over the country drawer when a country is picked, the drawer closes or the save changes", async () => {
  const save = {
    meta: { total_days: 10 },
    countries: [],
    defaultSelectedCountry: "FRA",
  } as unknown as Init["save"];
  const map = { update: () => {}, updateProvinceColors: () => {} } as unknown as Init["map"];
  const settings = {} as Init["settings"];
  const store = await createEu4Store({ store: null, save, map, settings });
  const { actions } = store.getState();
  const war = { name: "French Conquest of Lëtzebuerg", tag: "FRA" };

  // A flag in the report, even the drawer's own country, shows the drawer
  actions.setSelectedTag("FRA");
  actions.setCountryWar(war);
  actions.setSelectedTag("FRA");
  expect(store.getState().countryWar).toBeNull();

  actions.setCountryWar(war);
  actions.setCountryDrawer(false);
  expect(store.getState().countryWar).toBeNull();

  actions.setCountryDrawer(true);
  actions.setCountryWar(war);
  const next = await createEu4Store({ store, save, map, settings });
  expect(next.getState().countryWar).toBeNull();
});

it("closes the war over the campaign sheet when the sheet closes or the save changes", async () => {
  const save = {
    meta: { total_days: 10 },
    countries: [],
    defaultSelectedCountry: "FRA",
  } as unknown as Init["save"];
  const map = { update: () => {}, updateProvinceColors: () => {} } as unknown as Init["map"];
  const settings = {} as Init["settings"];
  const store = await createEu4Store({ store: null, save, map, settings });
  const { actions } = store.getState();
  const war = { name: "French Conquest of Provence", tag: "FRA" };

  actions.setCampaignSheet({ open: true });
  actions.setCampaignWar(war);
  actions.setCampaignSheet({ family: "military", expanded: true });
  expect(store.getState().campaignWar).toEqual(war);
  const next = await createEu4Store({ store, save, map, settings });
  expect(next.getState().campaignWar).toBeNull();

  actions.setCampaignSheet({ open: false });
  expect(store.getState().campaignWar).toBeNull();
});

/** A store of a ten day save over a map that records the colors it's given */
async function mapStore() {
  timeline.end = { year: 1444, month: 11, day: 21 };
  const save = {
    meta: { total_days: 10 },
    countries: [],
    defaultSelectedCountry: "FRA",
  } as unknown as Init["save"];
  const painted: unknown[] = [];
  const map = {
    update: () => {},
    updateProvinceColors: (primary: unknown) => painted.push(primary),
    redrawMap: () => {},
  } as unknown as Init["map"];
  const store = await createEu4Store({ store: null, save, map, settings: {} as Init["settings"] });
  worker.eu4MapColors.mockClear();
  worker.eu4TimelineAdvance.mockClear();
  painted.length = 0;
  return { store, painted };
}

it("pauses playback for a seek, and for a mode without a date, which hides the timeline", async () => {
  const { store } = await mapStore();
  const { actions } = store.getState();
  actions.toggleTimelinePlayback();
  await actions.showMapDay(4);
  expect(store.getState().playback).toBe("paused");

  actions.toggleTimelinePlayback();
  await actions.setMapMode("development");
  expect(store.getState().playback).toBe("paused");
});

it("shows a day from a mode without a date in political, in one paint", async () => {
  const { store, painted } = await mapStore();
  await store.getState().actions.setMapMode("development");
  worker.eu4MapColors.mockClear();
  painted.length = 0;

  await store.getState().actions.showMapDay(4);
  expect(store.getState()).toMatchObject({
    mapMode: "political",
    requestedDay: 4,
    mapDayOffset: 4,
  });
  expect(worker.eu4MapColors).not.toHaveBeenCalled();
  expect(worker.eu4TimelineAdvance.mock.calls).toEqual([["political", 4]]);
  expect(painted).toEqual(["political"]);
});

it("returns to the present in the mode that a day replaced, unless another was picked since", async () => {
  const { store, painted } = await mapStore();
  const { actions } = store.getState();
  await actions.setMapMode("development");
  await actions.showMapDay(4);
  await actions.showMapDay(6);
  painted.length = 0;
  worker.eu4TimelineAdvance.mockClear();

  await actions.returnToPresent();
  expect(store.getState()).toMatchObject({ mapMode: "development", requestedDay: 10 });
  expect(painted).toHaveLength(1);
  expect(worker.eu4TimelineAdvance).not.toHaveBeenCalled();
  // The date that political had left off at is gone too
  await actions.setMapMode("political");
  expect(store.getState().mapDayOffset).toBe(10);

  // The save's own day needs no other mode
  await actions.setMapMode("development");
  await actions.showMapDay(10);
  expect(store.getState().mapMode).toBe("development");

  await actions.showMapDay(4);
  await actions.setMapMode("religion");
  await actions.returnToPresent();
  expect(store.getState()).toMatchObject({ mapMode: "religion", mapDayOffset: 10 });
});

it("shows a day in battles mode in its own timeline", async () => {
  const { store } = await mapStore();
  await store.getState().actions.setMapMode("battles");
  worker.eu4TimelineAdvance.mockClear();

  await store.getState().actions.showMapDay(4);
  expect(store.getState().mapMode).toBe("battles");
  expect(worker.eu4TimelineAdvance.mock.calls).toEqual([["battles", 4]]);
});

it("drops a frame that a switch of mode made stale, and shows the asked day in the new mode", async () => {
  const { store, painted } = await mapStore();
  const { actions } = store.getState();
  /** Seek, and switch to a mode while the worker is out */
  const seekThen = async (mode: Parameters<typeof actions.setMapMode>[0]) => {
    let answer = () => {};
    worker.eu4TimelineAdvance.mockImplementationOnce(
      (kind, days) => new Promise((resolve) => (answer = () => resolve({ days, primary: kind }))),
    );
    const seek = actions.showMapDay(4);
    const switched = actions.setMapMode(mode);
    answer();
    await Promise.all([seek, switched]);
  };

  // Religion's timeline is read, so the switch to it comes before the worker answers
  await actions.setMapMode("religion");
  await actions.setMapMode("political");
  painted.length = 0;
  await seekThen("religion");
  expect(painted).toEqual(["religion"]);
  expect(store.getState().mapDayOffset).toBe(4);

  await actions.setMapMode("political");
  painted.length = 0;
  await seekThen("development");
  expect(painted).not.toContain("political");
  await actions.setMapMode("political");
  expect(store.getState().mapDayOffset).toBe(4);
});

/** Land that paints colors of its own */
const mapLand = () => {
  const colors = new Uint8Array(4);
  return { colors, land: { paint: () => colors, changesOf: () => [] } };
};

it("shows a country's land until a map mode is picked, also through a new write of the save", async () => {
  const { store, painted } = await mapStore();
  const { actions } = store.getState();
  await actions.setMapMode("development");
  const [first, written] = [mapLand(), mapLand()];
  await actions.openMapLand(first.land);
  expect(painted.at(-1)).toBe(first.colors);
  await actions.showMapLandDay(first.land, 4);
  await actions.openMapLand(written.land);
  expect(painted.at(-1)).toBe(written.colors);

  // The picked mode keeps the map and its day, whatever the land does
  await actions.setMapMode("religion");
  await actions.openMapLand(mapLand().land);
  expect(painted.at(-1)).not.toBeInstanceOf(Uint8Array);
  await actions.closeMapLand();
  expect(store.getState()).toMatchObject({ mapMode: "religion", requestedDay: 4 });

  // A day asked of the land takes the map back
  await actions.openMapLand(first.land);
  await actions.setMapMode("religion");
  await actions.showMapLandDay(first.land, 6);
  expect(painted.at(-1)).toBe(first.colors);

  // The next save has the map, so the last one's land leaves without a paint
  const { save, map } = store.getState();
  await createEu4Store({ store, save, map, settings: {} as Init["settings"] });
  painted.length = 0;
  await actions.closeMapLand();
  expect(painted).toEqual([]);
});

it("gives back the day and the mode that a country's land replaced", async () => {
  const { store, painted } = await mapStore();
  const { actions } = store.getState();
  await actions.setMapMode("development");
  const [france, spain] = [mapLand(), mapLand()];
  await actions.showMapLandDay(france.land, 4);
  // Another country closes the last one's land as its own opens
  const closed = actions.closeMapLand();
  await actions.openMapLand(spain.land);
  await closed;
  expect(store.getState()).toMatchObject({ mapMode: "development", requestedDay: 10 });
  expect(painted.at(-1)).toBe(spain.colors);

  // A day that the land did not move stays
  await actions.showMapDay(6);
  await actions.closeMapLand();
  expect(store.getState().requestedDay).toBe(6);
  expect(painted.at(-1)).toBe("political");
});

it("films the land that the recording began with, and then gives back the day and mode if it closed", async () => {
  const { store, painted } = await mapStore();
  const { actions } = store.getState();
  await actions.setMapMode("development");
  const { colors, land } = mapLand();
  await actions.showMapLandDay(land, 4);
  let filmed = 0;
  Object.assign(store.getState().map, {
    beginRecording: async () => {},
    recordFrame: async () => {
      // A new write of the save stays out of the film
      if (filmed++ === 0) await actions.openMapLand(mapLand().land);
      else {
        expect(painted.at(-1)).toBe(colors);
        actions.stopTimelapse();
      }
      return { renderMs: 0, encodeMs: 0 };
    },
    // Up to its last step, a film can lose the land that it began with
    endRecording: () => actions.closeMapLand(),
  });
  await actions.recordTimelapse({ framing: "view", quality: "720p" });
  expect(filmed).toBe(2);
  expect(store.getState()).toMatchObject({ mapMode: "development", requestedDay: 10 });
  expect(painted.at(-1)).not.toBe(colors);
});
