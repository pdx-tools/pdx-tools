import { useMemo } from "react";
import { DataTable } from "../../panel";
import type { Column } from "../../panel";
import { causeRows, CAUSES, helpOf } from "./causes";
import type { CauseRow } from "./causes";

/** Why there are more or fewer people than a month ago */
export function ChangeLastMonth({
  groups,
  people,
  of,
}: {
  /** From `changeBy` */
  groups: ReadonlyMap<number, number[]>;
  /** Those who live there now, for a rate beside the figures */
  people?: number;
  /** Whose change it is, after the title, while a drag narrows the panel */
  of?: string;
}) {
  const rows = useMemo(() => causeRows(groups), [groups]);
  const columns = useMemo(
    (): Column<CauseRow>[] => [
      {
        key: "name",
        head: "Change last month",
        of,
        help: helpOf(rows.map(({ row }) => row)),
        form: "text",
        w: 1,
        value: ({ row }) => CAUSES[row],
      },
      {
        key: "people",
        head: "People",
        form: "people",
        w: 1,
        value: (row) => row.people,
        sum: "add",
        signed: true,
      },
      ...(people
        ? [
            {
              key: "rate",
              head: "Per 1,000",
              form: "amount",
              w: 1,
              value: (row) => (row.people / people) * 1000,
              sum: "add",
              signed: true,
            } satisfies Column<CauseRow>,
          ]
        : []),
    ],
    [rows, people, of],
  );
  return (
    <DataTable rows={rows} columns={columns} noun="causes" total empty="No change last month." />
  );
}
