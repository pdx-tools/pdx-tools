import { useMapHistory } from "./history/context";
import { Fragment, useCallback } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { Inset } from "@/components/atlas/Inset";
import { atlasTextButton } from "@/components/atlas/buttons";
import { MAP_MODES } from "./plate/modeConfig";
import type { ActiveProfileIdentity, EntityHeader, GoodRef, MapMode } from "@/wasm/wasm_eu5";
import { formatInt } from "@/lib/format";
import { Figure } from "./components/Figure";
import { Eu5Flag } from "./components/flags/Eu5Flag";
import { Eu5Icon } from "./components/icons/Eu5Icon";
import { formatPlateDate } from "@/features/timeline/date";
import {
  useEu5Engine,
  useEu5GroupSave,
  useEu5InsetOpen,
  useEu5MapMode,
  useEu5SaveDate,
  useEu5SelectionState,
  useEu5TimelineLive,
  useEu5World,
  useSetEu5InsetOpen,
  useEu5InsetPicks,
  useSetEu5PlateCover,
} from "./store";
import { StateEfficacyInsight } from "./features/insights/StateEfficacy";
import { ControlInsight } from "./features/insights/Control";
import { DevelopmentInsight } from "./features/insights/DevelopmentInsight";
import { WealthInsight } from "./features/insights/Wealth";
import { UnrealizedTaxBaseInsight } from "./features/insights/UnrealizedTaxBase";
import { MarketsInsight } from "./features/insights/Markets";
import { PopulationInsight } from "./features/insights/Population";
import { PopulationGrowthInsight } from "./features/insights/PopulationGrowth";
import { BuildingLevelsInsight } from "./features/insights/BuildingLevels";
import { ReligionInsight } from "./features/insights/ReligionInsight";
import { RgoInsight } from "./features/insights/Rgo";
import { PoliticalInsight } from "./features/insights/Political";
import { GoodProduction } from "./features/production/GoodProduction";
import { EntityProfileRoot } from "./features/profiles";
import { PanelNavProvider, entryName, usePanelNav } from "./features/profiles/PanelNavContext";
import { useEu5Trigger } from "./features/profiles/useEu5Trigger";

/**
 * The inset: today's insight and profile content in the plate's framed
 * box. The head holds the path above the subject, whose name heads the
 * body; off the save date, the one stamp sits under that name.
 */
export function Eu5Inset() {
  return (
    <PanelNavProvider>
      <Eu5InsetFrame />
    </PanelNavProvider>
  );
}

type PathLevel = { label: string; pop: () => void };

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

  const focus = preview ? undefined : selection?.focusedLocationDisplayName;

  // The path: the root, the selection, the location focused in it, then each
  // level a row pushed. A level's descendants go with it, so leaving it pops
  // them too.
  const path: PathLevel[] = [
    {
      label: preview ? "Campaign overview" : "World",
      pop: () => (subject ? void engine.commands.clearSelection() : nav.popTo(0)),
    },
    ...(subject
      ? [
          {
            label: subject,
            pop: () => {
              nav.popTo(0);
              if (focus != null) void engine.commands.clearFocus();
            },
          },
        ]
      : []),
    ...(focus != null ? [{ label: focus, pop: () => nav.popTo(0) }] : []),
    ...nav.stack.map((entry, i) => ({ label: entryName(entry), pop: () => nav.popTo(i + 1) })),
  ];
  const above = path.slice(0, -1);
  const atRoot = above.length === 0;
  // The players are the default scope of a group's save, so a step back from
  // another selection goes to them, and from them there is none.
  const toPlayers = groupSave && subject !== null && focus == null && nav.stack.length === 0;
  const onPlayers = toPlayers && selection?.preset === "players";
  const back = () => {
    if (nav.stack.length > 0) nav.popTo(nav.stack.length - 1);
    else if (toPlayers) void engine.commands.selectPlayers();
    else void engine.commands.clearFocusOrSelection();
  };

  return (
    <Inset
      open={open}
      onOpenChange={setOpen}
      picks={picks}
      label={`${path[path.length - 1].label} \u00b7 ${lens}`}
      crumbs={above.map((level, i) => (
        <Fragment key={`${i}:${level.label}`}>
          {i > 0 && (
            <span aria-hidden className="text-ink-2">
              /
            </span>
          )}
          <button type="button" className={cx(atlasTextButton, "truncate")} onClick={level.pop}>
            {level.label}
          </button>
        </Fragment>
      ))}
      onBack={atRoot || onPlayers ? undefined : back}
      toRoot={atRoot ? undefined : { label: path[0].label, go: path[0].pop }}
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
  const preview = useMapHistory()?.preview;
  const timelineLive = useEu5TimelineLive();
  const saveDate = useEu5SaveDate();
  // Every readout is the save's, so off its date the inset says so.
  const stale = !timelineLive && !preview;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-3.5 pt-1 pb-2">
        {!preview && <InsightPanelTitle subject={subject} />}
        {/* One wrapper on every date, so a step across the save date keeps the
            inset; the status stays mounted, so the stamp is announced. */}
        <div role="status">
          {stale && (
            <p className="mt-1 text-[13px] text-ink-2">
              at <span className="font-game-num tabular-nums">{formatPlateDate(saveDate)}</span>
            </p>
          )}
        </div>
      </div>
      <div
        className={cx("min-h-0 flex-1 overflow-y-auto border-t border-rule", stale && "grayscale")}
        data-ink={stale ? "stale" : undefined}
      >
        <PanelContentInner />
      </div>
    </div>
  );
}

/** The insight of each map mode, when nothing is selected. */
const INSIGHTS: Record<MapMode, React.ComponentType> = {
  political: PoliticalInsight,
  control: ControlInsight,
  religion: ReligionInsight,
  markets: MarketsInsight,
  development: DevelopmentInsight,
  wealth: WealthInsight,
  unrealizedTaxBase: UnrealizedTaxBaseInsight,
  rgoLevel: RgoInsight,
  buildingLevels: BuildingLevelsInsight,
  population: PopulationInsight,
  populationGrowth: PopulationGrowthInsight,
  stateEfficacy: StateEfficacyInsight,
};

function PanelContentInner() {
  const { top } = usePanelNav();
  const selectionState = useEu5SelectionState();
  const currentMapMode = useEu5MapMode();
  const preview = useMapHistory()?.preview;
  const activeProfile = preview ? null : selectionState?.activeProfile;

  if (preview)
    return (
      <p className="p-4 text-sm text-ink-2">
        Charts become available when playback pauses and this save has loaded.
      </p>
    );
  let content: React.ReactNode;

  if (top?.kind === "good") {
    content = <GoodProduction key={top.good.key} good={top.good} origin={top.origin} />;
  } else if (top) {
    content = <EntityProfileRoot identity={top.profile} />;
  } else if (activeProfile != null) {
    content = (
      <EntityProfileRoot key={profileIdentityKey(activeProfile)} identity={activeProfile} />
    );
  } else {
    const Insight = INSIGHTS[currentMapMode];
    content = <Insight />;
  }

  return <div className="flex h-full flex-col">{content}</div>;
}

function profileIdentityKey(profile: ActiveProfileIdentity) {
  if (profile.kind === "location") return `location:${profile.location.key}`;
  if (profile.kind === "country") return `country:${profile.country.key}`;
  return `market:${profile.market.key}`;
}

function InsightPanelTitle({ subject }: { subject: string | null }) {
  const nav = usePanelNav();
  const selectionState = useEu5SelectionState();
  const currentMapMode = useEu5MapMode();
  const mode = MAP_MODES[currentMapMode];
  if (nav.top?.kind === "good") return <GoodPanelTitle good={nav.top.good} />;
  const identity = nav.top?.profile ?? selectionState?.activeProfile;

  if (identity) return <ProfilePanelTitle identity={identity} />;

  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="truncate font-game-ui text-sm font-semibold text-game-ink-300">
        {mode.title ?? mode.label}
      </span>
      <InsightScopeLine subject={subject} />
    </span>
  );
}

/**
 * What every insight in this panel is a view of: the whole map, or the
 * current selection. This is the panel's line, not the map mode's, so it
 * holds still as the mode changes.
 */
function InsightScopeLine({ subject }: { subject: string | null }) {
  const selection = useEu5SelectionState();
  const world = useEu5World();

  const parts: string[] = [];
  if (subject == null || selection == null) {
    parts.push("World", countOf(world.locationCount, "location"));
    parts.push(countOf(world.countryCount, "country", "countries"));
  } else {
    parts.push(subject, countOf(selection.locationCount, "location"));
    if (selection.entityCount > 1) {
      parts.push(countOf(selection.entityCount, "country", "countries"));
    }
  }

  return (
    <span className="truncate font-game-num text-[12px] text-game-ink-500 tabular-nums">
      {parts.join(" \u00b7 ")}
    </span>
  );
}

function countOf(n: number, singular: string, plural = `${singular}s`) {
  return `${formatInt(n)} ${n === 1 ? singular : plural}`;
}

/** A good's production; the page states its scope, the world or the selection. */
function GoodPanelTitle({ good }: { good: GoodRef }) {
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="inline-flex min-w-0 items-center gap-2 font-game-ui text-sm font-semibold text-game-ink-300">
        <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
        <span className="truncate">{good.name}</span>
      </span>
      <span className="truncate font-game-num text-[12px] text-game-ink-500">
        Production · last month
      </span>
    </span>
  );
}

function ProfilePanelTitle({ identity }: { identity: ActiveProfileIdentity }) {
  if (identity.kind === "location") {
    return (
      <span className="truncate font-game-ui text-sm font-semibold text-game-ink-300">
        {identity.location.name}
      </span>
    );
  }

  const entity = identity.kind === "country" ? identity.country : identity.market;
  return <EntityPanelTitle kind={identity.kind} id={entity.key} fallbackLabel={entity.name} />;
}

function EntityPanelTitle({
  kind,
  id,
  fallbackLabel,
}: {
  kind: "country" | "market";
  id: number;
  fallbackLabel: string;
}) {
  const { data: header } = useEu5Trigger(
    (engine) => {
      if (kind === "country") {
        return engine.queries.getCountryProfile(id).then((profile) => profile?.header);
      }
      return engine.queries.getMarketProfile(id).then((profile) => profile?.header);
    },
    [id, kind],
  );

  if (!header) {
    return (
      <span className="truncate font-game-ui text-sm font-semibold text-game-ink-300">
        {fallbackLabel}
      </span>
    );
  }

  return <EntityTitleContent header={header} />;
}

function EntityTitleContent({ header }: { header: EntityHeader }) {
  // Off the save date the figures are the save's, as the stamp under them says.
  const stale = !useEu5TimelineLive();
  // Countries get a rich header: the coat of arms at its native atlas size
  // (72px) alongside the tag, name, and headline stats. Non-country entities
  // (markets) have no flag, so they stay a compact color-swatch + name label.
  if (!header.tag) {
    return (
      <span className="inline-flex max-w-full min-w-0 items-center gap-2">
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-[1px] border border-game-rim"
          style={{ backgroundColor: header.colorHex }}
        />
        <span className="truncate font-game-ui text-sm font-semibold text-game-ink-300">
          {header.name}
        </span>
      </span>
    );
  }

  return (
    <span className="flex min-w-0 items-center gap-3">
      <Eu5Flag
        flag={header.flag}
        colorHex={header.colorHex}
        size="xl"
        alt={`${header.name} flag`}
        className="shrink-0 rounded-[2px] border border-game-rim"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-game-num text-[12px] tracking-[0.04em] text-ink-2">
            {header.tag}
          </span>
          <span className="truncate font-game-ui text-base font-semibold text-game-ink-100">
            {header.name}
          </span>
        </span>
        <span
          className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"
          data-ink={stale ? "stale" : undefined}
        >
          <HeadlineStat
            label="Locations"
            value={<Figure value={header.headline.locationCount} form="count" />}
          />
          <HeadlineStat
            label="Development"
            value={<Figure value={header.headline.totalDevelopment} />}
          />
          <HeadlineStat
            label="Population"
            value={<Figure value={header.headline.totalPopulation} form="count" />}
          />
        </span>
      </span>
    </span>
  );
}

function HeadlineStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <span className="flex items-baseline gap-1">
      <span className="font-game-num text-[13px] font-medium text-game-ink-100 tabular-nums">
        {value}
      </span>
      <span className="text-game-label text-game-ink-500 uppercase">{label}</span>
    </span>
  );
}
