import { useMapHistory } from "./history/context";
import { useCallback } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { Inset } from "@/components/atlas/Inset";
import { atlasTextButton } from "@/components/atlas/buttons";
import { MAP_MODES } from "./plate/modeConfig";
import { ErrorCatcher } from "@/features/errors";
import type { MapMode } from "@/wasm/wasm_eu5";
import {
  FilterLine,
  FilterName,
  Panel,
  PanelMapProvider,
  PanelProvider,
  PanelWaiting,
  setActions,
  usePanelMap,
  usePanelNav,
  useScrollPlace,
} from "./panel";
import { usePanelSet } from "./panel/set";
import { useTables } from "./tables";
import {
  useEu5Engine,
  useEu5GroupSave,
  useEu5InsetOpen,
  useEu5MapMode,
  useEu5SelectionState,
  useEu5TimelineLive,
  useSetEu5InsetOpen,
  useEu5InsetPicks,
  useSetEu5PlateCover,
} from "./store";
import { CountryPanel } from "./features/country";
import {
  BuildingLevelsPanel,
  ControlPanel,
  DevelopmentPanel,
  EffectiveDevelopmentPanel,
  TaxBaseGapPanel,
  WealthPanel,
} from "./features/land";
import { LocationPanel } from "./features/location";
import { GrowthPanel, PopulationPanel, ReligionPanel } from "./features/people";
import { PoliticalPanel } from "./features/powers";
import { GoodPanel, MarketPanel, MarketsPanel, RgoPanel } from "./features/trade";

/**
 * The plate's docked panel: what the map mode shows of the world or of a
 * selection, or one subject. Its head holds the path above the subject, whose
 * name heads the panel.
 */
export function Eu5Inset() {
  return (
    <PanelProvider>
      <PanelMapProvider>
        <Eu5InsetFrame />
      </PanelMapProvider>
    </PanelProvider>
  );
}

function Eu5InsetFrame() {
  const open = useEu5InsetOpen();
  const setOpen = useSetEu5InsetOpen();
  const picks = useEu5InsetPicks();
  const setPlateCover = useSetEu5PlateCover();
  const setSheetHeight = useCallback((px: number) => setPlateCover("sheet", px), [setPlateCover]);
  const engine = useEu5Engine();
  const groupSave = useEu5GroupSave();
  const nav = usePanelNav();
  const selection = useEu5SelectionState();
  const mapMode = useEu5MapMode();
  const preview = useMapHistory()?.preview;
  const lens = MAP_MODES[mapMode].label;
  const subject = preview ? null : selectionName(selection);
  const { picked } = nav;

  const focus = preview ? undefined : selection?.focusedLocationDisplayName;

  // The path: the root, the selection, the location focused in it, then each
  // level a row pushed. A level's descendants go with it, so leaving it pops
  // them too. A filter is the root of its pages, and a step back keeps it.
  const isFilter = subject !== null && !picked;
  const path: React.ComponentProps<typeof Inset>["path"] = [
    ...(isFilter
      ? []
      : [
          {
            label: preview ? "Campaign overview" : "World",
            onOpen: () => (subject ? void engine.commands.clearSelection() : nav.popTo(0)),
          },
        ]),
    ...(subject
      ? [
          {
            label: isFilter && selection?.preset !== "players" ? <FilterName /> : subject,
            onOpen: () => {
              nav.popTo(0);
              if (focus != null) void engine.commands.clearFocus();
            },
          },
        ]
      : []),
    ...(focus != null ? [{ label: focus, onOpen: () => nav.popTo(0) }] : []),
    ...nav.path.map(({ name }, i) => ({ label: name, onOpen: () => nav.popTo(i + 1) })),
  ];
  // A good stands under its market, also when a cell of the prices opened it.
  const within = nav.path.at(-1)?.within;
  const before = nav.path.at(-2)?.target;
  const isUnderMarket = before
    ? before.kind === "market" && before.row === within?.target.row
    : picked?.kind === "market" &&
      within?.land?.kind === "market" &&
      picked.market.key === within.land.marketId;
  if (within && !isUnderMarket)
    path.splice(-1, 0, {
      label: within.name,
      onOpen: () => nav.popTo(nav.path.length - 1, within),
    });
  const narrowed = usePanelSet((set) => set.narrowed !== null);
  const above = path.slice(0, -1);
  const atRoot = above.length === 0;
  // The players are the default scope of a group's save, so a step back from
  // another selection goes to them, and from them there is none.
  const toPlayers = groupSave && subject !== null && focus == null && nav.path.length === 0;
  const onPlayers = toPlayers && selection?.preset === "players";
  const back = () => {
    if (nav.path.length > 0) nav.popTo(nav.path.length - 1);
    else if (toPlayers) void engine.commands.selectPlayers();
    else void engine.commands.clearFocusOrSelection();
  };

  return (
    <Inset
      open={open}
      onOpenChange={setOpen}
      picks={picks}
      label={
        <>
          {path[path.length - 1].label} {"\u00b7"} {lens}
        </>
      }
      path={above}
      filter={
        atRoot && !preview ? (
          <ErrorCatcher fallback={() => <>{subject ?? "World"}</>}>
            <FilterLine />
          </ErrorCatcher>
        ) : undefined
      }
      // The first Esc clears what a drag narrowed, and the next one steps back.
      onBack={narrowed ? () => setActions.clear() : atRoot || onPlayers ? undefined : back}
      onSheetHeight={setSheetHeight}
    >
      {open ? <InsetBody subject={subject} /> : null}
    </Inset>
  );
}

/** The name of a selection, or null when nothing is selected. */
function selectionName(selection: ReturnType<typeof useEu5SelectionState>): string | null {
  if (!selection || selection.isEmpty) return null;
  return selection.preset === "players" ? "Players" : (selection.scopeDisplayName ?? "Selection");
}

function InsetBody({ subject }: { subject: string | null }) {
  const isPreview = !!useMapHistory()?.preview;
  const { pageKey } = usePanelNav();
  const box = useScrollPlace<HTMLDivElement>();
  // Every figure is the save's, so off its date the panel is gray.
  const isStale = !useEu5TimelineLive() && !isPreview;
  return (
    <div
      ref={box}
      className={cx(
        "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1",
        isStale && "grayscale",
      )}
      data-ink={isStale ? "stale" : undefined}
    >
      {/* It stays while pages come and go, so that its height tells of each. */}
      <div>
        {isPreview ? (
          <p className="p-4 text-sm text-ink-2">Charts appear once you pause.</p>
        ) : (
          <ErrorCatcher
            key={pageKey}
            fallback={({ resetError }) => (
              <p className="p-4 text-[13px] text-ink-2">
                Could not show this panel.{" "}
                <button type="button" className={atlasTextButton} onClick={resetError}>
                  Try again
                </button>
              </p>
            )}
          >
            <Page subject={subject} />
          </ErrorCatcher>
        )}
      </div>
    </div>
  );
}

/** The panel of each map mode: the world's, or that of a selection of several */
const PANELS: Record<MapMode, React.ComponentType> = {
  political: PoliticalPanel,
  control: ControlPanel,
  religion: ReligionPanel,
  markets: MarketsPanel,
  development: DevelopmentPanel,
  wealth: WealthPanel,
  unrealizedTaxBase: TaxBaseGapPanel,
  rgoLevel: RgoPanel,
  buildingLevels: BuildingLevelsPanel,
  population: PopulationPanel,
  populationGrowth: GrowthPanel,
  stateEfficacy: EffectiveDevelopmentPanel,
};

/** The page on top of the path, else the picked subject, else the map mode's panel */
function Page({ subject }: { subject: string | null }) {
  const { path, picked } = usePanelNav();
  const opened = path.at(-1);
  const map = usePanelMap();
  // The map is of these tables. Where they cannot be read, this throws.
  useTables("countries", "locations", "trade");
  const mode = useEu5MapMode();
  if (!opened && !picked) {
    const ModePanel = PANELS[mode];
    return <ModePanel />;
  }
  if (!map) return <PanelWaiting name={opened?.name ?? subject ?? ""} title="Standing" />;
  const target = opened?.target ?? (picked && map.page(picked));
  switch (target?.kind) {
    case "country":
      return <CountryPanel row={target.row} />;
    case "location":
      return <LocationPanel row={target.row} />;
    case "market":
      return <MarketPanel row={target.row} />;
    case "good":
      return <GoodPanel good={target.row} market={target.market} />;
    case undefined:
      return <Panel name={subject ?? ""} scope="Nobody owns this land or lives on it." />;
  }
}
