import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Waiting } from "@/components/panel/Panel";
import { useSet } from "@/components/panel/set";
import { CountryCell, ownerName } from "../../panel";
import { useTables } from "../../tables";
import type { Tables } from "../../tables";
import { buildingKinds } from "../country/figures";
import { buildingColumns } from "../country/parts";
import type { LocationTab } from "./LocationPanel";

export function BuildingsTab(tab: LocationTab) {
  useSet(null, tab.place.row);
  const buildings = useTables("buildings")?.buildings;
  return buildings ? (
    <Buildings {...tab} buildings={buildings} />
  ) : (
    <Waiting title="Buildings" rows={8} />
  );
}

interface ForeignOwner {
  /** Country row, `NONE` for one that is not in the save */
  row: number;
  levels: number;
  /** What it owns, the largest first: "Bank, 1 more" */
  what: string;
}

function Buildings({
  world: { countries },
  place,
  owner,
  buildings,
}: LocationTab & Pick<Tables, "buildings">) {
  const { own, foreign } = useMemo(() => {
    const rows: number[] = [];
    buildings.location.forEach((location, i) => {
      if (location === place.row) rows.push(i);
    });
    const isOwn = (row: number) => buildings.owner[row] === owner;
    const others = Map.groupBy(
      rows.filter((row) => !isOwn(row)),
      (row) => buildings.owner[row],
    );
    return {
      own: buildingKinds(buildings, rows.filter(isOwn)),
      foreign: [...others].flatMap(([row, of]): ForeignOwner | [] => {
        const kinds = buildingKinds(buildings, of);
        if (kinds.length === 0) return [];
        return {
          row,
          levels: kinds.reduce((sum, { levels }) => sum + levels, 0),
          what: `${buildings.kinds[kinds[0].row]}${kinds.length > 1 ? `, ${kinds.length - 1} more` : ""}`,
        };
      }),
    };
  }, [buildings, place.row, owner]);
  return (
    <Columns>
      <DataTable
        rows={own}
        columns={buildingColumns(buildings.kinds)}
        sort={{ key: "levels" }}
        total
        other
        empty="No buildings."
      />
      {foreign.length > 0 && (
        <DataTable
          rows={foreign}
          columns={[
            {
              key: "name",
              head: "Foreign owners",
              form: "text",
              w: 1,
              value: ({ row }) => ownerName(countries, row),
              cell: ({ row }) => <CountryCell countries={countries} row={row} />,
            },
            { key: "what", head: "Buildings", form: "text", w: 2, value: ({ what }) => what },
            {
              key: "levels",
              head: "Levels",
              form: "count",
              w: 1,
              value: ({ levels }) => levels,
              sum: "add",
            },
          ]}
          sort={{ key: "levels" }}
          first={5}
          total
          other
        />
      )}
    </Columns>
  );
}
