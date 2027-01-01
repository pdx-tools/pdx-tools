import { useCallback, useMemo } from "react";
import {
  ExportActions,
  ScreenshotButton,
  useMelt,
  useScreenshot,
} from "@/components/atlas/ExportActions";
import { KeyItem, KeyLegend, NoMapLegend } from "@/components/atlas/Legend";
import { ModeMenu } from "@/components/atlas/ModeMenu";
import { PlateTools } from "@/components/atlas/PlateTools";
import { MenuAction, MenuRule, SaveMenu } from "@/components/atlas/SaveMenu";
import { SearchBox } from "@/components/atlas/SearchBox";
import type { ShortcutGroup } from "@/components/atlas/ShortcutPanel";
import { RampLegend } from "@/components/atlas/TopLine";
import { useColorScheme } from "@/components/atlas/colorScheme";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { Swatch } from "@/components/panel/names";
import { useEngineActions } from "@/features/engine";
import { localSaveName } from "@/features/campaign/types";
import { useTriggeredAction } from "@/hooks/useTriggeredAction";
import { downloadData } from "@/lib/downloadData";
import { fold } from "@/lib/fold";
import { mapNote } from "@/lib/gameBundles";
import { dateFromDayNumber, formatIsoDate, formatPlateDate, yearOf } from "@/lib/gameDate";
import { check } from "@/lib/isPresent";
import { useCamera } from "../camera";
import { yearsCsv } from "../csv";
import { isDated, MODE_LABELS, scaleLabels } from "../measures";
import { colorOf, playerOf } from "../panel/names";
import { NEUTRAL, useEngine, useIsLive, useSave, useVic3 } from "../store/vic3Store";
import { ownCountry, subjectOf } from "../store/view";
import type { Vic3MapMode, Vic3MapSubject, Vic3Save } from "../types";
import { AddSavesLink, AddSavesMenu, useIsAlone } from "./AddSaves";
import { drawScreenshotCaption } from "./screenshotCaption";

/** What the page is called: the country of a single player, or the kind of game */
export function titleOfSave(save: Vic3Save): string {
  const own = ownCountry(save);
  if (own !== null) return save.countries.name[own];
  return save.multiplayer ? "Multiplayer" : "Observer";
}

const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    label: "Navigation",
    shortcuts: [
      { action: "Pan", keys: ["Drag", "W", "A", "S", "D"] },
      { action: "Zoom", keys: ["Scroll", "−", "+"] },
      { action: "Zoom to selection", keys: ["F"] },
      { action: "Whole map", keys: ["0"] },
    ],
  },
  {
    label: "Selection",
    shortcuts: [
      { action: "Select, then a state in it", keys: ["Click"] },
      { action: "Up a page", keys: ["Esc"] },
      { action: "Undo", modifiers: ["Ctrl"], keys: ["Z"] },
    ],
  },
  {
    label: "Date",
    shortcuts: [
      { action: "Play or pause", keys: ["Space"] },
      { action: "Step a year", keys: ["←", "→"] },
      { action: "Start or end", keys: ["Home", "End"] },
      { action: "Previous or next save", keys: ["[", "]"] },
    ],
  },
  {
    label: "Tools",
    shortcuts: [
      { action: "Search", keys: ["/"] },
      { action: "Map modes", keys: ["M"] },
      { action: "Names", keys: ["N"] },
      { action: "State borders", keys: ["B"] },
    ],
  },
];

function useVic3Screenshot() {
  const save = useSave();
  const map = useVic3(({ loaded }) => loaded.map);
  const mode = useVic3(({ view }) => view.mode);
  const date = dateFromDayNumber(useVic3(({ shown }) => shown.day));
  const isLive = useIsLive();
  const title = titleOfSave(save);
  const screenshot = useScreenshot({
    draw: (fullResolution) =>
      check(map).screenshot(
        drawScreenshotCaption({
          title,
          date: formatPlateDate(date),
          note:
            [mapNote(save, save.filesVersion), !isLive && `Borders of ${yearOf(save.day)}`]
              .filter(Boolean)
              .join(", ") || null,
          mode: MODE_LABELS[mode],
          scale:
            mode === "political"
              ? null
              : { colors: save.scales[mode].colors, labels: scaleLabels(mode, save.scales[mode]) },
          fullResolution,
        }),
        fullResolution,
      ),
    fileName: `${title}-${formatIsoDate(date)}-${MODE_LABELS[mode].toLowerCase().replaceAll(" ", "-")}`,
  });
  return map && screenshot;
}

export function Vic3SaveMenu() {
  const { resetSaveAnalysis } = useEngineActions();
  const save = useSave();
  const { queries, readYears } = useVic3(({ loaded }) => loaded);
  const filename = useVic3(({ saveInput }) => localSaveName(saveInput));
  const melt = useMelt({ melt: () => queries.melt(), filename });
  const screenshot = useVic3Screenshot();
  const { run: exportCsv } = useTriggeredAction({
    action: async () => {
      const csv = yearsCsv(save, await readYears());
      const name = filename.replace(/\.v3$/, "");
      downloadData(new Blob([csv], { type: "text/csv" }), `${name}-stats.csv`);
    },
    errorTitle: "Export error",
  });
  return (
    <SaveMenu label={titleOfSave(save)} shortcuts={SHORTCUTS} onLeave={resetSaveAnalysis}>
      <AddSavesMenu />
      <MenuRule />
      <ExportActions screenshot={screenshot} melt={save.isBinary ? melt : null}>
        <MenuAction onClick={() => void exportCsv()}>Export CSV</MenuAction>
      </ExportActions>
    </SaveMenu>
  );
}

export function Vic3ScreenshotButton() {
  const screenshot = useVic3Screenshot();
  return screenshot && <ScreenshotButton screenshot={screenshot} />;
}

const MODES: readonly (readonly Vic3MapMode[])[] = [
  ["political"],
  ["gdp", "standardOfLiving", "literacy"],
];

export function Vic3ModeMenu() {
  const { hasMap } = useSave();
  const engine = useEngine();
  const mode = useVic3(({ view }) => view.mode);
  const phone = usePlateLayout() === "phone";
  const groups = MODES.filter((group) => hasMap || !group.includes("political")).map((group) =>
    group.map((value) => ({ value, label: MODE_LABELS[value] })),
  );
  return (
    <ModeMenu
      value={mode}
      groups={groups}
      // The short word leaves the game its name.
      buttonLabel={phone && mode === "standardOfLiving" ? "SoL" : undefined}
      onSelect={(mode) => {
        engine.setMode(mode);
        engine.showMap();
      }}
    />
  );
}

/** Only what is on the land of this save */
export function Vic3Legend() {
  const save = useSave();
  const { hasMap, scales, day, version } = save;
  const note = mapNote(save, save.filesVersion);
  const mode = useVic3(({ view }) => view.mode);
  const { hasNeutral, hasBand } = useVic3(({ shown }) => shown);
  const isLive = useIsLive();
  const isAlone = useIsAlone();
  const color = NEUTRAL[useColorScheme()];
  if (!hasMap) {
    const [major, minor] = version.split(".");
    return <NoMapLegend version={save.mods.length > 0 ? null : `${major}.${minor}`} />;
  }
  if (mode === "political") {
    const entries = [
      ...(hasBand ? [{ label: "Subject", colors: ["#d8d3c6"], band: "#59636e" }] : []),
      ...(hasNeutral ? [{ label: "No player", colors: [color] }] : []),
    ];
    return (entries.length > 0 || note) && <KeyLegend entries={entries} note={note} />;
  }
  const scale = scales[mode];
  const hasDate = isAlone ? isDated(mode, save) : !isLive;
  return (
    <RampLegend
      background={`linear-gradient(to right, ${scale.colors.join(", ")})`}
      labels={scaleLabels(mode, scale)}
    >
      {(hasNeutral || hasDate || note) && (
        <>
          {hasNeutral && <KeyItem label="No record" colors={[color]} />}
          {note && <span className="text-ink-2">{note}</span>}
          {/* The link stays here while the date moves, so the note that it follows does too. */}
          {hasDate && (
            <span className="flex items-center gap-1">
              Borders of {yearOf(day)}
              {isAlone && <AddSavesLink />}
            </span>
          )}
        </>
      )}
    </RampLegend>
  );
}

export function Vic3MapTools() {
  const map = useVic3(({ loaded }) => loaded.map);
  const pick = useVic3(({ view }) => view.pick);
  const engine = useEngine();
  const { clearArea, frame } = useCamera();
  return (
    <PlateTools
      map={
        map && {
          zoom: ({ x, y }, steps) => map.zoomAbout(x, y, steps),
          clearArea,
          frameSelection: pick && (() => frame(subjectOf(pick))),
          frameWorld: map.fitMap,
        }
      }
      layers={[
        {
          label: "Names",
          shortcut: "N",
          checked: useVic3((state) => state.namesVisible),
          onCheckedChange: engine.setNamesVisible,
        },
        {
          label: "State borders",
          shortcut: "B",
          checked: useVic3((state) => state.bordersVisible),
          onCheckedChange: engine.setBordersVisible,
        },
      ]}
    />
  );
}

/** Of each kind, the best ones */
const HITS = 7;

export function Vic3Search() {
  const save = useSave();
  const { open } = useCamera();

  const entries = useMemo(() => {
    const { countries, states } = save;
    const landed = new Set(states.owner);
    return {
      countries: countries.name.flatMap((name, row) => {
        if (!landed.has(row)) return [];
        const player = playerOf(save, row);
        return {
          subject: { kind: "country", row } as Vic3MapSubject,
          name,
          note: player ?? undefined,
          text: fold(name),
          tag: fold(countries.tag[row]),
          player: fold(player ?? ""),
        };
      }),
      states: states.name.map((name, row) => ({
        subject: { kind: "state", row } as Vic3MapSubject,
        name,
        note: countries.name[states.owner[row]],
        text: fold(name),
        tag: "",
        player: "",
      })),
    };
  }, [save]);

  const search = useCallback(
    async (query: string) => {
      const wanted = fold(query);
      type Entry = (typeof entries.countries)[number];
      /** An exact tag or player, then names that begin with it, the shortest first */
      const order = ({ tag, player, text }: Entry) =>
        (tag === wanted || player === wanted ? 0 : text.startsWith(wanted) ? 1e3 : 2e3) +
        text.length;
      const find = (heading: string, among: Entry[]) => ({
        heading,
        hits: among
          .filter(
            ({ text, tag, player }) =>
              text.includes(wanted) || tag === wanted || player.startsWith(wanted),
          )
          .toSorted((a, b) => order(a) - order(b))
          .slice(0, HITS)
          .map(({ subject, name, note }) => ({
            key: `${subject.kind}-${subject.row}`,
            name,
            note,
            mark: subject.kind === "country" && <Swatch color={colorOf(save, subject.row)} />,
            subject,
          })),
      });
      return [find("Countries", entries.countries), find("States", entries.states)].filter(
        ({ hits }) => hits.length > 0,
      );
    },
    [entries, save],
  );

  return (
    <SearchBox
      label="Search countries and states"
      search={search}
      onSelect={async ({ subject }) => open(subject)}
      preset={null}
    />
  );
}
