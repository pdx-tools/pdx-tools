import { useMemo } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { addMonths, dayNumber } from "@/lib/gameDate";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { LineChart, wide } from "@/components/panel/LineChart";
import { useOpen } from "../../panel";
import { useEu5SaveDate } from "../../store";
import type { Tables } from "../../tables";
import { useEu5Trigger } from "../../useEu5Trigger";
import { leaders, sinceTraded } from "./figures";
import type { Market } from "./figures";

/** A save also keeps the months in which the game sets up its markets, whose prices nobody paid. */
const CAMPAIGN_START = dayNumber({ year: 1337, month: 4, day: 1 });
/** The part of all that was bought which a named good has at least. The prices of others jump with a few ducats. */
const TRADED = 0.001;
/** A good moved if its mean of twelve months did by this factor. */
const MOVED = 1.05;

/** The prices of a good over its base price, one a month. It can start later than the chart, and ends with it. */
interface Course {
  row: number;
  name: string;
  colorHex: string;
  emblem: ReactNode;
  values: number[];
  now: number;
  /** Ducats of last month */
  bought: number;
}

/** From the lowest mean of a year to the highest. A price that only shakes has a small one. */
function drift(values: readonly number[]): number {
  const over = Math.min(12, Math.ceil(values.length / 2));
  const means = values
    .slice(over - 1)
    .map((_, i) => values.slice(i, i + over).reduce((sum, value) => sum + value, 0) / over);
  return Math.max(...means) / Math.min(...means);
}

/** The goods that moved most, the two dearest and the cheapest: eight at most */
function standouts(courses: readonly Course[]): number[] {
  const all = courses.reduce((sum, { bought }) => sum + bought, 0);
  const traded = courses.filter(({ bought }) => bought >= all * TRADED);
  const moved = ({ values }: Course) => {
    const by = drift(values);
    return by < MOVED ? null : by;
  };
  return [
    ...new Set([
      ...leaders(traded, 5, moved),
      ...leaders(traded, 2, ({ now }) => now),
      ...leaders(traded, 1, ({ now }) => -now),
    ]),
  ];
}

/**
 * What buyers in these markets paid for each good against its base price, over the months that
 * the save keeps. The goods that stand out are lines, and each other one is a tick at its
 * price of today.
 */
export function PriceChart({
  trade,
  markets,
  market,
}: {
  trade: Tables["trade"];
  markets: readonly Market[];
  /** Where a good opens, if not in the world */
  market?: number;
}) {
  const open = useOpen();
  const saveDate = useEu5SaveDate();
  const { data, error } = useEu5Trigger(
    ({ queries }) => queries.getPriceHistories(markets.map(({ row }) => row)),
    [markets],
  );
  if (error) throw error;
  const chart = useMemo(() => {
    if (!data) return undefined;
    const months = Math.max(0, ...data.map(({ price }) => price.length));
    const at = Array.from({ length: months }, (_, i) => addMonths(saveDate, i - months + 1)).filter(
      (date) => dayNumber(date) >= CAMPAIGN_START,
    );
    const courses = data.flatMap(({ good, units, price }): Course | [] => {
      const base = trade.basePrice[good];
      const values = sinceTraded(price.slice(-at.length), base).map((ducats) => ducats / base);
      if (values.length < 2) return [];
      const now = values[values.length - 1];
      const bought = units * price[price.length - 1];
      const { key, name, colorHex } = trade.goods[good];
      const emblem = <Eu5Icon family="goods" id={key} alt="" size="sm" className="shrink-0" />;
      return { row: good, name, colorHex, emblem, values, now, bought };
    });
    return { at, courses, named: standouts(courses) };
  }, [data, trade, saveDate]);

  // The chart keeps its room while its prices are read.
  if (!chart) return <div aria-busy data-chart="leads" className={cx(wide, "h-[310px]")} />;
  if (chart.at.length < 2 || chart.courses.length === 0) return null;
  return (
    <LineChart
      at={chart.at}
      reads="month"
      lines={chart.courses}
      colored={chart.named}
      kind="good"
      measure="% of base price"
      others="Other goods"
      around={1}
      onOpen={(good) => open.good(good, market)}
    />
  );
}
