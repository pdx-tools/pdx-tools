import { useMemo } from "react";
import { ShadedGrid } from "@/components/panel/ShadedGrid";
import { useSet } from "@/components/panel/set";
import { countryHead, useOpen } from "../../panel";
import type { Head } from "@/components/panel/ShadedGrid";
import type { Tables } from "../../tables";
import { TRADE } from "./figures";
import type { IncomeSources } from "./figures";

/** What the players live on */
export function Income({
  countries,
  income: { sources, rows: incomes },
}: {
  countries: Tables["countries"];
  income: IncomeSources;
}) {
  // The players that a drag left are the same in the tab of the countries.
  useSet("country", "players");
  const open = useOpen();
  const rows = useMemo(
    () =>
      incomes.map(({ row, income, parts }) => ({
        ...countryHead({ row, ref: countries.refs[row] }, open),
        income,
        parts,
      })),
    [countries, incomes, open],
  );
  const cols = useMemo(() => sources.map((name, row): Head => ({ row, name })), [sources]);
  return (
    <ShadedGrid
      title="Countries"
      measure="% of income"
      rows={rows}
      cols={cols}
      subject="country"
      value={({ income, parts }, { row }) => parts[row] / income}
      // A loss from trade is no part of the income, and not the same as no trade.
      word={(country, source) =>
        source.name === TRADE && countries.tradeBalance[country.row] < 0 ? "loss" : undefined
      }
      form="percent"
      figures
      end={{ head: "Ducats", form: "amount", value: ({ income }) => income }}
    />
  );
}
