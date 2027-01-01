import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { yearOf } from "@/lib/gameDate";
import type { Vic3War } from "@/wasm/wasm_vic3";
import { useSave } from "../store/vic3Store";
import { CountryLink } from "./names";

type WarRow = Vic3War & { row: number };

/** The running wars of the world, or of one country. The save forgets who fought in an ended one. */
export function Wars({ country }: { country?: number }) {
  const { wars, countries } = useSave();
  const isWorld = country === undefined;
  const own = ({ sides }: Vic3War) => sides.find((side) => side.country === country)?.casualties;
  const rows = wars
    .map((war, row) => ({ ...war, row }))
    .filter((war) => isWorld || own(war) !== undefined);
  if (!isWorld && rows.length === 0) return null;

  const columns: Column<WarRow>[] = [
    {
      key: "name",
      head: "Wars",
      form: "text",
      w: 1,
      value: ({ initiator, target }) =>
        `${countries.name[initiator]} against ${countries.name[target]}`,
      cell: ({ initiator, target, demand }) => (
        <span className="min-w-0 py-[5px] font-normal">
          <span className="flex flex-wrap items-center gap-x-1.5 leading-[18px]">
            <CountryLink row={initiator} />
            against
            <CountryLink row={target} />
          </span>
          <span className="block truncate text-[12px] leading-4 text-ink-2">{demand}</span>
        </span>
      ),
    },
    ...(isWorld
      ? []
      : [
          {
            key: "own",
            head: "Own casualties",
            form: "count",
            w: 1,
            bar: false,
            value: (war: WarRow) => own(war) ?? null,
          } as const,
        ]),
    {
      key: "all",
      head: isWorld ? "Casualties" : "All casualties",
      form: "count",
      w: 1,
      bar: false,
      value: ({ casualties }) => casualties,
    },
    { key: "since", head: "Since", form: "year", w: 2, value: ({ startDay }) => yearOf(startDay) },
  ];
  return <DataTable rows={rows} columns={columns} first={99} />;
}
