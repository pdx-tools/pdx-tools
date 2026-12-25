import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { figure, layered, MarkPlot, scaleOf, step, tick } from "../../panel";
import type { Key, PlotMark } from "../../panel";
import { leaders } from "./figures";
import type { Trader } from "./figures";
import { priceTone } from "./priceMap";

/** Under this many markets there is no pattern, and the tables say it all. */
const FEWEST = 8;
/** The part of all units under which a market does not stretch the scale of prices */
const TRACE = 0.003;
/** The names on each side */
const NAMES = 5;
/** A drag has to go this far into a block to take it, in parts of the plot. */
const TOUCH = 0.007;

const IMPORT = "Must import";
const EXPORT = "Can export";
type Side = typeof IMPORT | typeof EXPORT;

/** A market on one side of the zero, between two numbers of units from it */
interface Block {
  trader: Trader;
  side: Side;
  from: number;
  to: number;
}

/**
 * The markets that must import a good at the left of the zero and those that can export it at
 * the right, each side from the dearest to the cheapest and each block as wide as its units.
 * A market with a need and units to spare stands on both sides.
 */
function blocksOf(traders: readonly Trader[]): Block[] {
  const dearFirst = traders.toSorted((a, b) => b.price - a.price);
  let at = -traders.reduce((sum, { need }) => sum + need, 0);
  const sideOf = (side: Side, units: (trader: Trader) => number) =>
    dearFirst
      .filter((trader) => units(trader) > 0)
      .map((trader): Block => {
        const from = at;
        at += units(trader);
        return { trader, side, from, to: at };
      });
  return [...sideOf(IMPORT, ({ need }) => need), ...sideOf(EXPORT, ({ spare }) => spare)];
}

/** Where a good is dear and where it is cheap, and how much each market there needs or can spare */
export function PriceProfile({
  traders,
  chosen,
  name,
  average,
  own,
  isShort,
  open,
}: {
  /** In the whole world */
  traders: readonly Trader[];
  /** Those in the scope. The others stand back, as places where it can come from or go to. */
  chosen: readonly Trader[];
  name: (row: number) => string;
  /** What the world's buyers paid */
  average: number;
  own: number | null;
  /** Whether enough is short to show it */
  isShort: boolean;
  open: (row: number) => void;
}) {
  const plot = useMemo(() => {
    if (traders.length < FEWEST) return null;
    const blocks = blocksOf(traders);
    const start = blocks[0].from;
    const span = blocks[blocks.length - 1].to - start;
    const at = (units: number) => (units - start) / span;
    const large = blocks.filter(({ from, to }) => to - from > span * TRACE);
    const prices = scaleOf([average, ...large.map(({ trader }) => trader.price)], {
      form: "price",
    });
    const inside = new Set(chosen.map(({ row }) => row));
    const drawn = blocks.map(({ trader, side, from, to }) => {
      const { row, price, need, spare, short } = trader;
      const block = { from: at(from), to: at(to), color: priceTone(price / average) };
      const figures = [
        spare > 0
          ? `can export ${figure(spare, "amount")}`
          : `must import ${figure(need, "amount")}`,
        short > 0 && `${figure(short, "amount")} short`,
        `${figure(price, "price")} ducats`,
      ];
      const mark: PlotMark = {
        row,
        name: name(row),
        x: (block.from + block.to) / 2,
        y: Math.min(1, prices.at(price)),
        block,
        look: inside.has(row) ? "plain" : "pale",
        own: row === own,
        figures: figures.filter(Boolean).join(" \u00b7 "),
      };
      return { mark, block, side, price, short: at(from + short) };
    });
    const whole = `of ${formatInt(chosen.length)} markets`;
    const endOf = (side: Side): Key => ({
      label: `${side}, units`,
      rows: new Set(
        drawn.flatMap((d) => (d.side === side && d.mark.look === "plain" ? d.mark.row : [])),
      ),
      text: `${whole} \u00b7 ${side}`,
    });
    const largest = (side: Side, units: (trader: Trader) => number) =>
      leaders(chosen, NAMES, units).map((row) =>
        drawn.find((d) => d.side === side && d.mark.row === row),
      );
    const spared = largest(EXPORT, ({ spare }) => spare);
    // Both sides in turn, so that the narrow one has a name too
    const wishes = largest(IMPORT, ({ need }) => need)
      .flatMap((needed, i) => [needed, spared[i]])
      .flatMap((d) => d?.mark ?? []);
    const every = step(span, 6);
    const xTicks = [];
    for (let i = Math.ceil(start / every); i * every <= start + span; i++)
      xTicks.push({ at: at(i * every), text: tick(Math.abs(i * every), "amount") });
    return {
      drawn,
      whole,
      zero: at(0),
      base: prices.at(average),
      marks: layered(
        drawn.map(({ mark }) => mark),
        wishes,
      ),
      wishes,
      ends: [endOf(IMPORT), endOf(EXPORT)] as const,
      xTicks,
      yTicks: prices.ticks.map((value) => ({ at: prices.at(value), text: tick(value, "price") })),
      rules: [0, prices.at(average)],
    };
  }, [traders, chosen, name, average, own]);
  if (!plot) return null;
  const { drawn, whole, zero, base } = plot;

  const ownNote =
    own !== null &&
    !chosen.some(({ row }) => row === own) &&
    `${name(own)} needs none and has none to spare`;
  const part =
    chosen.length < traders.length &&
    `${formatInt(chosen.length)} of ${formatInt(traders.length)} markets`;
  const line = [ownNote, part].filter(Boolean).join(" \u00b7 ");

  return (
    <MarkPlot
      subject="market"
      title="Need and units to spare by price"
      yTitle="Price, ducats"
      ends={plot.ends}
      marks={plot.marks}
      wishes={plot.wishes}
      rules={plot.rules}
      xTicks={plot.xTicks}
      yTicks={plot.yTicks}
      reference={{ at: base, label: "Average paid", text: figure(average, "price") }}
      count={{
        line,
        full: [ownNote, `${formatInt(chosen.length)} markets`].filter(Boolean).join(", "),
      }}
      pick={({ x: [from, to] }) => {
        const taken = drawn.filter(
          ({ mark, block }) =>
            mark.look === "plain" && block.from < to - TOUCH && block.to > from + TOUCH,
        );
        const rows = new Set(taken.map(({ mark }) => mark.row));
        if (taken.length === 0) return { rows, text: whole };
        const [first, last] = [taken[0], taken[taken.length - 1]];
        return {
          rows,
          text:
            first.side === last.side
              ? `${whole} \u00b7 ${first.side} \u00b7 Price ${figure(last.price, "price")}\u00a0to\u00a0${figure(first.price, "price")}`
              : whole,
          area: { x: [first.block.from, last.block.to], y: [0, 1] },
        };
      }}
      open={open}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 border-l border-edge"
        style={{ left: `${zero * 100}%` }}
      />
      {isShort && (
        <>
          <span aria-hidden className="pointer-events-none absolute bottom-[7px] left-1">
            Short
          </span>
          <svg
            aria-hidden
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            className="pointer-events-none absolute bottom-0 left-0 h-[7px] w-full"
          >
            <path className="fill-hair" d={`M0 0H${zero}V1H0Z`} />
            <path
              className="fill-ink"
              d={drawn
                .filter(({ side }) => side === IMPORT)
                .map(({ block, short }) => `M${block.from} 0H${short}V1H${block.from}Z`)
                .join("")}
            />
          </svg>
        </>
      )}
    </MarkPlot>
  );
}
