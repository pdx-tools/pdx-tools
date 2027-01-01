import { DataTable } from "@/components/panel/DataTable";
import { figure } from "@/components/panel/forms";
import { Columns, Waiting } from "@/components/panel/Panel";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { useSaveRead } from "@/hooks/useSaveRead";
import { useSave, useVic3 } from "../store/vic3Store";
import type { Vic3Economy, Vic3Good, Vic3Sector } from "@/wasm/wasm_vic3";
import { colorOf } from "./names";

const SECTORS: Record<Vic3Sector, string> = {
  subsistence: "Subsistence",
  farms: "Agriculture",
  extraction: "Resources",
  manufacturing: "Manufacturing",
  services: "Services",
  government: "Government, construction",
  military: "Military",
  owners: "Estates and finance",
};

/** Where the people work, against the world, and the goods that they make and use */
export function Economy({ row }: { row: number }) {
  const queries = useVic3(({ loaded }) => loaded.queries);
  const { data, error } = useSaveRead(
    queries,
    async (queries) => ({ row, economy: await queries.getEconomy(row) }),
    [row],
  );
  if (error) throw error;
  if (data?.row !== row) return <Waiting title="Workers" rows={8} />;
  return (
    <Columns>
      {data.economy.sectors.length > 0 && <Workers economy={data.economy} row={row} />}
      <Goods goods={data.economy.goods} />
    </Columns>
  );
}

const head = "h-8 border-b border-rule text-[12px] font-normal whitespace-nowrap text-ink-2";
const cell = "h-7 border-b border-hair whitespace-nowrap";
const num = "w-16 pl-2.5 text-right font-game-num tabular-nums";

/** The bars go from 0 to 100% for every country, and the sectors keep one order, so that two can be compared. */
function Workers({
  row,
  economy: { workers, worldWorkers, sectors },
}: {
  row: number;
  economy: Vic3Economy;
}) {
  const color = colorOf(useSave(), row);
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr>
          <th scope="col" colSpan={2} className={`${head} text-left`}>
            <span className="text-[14px] font-semibold text-ink">Workers</span>,{" "}
            {figure(workers, "count")}, {figure(workers / worldWorkers, "percent")} of world
          </th>
          <th scope="col" className={`${head} ${num}`}>
            Share
          </th>
          <th scope="col" className={`${head} ${num}`}>
            <span aria-hidden className="mr-[5px] -mb-0.5 inline-block h-3 w-0.5 bg-ink" />
            World
          </th>
        </tr>
      </thead>
      <tbody>
        {sectors.map(({ sector, share, world }) => (
          <tr key={sector ?? "unknown"}>
            <th scope="row" className={`${cell} text-left font-normal`}>
              {sector ? SECTORS[sector] : "Unknown"}
            </th>
            <td aria-hidden className={`${cell} w-[44%] pr-1 pl-3.5`}>
              <span className="relative block h-3.5">
                <span
                  className="block h-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ink)_40%,transparent)]"
                  style={{ width: `${share * 100}%`, background: color }}
                />
                <span
                  className="absolute -inset-y-1 -ml-px w-0.5 bg-ink"
                  style={{ left: `${world * 100}%` }}
                />
              </span>
            </td>
            <td className={`${cell} ${num} font-semibold`}>{figure(share, "percent")}</td>
            <td className={`${cell} ${num} text-ink-2`}>{figure(world, "percent")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const FIRST_GOODS = 10;
/** The table ends where a share is under this, unless every share is. */
const LEAST_SHARE = 0.001;

function Goods({ goods }: { goods: Vic3Good[] }) {
  const phone = usePlateLayout() === "phone";
  // A phone has no wider panel to show a price in.
  const priceStep = phone ? 1 : 2;
  const rows = goods.map((good, row) => ({ ...good, row }));
  const hasWorldPrice = goods.some(({ worldPrice }) => worldPrice !== undefined);
  const some = goods.filter(({ made }) => made && made.share >= LEAST_SHARE).length;
  return (
    <DataTable
      rows={rows}
      sort={{ key: "share" }}
      first={Math.min(FIRST_GOODS, some || FIRST_GOODS)}
      columns={[
        {
          key: "name",
          head: "Goods",
          form: "text",
          w: 1,
          value: ({ name }) => name,
          // A cut "Luxury Clothes" would read the same as "Luxury Furniture".
          cell: ({ name }) => <span className="min-w-0 leading-4">{name}</span>,
        },
        {
          key: "output",
          head: "Output",
          form: "count",
          w: 1,
          bar: false,
          value: ({ made }) => made?.output ?? null,
        },
        {
          key: "share",
          head: "World share",
          form: "percent",
          w: 1,
          bar: false,
          value: ({ made }) => made?.share ?? null,
        },
        // Beside two prices, it would leave a name too little room.
        ...(hasWorldPrice
          ? []
          : [
              {
                key: "rank",
                head: "Rank",
                form: "rank",
                w: 1,
                bar: false,
                value: ({ made }: Vic3Good) => made?.rank ?? null,
              } as const,
            ]),
        {
          key: "price",
          head: "Avg. price",
          form: "rank",
          w: priceStep,
          bar: false,
          value: ({ price }) => price ?? null,
        },
        ...(hasWorldPrice
          ? [
              {
                key: "worldPrice",
                head: "World price",
                form: "rank",
                w: priceStep,
                bar: false,
                value: ({ worldPrice }: Vic3Good) => worldPrice ?? null,
              } as const,
            ]
          : []),
      ]}
    />
  );
}
