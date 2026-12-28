import { useEffect, useMemo } from "react";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { DataTable } from "@/components/panel/DataTable";
import { NameLink } from "@/components/panel/names";
import { useCamera } from "../camera";
import { MEASURES } from "../measures";
import { useSave, useVic3 } from "../store/vic3Store";
import { recorded } from "./WorldPanel";

export function States({ country }: { country: number }) {
  const { states } = useSave();
  const { open } = useCamera();
  const phone = usePlateLayout() === "phone";
  const picked = useVic3(({ view }) => view.pick?.state ?? null);
  const rows = useMemo(
    () =>
      Array.from(states.owner.keys())
        .filter((row) => states.owner[row] === country)
        .map((row) => ({
          row,
          people: states.people[row],
          standardOfLiving: recorded(states.standardOfLiving[row]),
          radicals: recorded(states.radicals[row]),
        })),
    [states, country],
  );

  useEffect(() => {
    if (picked !== null)
      document
        .querySelector(`article [data-row="${picked}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  return (
    <DataTable
      rows={rows}
      sort={{ key: "people" }}
      subject="state"
      own={picked}
      columns={[
        {
          key: "name",
          head: "States",
          form: "text",
          w: 1,
          value: ({ row }) => states.name[row],
          cell: ({ row }) => (
            <NameLink land={{ kind: "state", row }} onOpen={() => open({ kind: "state", row })}>
              {states.name[row]}
            </NameLink>
          ),
        },
        {
          key: "people",
          head: "People",
          form: "people",
          w: 1,
          bar: false,
          value: ({ people }) => people,
        },
        {
          key: "standardOfLiving",
          head: phone ? "SoL" : MEASURES.standardOfLiving.label,
          form: "amount",
          w: 1,
          value: ({ standardOfLiving }) => standardOfLiving,
        },
        {
          key: "radicals",
          head: "Radicals",
          form: "percent",
          w: 1,
          value: ({ radicals }) => radicals,
        },
      ]}
    />
  );
}
