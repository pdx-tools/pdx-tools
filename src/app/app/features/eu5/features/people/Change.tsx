import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { causeRows, CAUSES } from "./causes";
import type { CauseRow } from "./causes";

/** Why there are more or fewer people than a month ago */
export function ChangeLastMonth({
  groups,
  of,
}: {
  /** From `changeBy` */
  groups: ReadonlyMap<number, number[]>;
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
    ],
    [of],
  );
  return (
    <DataTable rows={rows} columns={columns} noun="causes" total empty="No change last month." />
  );
}
