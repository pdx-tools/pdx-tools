import { useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import FireIcon from "@heroicons/react/24/outline/FireIcon";
import { cx } from "class-variance-authority";
import { Tooltip } from "@/components/Tooltip";
import { formatInt } from "@/lib/format";
import type { CountryHealth, CountryStat } from "@/wasm/wasm_eu4";
import { CountryStatBreakdown } from "../../../components/stat-breakdown/CountryStatPopover";
import { Flag } from "../../../components/avatars";
import { GameIconSprite } from "../../../components/icons";
import {
  cellText,
  compact,
  DASH,
  facetOf,
  oneDecimalPercent,
  rank,
  reference,
  regiments,
  treasuryMonths,
} from "./facets";
import type { Chip, Class, Facet, Lobby } from "./facets";

/** The fill of each class: none at 0, red worse, blue better */
export const TINT: Record<Class, string> = {
  [-3]: "bg-[#ec7272] text-gray-900 dark:bg-[#b0303f] dark:text-slate-50",
  [-2]: "bg-[#f8bdbd] dark:bg-[#8a2a3e]",
  [-1]: "bg-[#fde8e8] dark:bg-[#552430]",
  0: "",
  1: "bg-[#e2ebfb] dark:bg-[#22325a]",
  2: "bg-[#b1ccf5] dark:bg-[#2a4d8f]",
  3: "bg-[#6b9be8] text-gray-900 dark:bg-[#2f61bf] dark:text-slate-50",
};

const ordinal = (n: number) =>
  n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));

/** "=4" for a rank tied with another */
export function rankText(row: CountryHealth, f: Facet, lobby: Lobby, long?: boolean) {
  const r = rank(row, f, lobby);
  if (!r) return "";
  return `${r.tied ? "=" : ""}${long ? `${ordinal(r.rank)} of ${r.of}` : r.rank}`;
}

/** A facet's icon; discipline's is drawn too dark for a dark sheet */
export function FacetIcon({
  facet,
  size = 20,
  className,
}: {
  facet: Facet;
  size?: number;
  className?: string;
}) {
  if (!facet.icon) return null;
  return (
    <GameIconSprite
      src={facet.icon}
      alt=""
      size={size}
      className={cx(
        className,
        facet.key === "discipline" && "dark:brightness-[2.1] dark:contrast-[1.15]",
      )}
    />
  );
}

/** How far a row is from the reference: "×1.60 vs Scotland", "level with median" */
function distance(row: CountryHealth, f: Facet, lobby: Lobby) {
  const { value: base, pinned } = reference(lobby, f);
  const s = f.score(row, lobby);
  if (s === null || base === null || row === lobby.pin) return null;
  const against = pinned ? lobby.pin?.name : "median";
  if (f.kind === "ratio") {
    if (!(base > 0)) return null;
    const r = s / base;
    if (Math.abs(r - 1) < 0.005) return `level with ${against}`;
    return `×${r.toFixed(r >= 10 ? 0 : r >= 2 ? 1 : 2)} vs ${against}`;
  }
  const d = s - base;
  if (Math.abs(d) < 0.05) return `level with ${against}`;
  return `${d > 0 ? "+" : "−"}${f.format(Math.abs(d))} vs ${against}`;
}

const Line = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className="flex justify-between gap-6">
    <span className="text-gray-500 dark:text-slate-400">{label}</span>
    <span className="text-right tabular-nums">{children}</span>
  </div>
);

const Rule = () => <hr className="my-1 border-gray-200 dark:border-slate-700" />;

/** The lines behind a facet's value */
function Details({ row, f, lobby }: { row: CountryHealth; f: Facet; lobby: Lobby }) {
  const { regiments, ships } = row;
  const general = row.bestGeneral;
  const admiral = row.bestAdmiral;
  switch (f.key) {
    case "treasury": {
      const savings = row.treasury - row.loans >= 0 && row.income < lobby.medianIncome;
      return (
        <>
          <Line label="Treasury">{formatInt(row.treasury)}</Line>
          <Line label="Loans">{formatInt(row.loans)}</Line>
          <Line label="Income">{compact(row.income)}</Line>
          <Line label={savings ? "Months of median income" : "Months of income"}>
            {compact(treasuryMonths(row, lobby.medianIncome))}
          </Line>
        </>
      );
    }
    case "balance":
      return (
        <>
          <Line label="Monthly balance">{compact(row.monthlyBalance)}</Line>
          <Line label="Income">{compact(row.income)}</Line>
        </>
      );
    case "army":
      return (
        <>
          <Line label="Men">{compact(row.army * 1000)}</Line>
          <Rule />
          <Line label="Infantry / cavalry / artillery regiments">
            {regiments.infantry} / {regiments.cavalry} / {regiments.artillery}
          </Line>
          <Line label="Mercenary regiments">{regiments.mercenary}</Line>
        </>
      );
    case "manpower":
    case "maxManpower":
      return (
        <>
          <Line label="Pool">{compact(row.manpower * 1000)}</Line>
          <Line label="After reinforcing">{compact(row.netManpower * 1000)}</Line>
          <Line label="Max manpower">{compact(row.maxManpower * 1000)}</Line>
        </>
      );
    case "general":
    case "tradition":
      return (
        <>
          {general ? (
            <>
              <Line label={general.name}>
                {general.fire + general.shock + general.maneuver + general.siege} pips
              </Line>
              <Line label="Fire / shock / maneuver / siege">
                {general.fire} / {general.shock} / {general.maneuver} / {general.siege}
              </Line>
            </>
          ) : (
            <Line label="No general">{null}</Line>
          )}
          <Line label="Army tradition">{Math.round(row.armyTradition)}</Line>
        </>
      );
    case "navy":
    case "admiral":
    case "navalMorale":
      return (
        <>
          <Line label="Heavy / light / galley">
            {ships.heavy} / {ships.light} / {ships.galley}
          </Line>
          <Line label="Transports">{ships.transport}</Line>
          <Rule />
          <Line label="Admiral">
            {admiral
              ? `${admiral.name} · ${admiral.fire + admiral.shock + admiral.maneuver}`
              : "none"}
          </Line>
          <Line label="Naval morale">{cellText(row, facetOf("navalMorale"), lobby)}</Line>
          <Line label="Navy tradition">{Math.round(row.navyTradition)}</Line>
        </>
      );
    case "tech":
    case "techAdm":
    case "techDip":
      return (
        <Line label="Adm / dip / mil">
          {row.technology.adm} / {row.technology.dip} / {row.technology.mil}
        </Line>
      );
    case "atWar":
      return (
        <>
          {row.wars.map((war) => (
            <div key={war}>{war}</div>
          ))}
          <Rule />
          <Line label="War exhaustion">{row.warExhaustion.toFixed(1)}</Line>
        </>
      );
    default:
      return <Line label={f.label}>{cellText(row, f, lobby)}</Line>;
  }
}

/** Where a row stands: its rank, its distance from the reference, and the reference */
function Standing({ row, f, lobby }: { row: CountryHealth; f: Facet; lobby: Lobby }) {
  const { value, pinned } = reference(lobby, f);
  const away = distance(row, f, lobby);
  // A state, like at war, is no standing to rank
  const ranked = f.kind === "state" ? "" : rankText(row, f, lobby, true);
  if (!ranked && !away && value === null && f.kind !== "anchors") return null;
  return (
    <>
      <Rule />
      {ranked && <Line label="Rank">{ranked}</Line>}
      {away && <Line label="Distance">{away}</Line>}
      {f.kind === "anchors" ? (
        <Line label="Anchor">{f.reference}</Line>
      ) : (
        value !== null && (
          <Line label={pinned && lobby.pin ? lobby.pin.name : "Median"}>{f.format(value)}</Line>
        )
      )}
    </>
  );
}

// A long ledger gives way, so that the total and the standing always show
const cardClass =
  "pointer-events-none flex max-h-(--radix-tooltip-content-available-height) max-w-80 flex-col min-w-56 border-gray-400/50 bg-white p-0 text-left text-sm text-gray-900 shadow-lg dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:shadow-black/50";

/**
 * A passive tooltip beside a value of a row: it opens after a dwell, lets
 * the pointer through, and leaves a press to the row. Touch has no dwell, so
 * a tap opens it instead.
 */
export function Passive({ children, content }: { children: ReactNode; content: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Safari's clicks don't tell a tap from a mouse
  const touch = useRef(false);
  const onClick = (e: MouseEvent) => {
    if (!touch.current) return;
    // Neither the tooltip's close on a click nor the row's press
    e.preventDefault();
    e.stopPropagation();
    setOpen(true);
  };
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger
        asChild
        onPointerDown={(e) => {
          touch.current = e.pointerType === "touch";
        }}
        onClick={onClick}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Content side="bottom" align="start" collisionPadding={8} className={cardClass}>
        {content}
      </Tooltip.Content>
    </Tooltip>
  );
}

/** The facets that the game adds up from modifiers */
const FACET_STATS: Partial<Record<string, CountryStat & keyof CountryHealth>> = {
  morale: "landMorale",
  discipline: "discipline",
  infantryCombatAbility: "infantryCombatAbility",
  cavalryCombatAbility: "cavalryCombatAbility",
  forceLimit: "landForceLimit",
};

/** What is behind a row's value of a facet */
export function Breakdown({ row, f, lobby }: { row: CountryHealth; f: Facet; lobby: Lobby }) {
  const stat = FACET_STATS[f.key];
  const summary = stat && row[stat];
  if (stat && summary) {
    return (
      <>
        <CountryStatBreakdown tag={row.tag} name={row.name} stat={stat} summary={summary} />
        <div className="shrink-0 px-3 pb-2">
          {f.key === "forceLimit" && (
            <Line label="Regiments, mercenaries too">{regiments(row)}</Line>
          )}
          {(f.key === "infantryCombatAbility" || f.key === "cavalryCombatAbility") && (
            <Line label="Inf. / cav. / art.">
              {[row.infantryCombatAbility, row.cavalryCombatAbility, row.artilleryCombatAbility]
                .map((x) => (x ? oneDecimalPercent(x.total, true) : DASH))
                .join(" / ")}
            </Line>
          )}
          <Standing row={row} f={f} lobby={lobby} />
        </div>
      </>
    );
  }
  return (
    <div className="px-3 py-2">
      <div className="mb-1 flex flex-col gap-1 font-semibold">
        <Flag tag={row.tag} name={row.name}>
          <span className="flex items-center gap-2">
            <Flag.Image size="micro" />
            {row.name}
          </span>
        </Flag>
        <span className="flex items-center gap-2">
          <FacetIcon facet={f} size={16} className="shrink-0" />
          {f.label}
        </span>
      </div>
      <Details row={row} f={f} lobby={lobby} />
      <Standing row={row} f={f} lobby={lobby} />
    </div>
  );
}

/** A chip's text: its short label, then its value */
function chipParts(row: CountryHealth, chip: Chip, lobby: Lobby) {
  if (chip.facet.kind === "state") return { label: chip.facet.label, value: "" };
  if (chip.facet.key === "general" && chip.cls === 0) return { label: "No general", value: "" };
  return { label: chip.facet.short, value: cellText(row, chip.facet, lobby, true) };
}

/** A notable facet of a row, tinted at its class, with its breakdown */
export function ChipView({ row, chip, lobby }: { row: CountryHealth; chip: Chip; lobby: Lobby }) {
  const { label, value } = chipParts(row, chip, lobby);
  const content = <Breakdown row={row} f={chip.facet} lobby={lobby} />;
  // A mark, not a pill: a bordered box reads as a button
  if (chip.facet.key === "atWar") {
    return (
      <Passive content={content}>
        <span className="inline-flex h-(--chip-h) shrink-0 items-center px-0.5 text-orange-400 dark:text-orange-300">
          <FireIcon className="size-4" aria-hidden />
          <span className="sr-only">{label}</span>
        </span>
      </Passive>
    );
  }
  const quiet = chip.cls === 0;
  return (
    <Passive content={content}>
      <span
        className={cx(
          "inline-flex h-(--chip-h) shrink-0 items-center gap-1 rounded-[3px] px-1.5 text-xs whitespace-nowrap tabular-nums",
          TINT[chip.cls],
          quiet && "border border-gray-300 text-gray-500 dark:border-slate-600 dark:text-slate-400",
        )}
      >
        <span className={cx("text-[11px]", Math.abs(chip.cls) === 1 && "opacity-75")}>{label}</span>
        {value}
      </span>
    </Passive>
  );
}

/** "+2": the chips a row holds back, listed in its tooltip */
export function MoreView({
  row,
  chips,
  lobby,
}: {
  row: CountryHealth;
  chips: Chip[];
  lobby: Lobby;
}) {
  if (chips.length === 0) return null;
  return (
    <Passive
      content={
        <div className="flex flex-col gap-0.5 px-3 py-2">
          <div className="mb-1 font-semibold">{row.name}</div>
          {chips.map((chip) => (
            <Line key={chip.facet.key} label={chip.facet.label}>
              <span className={cx("mr-1.5 inline-block size-2.5 rounded-sm", TINT[chip.cls])} />
              {cellText(row, chip.facet, lobby)}
            </Line>
          ))}
        </div>
      }
    >
      {/* Text, not a pill: a bordered box reads as a button */}
      <span className="inline-flex h-(--chip-h) shrink-0 items-center px-1 text-xs whitespace-nowrap text-gray-500 dark:text-slate-400">
        +{chips.length}
      </span>
    </Passive>
  );
}
