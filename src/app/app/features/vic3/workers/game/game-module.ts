import { proxy, transfer, wrap } from "comlink";
import type { LoadSteps } from "@/features/map/gameWorkers";
import type { CanvasPoint, MapEndpoint } from "@/features/map/map-module";
import { download } from "@/lib/download";
import { check } from "@/lib/isPresent";
import type { LogLevel } from "@/lib/isDeveloper";
import { parseDate } from "@/lib/gameDate";
import { timeAsync, timeSync } from "@/lib/timeit";
import { readColumns } from "@/lib/wasmColumns";
import type {
  Vic3App,
  Vic3Economy,
  Vic3GameBundle,
  Vic3Hover,
  Vic3MapPaint,
  Vic3MapSubject,
  Vic3MapView,
  Vic3Measure,
} from "@/wasm/wasm_vic3";
import { vic3Bundle } from "../../bundleUrls";
import { figuresOf } from "../../figures";
import type { DayFigures, Figures, YearFigures } from "../../figures";
import { ofEachMeasure } from "../../measures";
import type { Vic3Save } from "../../types";
import { vic3Wasm } from "../wasm";

/** The saves that share a map share these too. */
let gameFiles: Promise<Vic3GameBundle> | null = null;

let map: MapEndpoint | null = null;

/** What the pointer does on the map. `on` is null on water. */
export type PointerListener = (
  event:
    | { kind: "hover"; on: Vic3Hover | null }
    | { kind: "press"; on: Vic3Hover; at: CanvasPoint },
) => void;

type OpenSave = {
  app: Vic3App;
  /** The map shows this save, so the pointer is on its land. */
  isShown: boolean;
  /** The land of the view that was painted last, until the map shows it */
  locations: Vic3MapPaint["locations"] | null;
  onPointer: PointerListener | null;
};
let openSave: OpenSave | null = null;

/** Null when the map that shows is of other game files. It keeps the save before it until `show`. */
export async function loadSave(file: File, { chooseFiles, onProgress }: LoadSteps) {
  openSave?.app.free();
  openSave = null;

  const wasm = await vic3Wasm;
  onProgress(10, "Reading save file");
  const loader = wasm.Vic3SaveLoader.open(file);
  const { version, date, playthroughId } = loader.identity();
  const isBinary = loader.is_binary();
  const bundle = vic3Bundle(version);
  if (!(await chooseFiles(bundle, version))) {
    loader.free();
    return null;
  }
  // The files are fetched while the parser holds this worker.
  if (bundle)
    gameFiles ??= download(bundle.urls.game)
      .then((blob) => blob.arrayBuffer())
      .then((zip) => wasm.Vic3GameBundle.open(new Uint8Array(zip)));
  onProgress(10, "Reading save file");
  const gamestate = timeSync("Parse Vic3 gamestate", () => loader.parse());
  onProgress(30, "Loading game data");
  const files = (await gameFiles) ?? wasm.Vic3GameBundle.empty();
  const app = timeSync("Join Vic3 save and game data", () => gamestate.join(files));
  onProgress(10, "Drawing the map");

  const save: Vic3Save = {
    ...app.overview(),
    version,
    filesVersion: bundle?.version ?? null,
    date: check(parseDate(date), "The save has no date"),
    playthroughId,
    isBinary,
    countries: readColumns(app.country_table()),
    states: readColumns(app.state_table()),
    scales: {
      gdp: check(wasm.map_scale("gdp")),
      standardOfLiving: check(wasm.map_scale("standardOfLiving")),
      literacy: check(wasm.map_scale("literacy")),
    },
  };
  const opened: OpenSave = { app, isShown: false, locations: null, onPointer: null };
  openSave = opened;

  const dayFigures = (days: readonly number[]): DayFigures =>
    ofEachMeasure((measure) => app.figures(measure, Int32Array.from(days)));
  /** The people that the game had counted by a day, or else those of the save */
  const peopleOn = (day: number) => {
    const { people } = save.countries;
    if (day === save.day) return people;
    return app
      .people(Int32Array.of(day))
      .map((count, row) => (Number.isNaN(count) ? people[row] : count));
  };
  const figures = (day: number): Figures =>
    figuresOf(dayFigures([save.startDay, day]), peopleOn(day));

  const paint = <T>(view: Vic3MapView, run: (painted: Vic3MapPaint) => T): T => {
    const painted = app.paint(view);
    try {
      return run(painted);
    } finally {
      painted.free();
    }
  };

  return proxy({
    hasMap: () => save.hasMap,
    read: () => save,

    /**
     * Paint a view. `withFigures` also gives the figures of its day, so that the panel changes
     * with the map. A save that does not show yet keeps the view for `show`.
     */
    setView: (view: Vic3MapView, withFigures: boolean) => {
      return paint(view, (painted) => {
        if (!opened.isShown) opened.locations = painted.locations;
        else if (map) {
          const { colors, flags } = painted;
          void map.syncMapData(transfer({ colors, flags }, [colors.buffer, flags.buffer]));
        }
        const { hasNeutral, hasBand } = painted;
        return { hasNeutral, hasBand, figures: withFigures ? figures(view.day) : null };
      });
    },

    /** Put the save on the map in place of the one before it. */
    show: async (isNewMap: boolean) => {
      const { locations } = opened;
      if (openSave !== opened || !locations || !map || !save.hasMap) return;
      if (isNewMap)
        map
          .openView(save.openingLocation)
          .catch((error: unknown) => console.warn("Failed to open the map view", error));
      const names = app.map_names();
      const land = { names: names.names, locations: names.locations };
      names.free();
      const groupingTable = app.map_groups();
      await map.syncSave(
        transfer({ locations, groupingTable, names: land }, [
          locations.buffer,
          groupingTable.buffer,
          land.locations.buffer,
        ]),
      );
      opened.isShown = true;
      opened.locations = null;
    },

    onPointer: (listener: PointerListener) => {
      opened.onPointer = listener;
    },

    getEconomy: (country: number): Vic3Economy => app.economy(country),
    getLines: (rows: Uint32Array, measure: Vic3Measure) => readColumns(app.lines(rows, measure)),
    /** Each measure of all countries, one day after another */
    getFigures: (days: readonly number[]): YearFigures => ({
      ...dayFigures(days),
      people: app.people(Int32Array.from(days)),
    }),
    getFocus: (subject: Vic3MapSubject): number[] => [...app.focus(subject)],
    melt: async (): Promise<Blob> => {
      const data = await timeAsync("Read save file", () => file.arrayBuffer());
      return timeSync("Melt save file", () => wasm.melt(new Uint8Array(data)));
    },
  });
}

/** Join the map's worker to this one. Its handlers stay while saves come and go. */
export async function initialize(port: MessagePort, _level: LogLevel) {
  const endpoint = wrap<MapEndpoint>(port);
  map = endpoint;

  const at = (location: number) => openSave?.app.hover(location) ?? null;
  void endpoint.onLocationHoverUpdate(
    proxy((event) => {
      if (!openSave?.isShown) return;
      const on = event.kind === "update" ? at(event.locationIdx) : null;
      openSave.onPointer?.({ kind: "hover", on });
    }),
  );
  void endpoint.onLocationClickUpdate(
    proxy((event, point) => {
      if (!openSave?.isShown || event.kind === "clear") return;
      const on = at(event.locationIdx);
      if (on) openSave.onPointer?.({ kind: "press", on, at: point });
    }),
  );

  void endpoint.describeWorld({ ...(await vic3Wasm).map_settings(), boxSelect: false });
}
