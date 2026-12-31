import { useCallback } from "react";
import { ExportActions, useMelt, useScreenshot } from "@/components/atlas/ExportActions";
import { KeyLegend, NoMapLegend } from "@/components/atlas/Legend";
import { ModeMenu } from "@/components/atlas/ModeMenu";
import { PlateTools } from "@/components/atlas/PlateTools";
import { MenuGroup, MenuRule, SaveMenu } from "@/components/atlas/SaveMenu";
import { SearchBox } from "@/components/atlas/SearchBox";
import type { SearchGroup, SearchHit } from "@/components/atlas/SearchBox";
import { usePanelNav } from "@/components/panel/nav";
import { AddSavesActions } from "@/features/campaign/AddSaves";
import type { AddSaves } from "@/features/campaign/AddSaves";
import { localSaveName } from "@/features/campaign/types";
import { useEngineActions } from "@/features/engine";
import { formatIsoDate } from "@/lib/gameDate";
import type { MapMode, SaveSummary } from "@/wasm/wasm_hoi4";
import { CountryFlag } from "../pages/CountryFlag";
import { playersOf } from "../pages/pages";
import { clearArea, frame, useOpen } from "../panel";
import { changeLayers, changeView, useHoi4, useHoi4Store } from "../store/hoi4Store";
import type { Hoi4State } from "../store/hoi4Store";
import type { SearchResult } from "../workers/game/search";
import { SHORTCUT_GROUPS } from "./shortcuts";

const MODES = { factions: "Factions", political: "Political" } as const satisfies Record<
  MapMode,
  string
>;

export function Hoi4ModeMenu() {
  const store = useHoi4Store();
  return (
    <ModeMenu
      value={useHoi4((state) => state.view.mode)}
      groups={[
        [
          { value: "factions", label: MODES.factions },
          { value: "political", label: MODES.political },
        ],
      ]}
      onSelect={(mode) => {
        changeView(store, { mode });
        // A phone's full sheet hides the map that this paints.
        store.setState(({ picks }) => ({ picks: picks + 1 }));
      }}
    />
  );
}

/** Whose map the page has, where it is not that of the save */
const mapNote = ({ summary: { hasMap, isOwnMap, mods }, engine }: Hoi4State) =>
  !hasMap || isOwnMap
    ? null
    : mods.length > 0
      ? "Base game map"
      : `Map of ${engine.info.bundleVersion}`;

export const Hoi4Legend = () => {
  const legend = useHoi4((state) => state.legend);
  const hasMap = useHoi4((state) => state.summary.hasMap);
  const version = useHoi4((state) => state.summary.version);
  const isModded = useHoi4((state) => state.summary.mods.length > 0);
  const note = useHoi4(mapNote);
  if (hasMap) return <KeyLegend entries={legend} note={note} />;
  const [major, minor] = (version ?? "").split(".");
  return <NoMapLegend version={minor && !isModded ? `${major}.${minor}` : null} />;
};

export function Hoi4MapTools() {
  const store = useHoi4Store();
  const map = useHoi4((state) => state.engine.map);
  const layers = useHoi4((state) => state.layers);
  const land = usePanelNav().path.at(-1)?.land;
  return (
    <PlateTools
      map={
        map && {
          zoom: ({ x, y }, steps) => map.zoomAbout(x, y, steps),
          clearArea: () => clearArea(store),
          frameSelection: land ? () => frame(store, land) : null,
          frameWorld: map.fitMap,
        }
      }
      layers={[
        {
          label: "Names",
          shortcut: "N",
          checked: layers.names,
          onCheckedChange: (names) => changeLayers(store, { names }),
        },
        {
          label: "Inner borders",
          shortcut: "B",
          checked: layers.borders,
          onCheckedChange: (borders) => changeLayers(store, { borders }),
        },
      ]}
    />
  );
}

export function useHoi4Screenshot() {
  const { map } = useHoi4((state) => state.engine);
  const note = useHoi4(mapNote);
  const { date } = useHoi4((state) => state.summary);
  const name = useHoi4((state) => state.name);
  const mode = useHoi4((state) => state.view.mode);
  // The script values are of the country, whose page is under theirs.
  const page = usePanelNav().path.findLast(({ subject }) => subject.kind !== "script");
  const title = page?.name ?? "World";
  return useScreenshot({
    draw: (fullResolution) =>
      map
        ? map.screenshot({ title, date, note }, fullResolution)
        : Promise.reject(new Error("The save has no map")),
    fileName: `${name}-${formatIsoDate(date)}-${mode}`,
  });
}

export function Hoi4SaveMenu({
  addSaves,
  screenshot,
}: {
  addSaves: AddSaves;
  screenshot: ReturnType<typeof useHoi4Screenshot>;
}) {
  const { resetSaveAnalysis } = useEngineActions();
  const { info, queries, map } = useHoi4((state) => state.engine);
  const filename = useHoi4((state) => localSaveName(state.input));
  const melt = useMelt({ melt: queries.melt, filename });
  return (
    <SaveMenu
      label={useHoi4((state) => state.name)}
      shortcuts={SHORTCUT_GROUPS}
      onLeave={resetSaveAnalysis}
    >
      <MenuGroup label="Campaign">
        <AddSavesActions saves={addSaves} />
      </MenuGroup>
      {(map || info.isMeltable) && <MenuRule />}
      {(map || info.isMeltable) && (
        <ExportActions screenshot={map && screenshot} melt={info.isMeltable ? melt : null} />
      )}
    </SaveMenu>
  );
}

const GROUPS = [
  ["Wars", "war"],
  ["Countries", "country"],
  ["Cities", "city"],
] as const;

type Hit = SearchHit & { result: SearchResult };

function toHit(result: SearchResult, summary: SaveSummary): Hit {
  const { countries } = summary;
  const { kind, id, name, holder, found } = result;
  const country = kind === "country" ? countries[id] : null;
  const isPlayer = found !== null && country?.players.includes(found);
  // A tag that stands for a name is not always the country that the game files have for it.
  const alias = found && country?.isNamedByKey ? `${found} in the base game` : found;
  return {
    key: `${kind}-${id}`,
    name,
    mark: country && <CountryFlag country={country} size={18} />,
    note: country
      ? // The name that was typed, where the one that shows is another
        ((isPlayer ? found : playersOf(summary, id).join(", ") || alias) ?? undefined)
      : holder === null
        ? undefined
        : countries[holder].name,
    result,
  };
}

export function Hoi4Search() {
  const { queries } = useHoi4((state) => state.engine);
  const summary = useHoi4((state) => state.summary);
  const open = useOpen();
  const search = useCallback(
    async (query: string): Promise<SearchGroup<Hit>[]> => {
      const hits = (await queries.search(query)).map((result) => toHit(result, summary));
      return GROUPS.map(([heading, kind]) => ({
        heading,
        hits: hits.filter(({ result }) => result.kind === kind),
      })).filter((group) => group.hits.length > 0);
    },
    [queries, summary],
  );
  return (
    <SearchBox
      label="Search wars, countries, players and cities"
      search={search}
      onSelect={async ({ result: { kind, id, name, points, holder } }) => {
        if (kind === "war") open.war(id);
        else if (kind === "country") open.country(id);
        else if (holder !== null) open.city({ location: id, name, points: points ?? 0 }, holder);
      }}
      preset={null}
    />
  );
}
