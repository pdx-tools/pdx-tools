import { useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { luminance } from "@/components/viz/edgeFor";
import { figure, NOT_RECORDED } from "./forms";
import { NameLink, nameLine } from "./names";
import { useKept } from "./nav";
import { ShowAll } from "./ShowAll";
import { setActions, useLitRow } from "./set";

type Pair<T> = readonly [left: T, right: T];

/** A country in one of two sides */
export interface Member {
  row: number;
  name: string;
  /** Its flag or swatch, 12 px high at most */
  emblem: ReactNode;
}

export interface Part {
  member: Member;
  amount: number;
  /** How much of the amount it still has. The rest is striped. */
  kept?: number;
}

/** Below this amount for both sides together, a row has figures and no bar, which would make 0 against 20 look like a rout. */
const LEAST = 100;
/** A part under this share of its half of the panel is not cut out: the cuts would read as a barcode. */
const CUT = 0.08;

/** How many rows show until the reader asks for all */
const FIRST = 6;

const EDGE = "color-mix(in srgb, var(--ink) 38%, transparent)";

/** What the parts of a bar have on them. Where one is lit, only that one has it. */
type Marks = "none" | "flags" | "names";

/** One side of a bar, from the middle outward. `share` is its part of the half that it has. */
function Side({
  parts,
  color,
  share,
  isLeft,
  marks,
  lit,
  isCut,
}: {
  parts: readonly Part[];
  color: string;
  share: number;
  isLeft: boolean;
  marks: Marks;
  lit: number | null;
  isCut: boolean;
}) {
  // Members can add up to more than their side: two can each count one place.
  const sum = parts.reduce((all, { amount }) => all + amount, 0);
  const sorted = parts.filter(({ amount }) => amount > 0).toSorted((a, b) => b.amount - a.amount);
  const cuts = [false, true].flatMap((isLost) => {
    let rest = 0;
    const out: { member: Member | null; amount: number; isLost: boolean }[] = [];
    for (const { member, amount: all, kept = all } of sorted) {
      const amount = isLost ? all - kept : kept;
      if (amount <= 0) continue;
      if (member.row === lit || (amount / sum) * share >= CUT) out.push({ member, amount, isLost });
      else rest += amount;
    }
    return rest > 0 ? [...out, { member: null, amount: rest, isLost }] : out;
  });
  /** By row, which part of a member has its flag: true for the striped part, where that is the larger one */
  const named = new Map(
    parts.map(({ member, amount, kept = amount }) => [member.row, kept < amount - kept]),
  );
  return (
    <span
      className={cx("flex h-full", isLeft && "ml-auto flex-row-reverse")}
      // The least of two unlike sides is still a side.
      style={{
        width: `${share * 100}%`,
        minWidth: sum > 0 ? 2 : 0,
        color: luminance(color) > 0.19 ? "#14171b" : "#fcfcf9",
      }}
    >
      {cuts.map(({ member, amount, isLost }, i) => (
        <span
          key={i}
          data-part={member?.row}
          className={cx(
            "flex h-full min-w-0 flex-wrap items-center gap-x-1 overflow-hidden border-paper-2 *:h-full",
            // Names and flags that have no room wrap out of sight.
            isLeft && "flex-row-reverse",
            isCut && (isLeft ? "border-l" : "border-r"),
            lit !== null && lit !== member?.row && "opacity-30",
          )}
          style={{
            width: `${(amount / sum) * 100}%`,
            boxShadow: `inset 0 1px ${EDGE}, inset 0 -1px ${EDGE}`,
            background: isLost
              ? `repeating-linear-gradient(135deg, ${color} 0 3px, var(--paper-2) 3px 5px)`
              : color,
          }}
        >
          {marks !== "none" &&
            member &&
            named.get(member.row) === isLost &&
            (lit === null || lit === member.row) && (
              <>
                <span className="w-px" />
                <span className="flex items-center">{member.emblem}</span>
                {/* Letters do not read on stripes, and a ground for them would look like what is kept. */}
                {marks === "names" && !isLost && (
                  <span className="flex items-center text-[12px] whitespace-nowrap">
                    {member.name}
                  </span>
                )}
              </>
            )}
        </span>
      ))}
    </span>
  );
}

/** Two sides from a middle line. `most` is the amount that reaches an edge. */
function Bar({
  sides,
  totals,
  most,
  height,
  marks,
  lit = null,
  isCut = true,
}: {
  sides: Pair<{ color: string; parts: readonly Part[] }>;
  totals: Pair<number | null>;
  most: number;
  height: string;
  marks: Marks;
  lit?: number | null;
  /** The parts stand apart. */
  isCut?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cx("relative mt-1 grid grid-cols-2 grid-rows-[minmax(0,1fr)]", height)}
    >
      {sides.map(({ color, parts }, i) => (
        <span key={i} className="min-w-0">
          <Side
            parts={parts}
            color={color}
            share={(totals[i] ?? 0) / most}
            isLeft={i === 0}
            marks={marks}
            lit={lit}
            isCut={isCut}
          />
        </span>
      ))}
      <span className="absolute -inset-y-[3px] left-1/2 w-px bg-ink" />
    </span>
  );
}

const hasBar = ([a, b]: Pair<number | null>) => (a ?? 0) + (b ?? 0) >= LEAST;

/**
 * One amount of several pairs of sides, such as the men lost in each war: all bars on one
 * scale, each cut by country. A press on a row opens it.
 */
export function TwoSidedBars({
  title,
  measure,
  rows,
  lit,
}: {
  title: string;
  measure: string;
  rows: readonly {
    key: string;
    sides: Pair<{ name: string; color: string; total: number; parts: readonly Part[] }>;
    onOpen: () => void;
  }[];
  /** The country that the page is of. Its part stands out, and its figure is before the total. */
  lit?: number;
}) {
  const [open, setOpen] = useKept(`${title}: open`, false);
  // A press on a button for one more row would only take its place.
  const folds = rows.length > FIRST + 1;
  const most = Math.max(...rows.flatMap(({ sides }) => sides.map(({ total }) => total)));
  return (
    <section className="min-w-0 text-[13px] leading-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <span className="text-[12px] text-ink-2">{measure}</span>
      </div>
      <ul>
        {(folds && !open ? rows.slice(0, FIRST) : rows).map(({ key, sides, onOpen }) => {
          const [a, b] = sides;
          const totals = [a.total, b.total] as const;
          const [left, right] = sides.map(({ total, parts }) => {
            const part = parts.find(({ member }) => member.row === lit);
            return part
              ? { part: figure(part.amount, "count"), total: figure(total, "count") }
              : { total: figure(total, "count") };
          });
          const said = ({ part, total }: typeof left) => (part ? `${part} of ${total}` : total);
          return (
            <li key={key}>
              <button
                type="button"
                data-keys
                aria-label={`${a.name} \u2013 ${b.name}: ${said(left)} and ${said(right)}, ${measure.toLowerCase()}`}
                className={cx(
                  "-mx-2 block w-[calc(100%+16px)] px-2 pt-1.5 pb-2 hover:bg-hover active:bg-press",
                  focusRing,
                )}
                onClick={onOpen}
              >
                <Figures left={<PartOf {...left} />} right={<PartOf {...right} />}>
                  {a.name} – {b.name}
                </Figures>
                {hasBar(totals) && (
                  <Bar
                    sides={sides}
                    totals={totals}
                    most={most}
                    height="h-5"
                    lit={lit ?? null}
                    marks="flags"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {folds && (
        <ShowAll open={open} onClick={() => setOpen(!open)}>
          {open ? `Show ${FIRST}` : `Show all ${rows.length}`}
        </ShowAll>
      )}
    </section>
  );
}

/** "5.6M of 6.2M". On a phone the whole stands under the part, or two long names push it out. */
function PartOf({ part, total }: { part?: string; total: string }) {
  return (
    <>
      <b className="font-semibold">{part ?? total}</b>
      {part && (
        <span className="text-[12px] text-ink-2 @max-[420px]/panel:block @max-[420px]/panel:leading-[14px]">
          {" "}
          of {total}
        </span>
      )}
    </>
  );
}

function Figures({
  left,
  right,
  children,
}: {
  left: ReactNode;
  right: ReactNode;
  children: ReactNode;
}) {
  const number = "font-game-num whitespace-nowrap tabular-nums";
  return (
    <span className="grid grid-cols-[1fr_auto_1fr] items-baseline gap-2">
      <span className={cx(number, "text-left")}>{left}</span>
      <span className="min-w-0 truncate text-center">{children}</span>
      <span className={cx(number, "text-right")}>{right}</span>
    </span>
  );
}

/** One amount of two sides; its scale is its own, so the longer side reaches the edge. */
export interface VersusRow {
  label: string;
  /** Of each side; null when it is not recorded */
  totals: Pair<number | null>;
  parts: Pair<readonly Part[]>;
  /** What each side still has of its total, as its members have of theirs */
  kept?: Pair<number>;
}

/**
 * Two sides in several amounts. A country that is pointed at, or that an arrow goes to, has
 * its part in every row before the total of its side, and is lit on the map and in the tables.
 */
export function VersusBars({
  sides,
  groups,
  onOpen,
}: {
  /** The members from the middle outward */
  sides: Pair<{ name: string; color: string; members: readonly Member[]; onOpen?: () => void }>;
  /** The title of the first group stands between the names of the sides. */
  groups: readonly { title: string; rows: readonly VersusRow[] }[];
  onOpen: (row: number) => void;
}) {
  const litRow = useLitRow("country");
  const [byTouch, setByTouch] = useState(false);
  // A page has two of these charts and they light the same country: only the one in use speaks.
  const [hasFocus, setHasFocus] = useState(false);
  const litSide = sides.findIndex(({ members }) => members.some(({ row }) => row === litRow));
  const lit = sides[litSide]?.members.find(({ row }) => row === litRow);
  const order = [...sides[0].members.toReversed(), ...sides[1].members];
  const light = (row: number | null) =>
    setActions.light(row === null ? null : { kind: "country", row });

  const partAt = (event: { target: EventTarget }) => {
    const part = (event.target as Element).closest<HTMLElement>("[data-part]")?.dataset.part;
    return part === undefined ? null : Number(part);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    setByTouch(false);
    light(partAt(event));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // The names of the sides are buttons with keys of their own.
    // In a war without losses there is no country to go to.
    if (event.target !== event.currentTarget || order.length === 0) return;
    const here = lit ? order.indexOf(lit) : -1;
    const next = {
      ArrowLeft: lit ? here - 1 : sides[0].members.length - 1,
      ArrowRight: lit ? here + 1 : sides[0].members.length,
      Home: 0,
      End: order.length - 1,
    }[event.key];
    if (next !== undefined) {
      setByTouch(false);
      light(order[Math.min(order.length - 1, Math.max(0, next))].row);
    } else if (event.key === "Enter" && lit) onOpen(lit.row);
    else if (event.key === "Escape" && lit) light(null);
    else return;
    event.preventDefault();
  };

  const figures = ({ totals, parts, kept }: VersusRow, side: 0 | 1) => {
    const total = totals[side];
    if (total === null) return NOT_RECORDED;
    const isRead = side === litSide;
    const part = parts[side].find(({ member }) => member.row === litRow);
    const has = isRead ? (part?.kept ?? 0) : kept?.[side];
    return (
      <>
        <b className="font-semibold">{figure(isRead ? (part?.amount ?? 0) : total, "count")}</b>
        <span className="text-[12px] text-ink-2">
          {isRead && ` of ${figure(total, "count")}`}
          {kept && total > 0 && ` \u00b7 ${figure(has ?? 0, "count")} held`}
        </span>
      </>
    );
  };
  const heading = (side: 0 | 1) => {
    const { name, color, onOpen: openSide } = sides[side];
    const shown = lit && side === litSide ? lit : null;
    return (
      <span
        className={cx(
          "flex min-w-0 items-center gap-1.5 text-sm font-semibold",
          side === 1 && "flex-row-reverse",
        )}
      >
        {shown ? (
          shown.emblem
        ) : (
          <span aria-hidden className="size-3 shrink-0" style={{ background: color }} />
        )}
        {shown || !openSide ? (
          <span className="truncate">{shown?.name ?? name}</span>
        ) : (
          <NameLink onOpen={openSide}>{name}</NameLink>
        )}
      </span>
    );
  };

  return (
    <section
      // The arrows are the chart's own, so a screen reader hands them over.
      role="application"
      data-keys
      aria-roledescription="chart"
      aria-label={`${sides[0].name} \u2013 ${sides[1].name}. Left and right go from one country to the next, Enter opens.`}
      tabIndex={0}
      className={cx("-mx-2 min-w-0 px-2 text-[13px] leading-5", focusRing)}
      onPointerMove={onPointerMove}
      onPointerLeave={(event) => event.pointerType !== "touch" && light(null)}
      onClick={(event) => {
        const row = partAt(event);
        const isTouch = (event.nativeEvent as unknown as PointerEvent).pointerType === "touch";
        setByTouch(isTouch);
        if (isTouch && !(event.target as Element).closest("button")) light(row);
        else if (row !== null) onOpen(row);
      }}
      onKeyDown={onKeyDown}
      onFocus={() => setHasFocus(true)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setHasFocus(false);
        light(null);
      }}
    >
      {groups.map(({ title, rows }, i) => (
        <div key={title}>
          {i === 0 ? (
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b border-rule pb-1.5">
              {heading(0)}
              {title ? <h2 className="font-semibold">{title}</h2> : <span />}
              {heading(1)}
            </div>
          ) : (
            <h2 className="mt-3 border-t border-rule pt-2 text-center font-semibold">{title}</h2>
          )}
          {rows.map((row, at) => {
            const isFirst = i === 0 && at === 0;
            const [a, b] = [figures(row, 0), figures(row, 1)];
            return (
              <div key={row.label} className={isFirst ? "py-1.5" : "py-1"}>
                <Figures left={a} right={b}>
                  {row.label}
                </Figures>
                {hasBar(row.totals) && (
                  <Bar
                    sides={[
                      { color: sides[0].color, parts: row.parts[0] },
                      { color: sides[1].color, parts: row.parts[1] },
                    ]}
                    totals={row.totals}
                    most={Math.max(row.totals[0] ?? 0, row.totals[1] ?? 0)}
                    height={isFirst ? "h-5" : "h-2.5"}
                    marks={isFirst ? "names" : "none"}
                    lit={lit?.row}
                    // A thin bar shows its countries only while one of them is read.
                    isCut={isFirst || !!lit}
                  />
                )}
              </div>
            );
          })}
        </div>
      ))}
      <span role="status" className="sr-only">
        {hasFocus && lit && (
          <>
            {lit.name}
            {groups
              .flatMap(({ rows }) => rows)
              .map((row) => (
                <span key={row.label}>
                  . {row.label}: {figures(row, litSide === 0 ? 0 : 1)}
                </span>
              ))}
          </>
        )}
      </span>
      {byTouch && lit && (
        <button
          type="button"
          className={cx("flex h-11 items-center gap-1.5 font-semibold", focusRing)}
          onClick={() => onOpen(lit.row)}
        >
          {lit.emblem}
          <span className={nameLine}>{lit.name}</span>
        </button>
      )}
    </section>
  );
}
