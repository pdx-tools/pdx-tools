import { useCallback, useMemo, useState } from "react";
import { cx } from "class-variance-authority";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { CountryGoodProductionRow, CountryProductionData } from "@/wasm/wasm_eu5";
import { Eu5DataTable, SectionTitle, ShareMeter, StatRail } from "../../../components";
import { Figure } from "../../../components/Figure";
import { EntityName, entityLinkControl } from "../../../components/EntityName";
import { Eu5Icon } from "../../../components/icons/Eu5Icon";
import {
  formatExactPercent,
  formatFixed,
  formatPercent,
  formatRank,
} from "../../../numberFormatting";
import { useEu5Engine } from "../../../store";
import { marketsProductionEntry, usePanelNav } from "../PanelNavContext";
import { useEu5Trigger } from "../useEu5Trigger";

/** The goods the table shows before "Show all" */
const TOP_GOODS = 10;

type GoodRow = CountryGoodProductionRow & { share: number };

/**
 * What a country made last month, against the world. The save records it at
 * the save date, so it does not follow the timeline.
 */
export function CountryProductionSection({
  countryIdx,
  countryName,
}: {
  countryIdx: number;
  countryName: string;
}) {
  const { data } = useEu5Trigger(
    (engine) => engine.queries.getCountryProduction(countryIdx),
    [countryIdx],
  );

  // A save without the records, or a country that made nothing, has no section.
  if (!data || !data.records.recorded || data.goods.length === 0) return null;

  return <ProductionContent data={data} countryIdx={countryIdx} countryName={countryName} />;
}

function ProductionContent({
  data,
  countryIdx,
  countryName,
}: {
  data: CountryProductionData;
  countryIdx: number;
  countryName: string;
}) {
  const worldShare = data.worldBaseValue > 0 ? data.baseValue / data.worldBaseValue : 0;
  const openGood = useOpenProductionGood(countryIdx, countryName);

  return (
    <section className="flex flex-col gap-2">
      {/* The rank is in the world: the cohort is every country that made something. */}
      <StatRail title="Production" cohort={data.producerCount}>
        <StatRail.Section label="Last month" heads />
        <StatRail.Row
          label="Value at base price"
          value={<Figure value={data.baseValue} />}
          rank={data.rank > 0 ? data.rank : undefined}
          tooltip="Production value at base price. Rank among the countries that made something last month."
        />
        <StatRail.Row
          label="Share of world value"
          value={<Figure value={worldShare} form="percent" />}
          bar={worldShare}
        />
        <StatRail.Row label="Goods" value={<Figure value={data.goods.length} form="count" />} />
      </StatRail>
      <GoodsTable goods={data.goods} onOpenGood={openGood} />
    </section>
  );
}

const columnHelper = createColumnHelper<GoodRow>();

function GoodsTable({
  goods,
  onOpenGood,
}: {
  goods: CountryGoodProductionRow[];
  onOpenGood: (goodKey: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rows = useMemo<GoodRow[]>(
    () =>
      goods.map((row) => ({
        ...row,
        share: row.worldUnits > 0 ? row.units / row.worldUnits : 0,
      })),
    [goods],
  );
  const collapsible = rows.length > TOP_GOODS;
  const shown = expanded || !collapsible ? rows : rows.slice(0, TOP_GOODS);

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.good.name, {
        id: "good",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Good" }),
        cell: ({ row }) => <GoodLink good={row.original.good} onOpen={onOpenGood} />,
      }),
      columnHelper.accessor("share", {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Share of world",
          variant: "num",
          width: 132,
          exact: formatExactPercent,
        }),
        // Each good against its own world total, from 0 to 100% on a painted
        // track. The Markets › Production table instead scales its bars to the
        // leader with no track, because there the rows compare with each other;
        // here each row is a part of a different whole.
        cell: ({ row }) => (
          <span className="flex items-center justify-end gap-2">
            <ShareMeter ratio={row.original.share} className="w-14" />
            <span className="w-12 font-game-num tabular-nums">
              {formatPercent(row.original.share)}
            </span>
          </span>
        ),
      }),
      columnHelper.accessor("units", {
        id: "units",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Units", variant: "num", width: 80 }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("rank", {
        id: "rank",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Rank",
          variant: "num",
          width: 84,
          exact: () => undefined,
        }),
        cell: ({ row }) => (
          <span className="font-game-num text-[12px] text-game-ink-300 tabular-nums">
            {formatRank(row.original.rank)}
            <span className="text-game-ink-500">
              {" "}
              of {formatFixed(row.original.producerCount, 0)}
            </span>
          </span>
        ),
      }),
    ],
    [onOpenGood],
  );

  const summary = collapsible ? (
    <Eu5DataTable.SummaryRow>
      <Eu5DataTable.SummaryCell>
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className="cursor-pointer border-0 bg-transparent p-0 font-game-ui text-[12px] text-game-ink-300 hover:text-game-ink-100"
        >
          {expanded ? `Show top ${TOP_GOODS}` : `Show all ${formatFixed(rows.length, 0)} goods`}
        </button>
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell />
      <Eu5DataTable.SummaryCell />
      <Eu5DataTable.SummaryCell />
    </Eu5DataTable.SummaryRow>
  ) : undefined;

  return (
    <div>
      <SectionTitle>Goods made last month</SectionTitle>
      <Eu5DataTable
        className="w-full"
        columns={columns}
        data={shown}
        tableOptions={{ getRowId: (row) => row.good.key }}
        summary={summary}
      />
    </div>
  );
}

function GoodLink({
  good,
  onOpen,
}: {
  good: CountryGoodProductionRow["good"];
  onOpen: (goodKey: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(good.key)}
      className={cx(
        entityLinkControl,
        "inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left align-middle",
      )}
    >
      <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
      <EntityName className="min-w-0 truncate text-[12px] font-medium">{good.name}</EntityName>
    </button>
  );
}

/**
 * Opens Markets › Production on a good with this country highlighted, one
 * level down from the profile, so Back returns to it. A country outside the
 * selection becomes the selection, which is what highlights it.
 */
function useOpenProductionGood(countryIdx: number, countryName: string) {
  const engine = useEu5Engine();
  const nav = usePanelNav();
  const { stack, pushMany, pushAfterSelectionChange, cancelPendingPush } = nav;
  const { setMarketsView, setProductionGood } = nav;

  return useCallback(
    (goodKey: string) => {
      setMarketsView("production");
      setProductionGood({ kind: "good", key: goodKey });
      const entry = marketsProductionEntry();
      // A profile at the root has no label for Back yet: it is the country's.
      const rootLabel = stack.length === 0 ? countryName : undefined;

      void (async () => {
        // The map mode stays: switching it resends the selection, which clears the stack.
        const inSelection = await isCountryInSelection(engine, countryIdx);
        if (inSelection) {
          pushMany([entry], rootLabel);
          return;
        }

        // The new selection opens this country's profile at the root, under the insight.
        pushAfterSelectionChange([entry], countryName);
        try {
          await engine.commands.changeSelection("replace", "countries", [countryIdx]);
        } catch (error) {
          cancelPendingPush();
          console.error("Failed to select the country:", error);
        }
      })();
    },
    [
      engine,
      countryIdx,
      countryName,
      stack.length,
      pushMany,
      pushAfterSelectionChange,
      cancelPendingPush,
      setMarketsView,
      setProductionGood,
    ],
  );
}

async function isCountryInSelection(
  engine: ReturnType<typeof useEu5Engine>,
  countryIdx: number,
): Promise<boolean> {
  const target = await engine.queries.getSelectionTarget();
  if (target?.kind === "countries") return target.ids.includes(countryIdx);
  if (target?.kind === "players") {
    const overview = await engine.queries.getProductionOverview();
    return overview.countries.some(
      (row) => row.highlighted && row.country.country.key === countryIdx,
    );
  }
  return false;
}
