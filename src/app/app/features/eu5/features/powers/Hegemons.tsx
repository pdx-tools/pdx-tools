import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { yearOf } from "@/lib/gameDate";
import type { Hegemon, HegemonKind } from "@/wasm/wasm_eu5";
import { DataTable } from "@/components/panel/DataTable";
import { CountryCell, ownerName } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Tables } from "../../tables";

const KINDS: Record<HegemonKind, string> = {
  economic: "Economic",
  naval: "Naval",
  military: "Military",
  diplomatic: "Diplomatic",
  cultural: "Cultural",
};

type HegemonRow = Hegemon & { row: number };

/** Who leads in what. Nobody does before about 1437. */
export function Hegemons({
  hegemons,
  countries,
  own,
}: {
  hegemons: readonly Hegemon[];
  countries: Tables["countries"];
  own: number | null;
}) {
  const columns = useMemo(
    (): Column<HegemonRow>[] => [
      {
        key: "kind",
        head: "Hegemons",
        form: "text",
        w: 1,
        value: ({ kind }) => KINDS[kind],
        cell: ({ kind }) => <span>{KINDS[kind]}</span>,
      },
      {
        key: "country",
        head: "Country",
        form: "text",
        w: 1,
        value: ({ country }) => ownerName(countries, country),
        cell: ({ country }) => (
          // One country can be several, so the table's own row cannot mark it.
          <span className={cx("contents", country === own && "font-semibold")}>
            <CountryCell countries={countries} row={country} size="xs" />
          </span>
        ),
      },
      ...(hegemons.some(({ since }) => since !== undefined)
        ? [
            {
              key: "since",
              head: "Since",
              form: "year",
              w: 1,
              value: ({ since }) => (since === undefined ? null : yearOf(since)),
            } satisfies Column<HegemonRow>,
          ]
        : []),
    ],
    [hegemons, countries, own],
  );
  const rows = useMemo(() => hegemons.map((hegemon, row) => ({ ...hegemon, row })), [hegemons]);
  if (hegemons.length === 0) return null;
  return <DataTable rows={rows} columns={columns} />;
}
