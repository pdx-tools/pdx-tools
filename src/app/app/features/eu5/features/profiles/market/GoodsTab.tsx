import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { chartInk } from "@/components/viz/echartsTheme";
import { useMemo, useState } from "react";
import {
  GoodsPressureChart,
  GoodsPriceVsBaseChart,
  MarketGoodDetail,
} from "../../insights/Markets";
import type { GoodsPressureMetric } from "../../insights/Markets";
import { useEu5Trigger } from "../useEu5Trigger";
import { Figure } from "../../../components/Figure";
import { GoodLink } from "../../production/ProductionParts";
import { goodProfileEntry, usePanelNav } from "../PanelNavContext";
import type { GoodRef, ScopedGoodSummary } from "@/wasm/wasm_eu5";
import { GameSegmented, SectionTitle, Skeleton } from "../../../components";

const TRADE_CATEGORIES = new Set(["Trade", "BurgherTrades"]);

const CONSTRUCTION_CATEGORIES = new Set(["Construction"]);

function isTradeCategory(cat: string): boolean {
  return TRADE_CATEGORIES.has(cat);
}

function isNonTradeNonConstructionCategory(cat: string): boolean {
  return !TRADE_CATEGORIES.has(cat) && !CONSTRUCTION_CATEGORIES.has(cat);
}

type ImportRow = {
  good: GoodRef;
  unmetUnits: number;
  unmetValue: number;
};

type ExportRow = {
  good: GoodRef;
  shippedUnits: number;
  shippedValue: number;
};

function computeImportRows(goods: ScopedGoodSummary[]): ImportRow[] {
  const rows: ImportRow[] = [];
  for (const g of goods) {
    const demanded = g.demandedBreakdown
      .filter((e) => isNonTradeNonConstructionCategory(e.category))
      .reduce((sum, e) => sum + e.amount, 0);
    const taken = g.takenBreakdown
      .filter((e) => isNonTradeNonConstructionCategory(e.category))
      .reduce((sum, e) => sum + e.amount, 0);
    const unmetUnits = Math.max(0, demanded - taken);
    if (unmetUnits < 0.0001) continue;
    const price = g.weightedPrice > 0 ? g.weightedPrice : (g.defaultMarketPrice ?? 0);
    rows.push({
      good: g.good,
      unmetUnits,
      unmetValue: unmetUnits * price,
    });
  }
  return rows;
}

function computeExportRows(goods: ScopedGoodSummary[]): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const g of goods) {
    const shippedUnits = g.takenBreakdown
      .filter((e) => isTradeCategory(e.category))
      .reduce((sum, e) => sum + e.amount, 0);
    if (shippedUnits < 0.0001) continue;
    const price = g.weightedPrice > 0 ? g.weightedPrice : (g.defaultMarketPrice ?? 0);
    rows.push({
      good: g.good,
      shippedUnits,
      shippedValue: shippedUnits * price,
    });
  }
  return rows;
}

/** The market whose goods open who made them, and Back's label */
type GoodsOrigin = { marketId: number; marketName: string };

function SummaryTable({
  rows,
  metric,
  origin,
}: {
  rows: { good: GoodRef; primaryUnits: number; primaryValue: number }[];
  metric: GoodsPressureMetric;
  origin: GoodsOrigin;
}) {
  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) =>
        metric === "units" ? b.primaryUnits - a.primaryUnits : b.primaryValue - a.primaryValue,
      ),
    [rows, metric],
  );

  if (sorted.length === 0) {
    return <p className="py-3 text-center text-sm text-game-ink-500">None</p>;
  }

  const topValue =
    metric === "units"
      ? Math.max(1, sorted[0]?.primaryUnits ?? 1)
      : Math.max(1, sorted[0]?.primaryValue ?? 1);

  return (
    <div className="flex flex-col gap-0.5">
      {sorted.map((row) => {
        const primary = metric === "units" ? row.primaryUnits : row.primaryValue;
        const secondary = metric === "units" ? row.primaryValue : row.primaryUnits;
        const barPct = (primary / topValue) * 100;
        return (
          <div key={row.good.key} className="flex items-center gap-2 rounded px-2 py-1">
            <span className="w-[102px] shrink-0">
              <GoodLink
                good={row.good}
                origin={{ kind: "market", id: origin.marketId, name: origin.marketName }}
                backLabel={`${origin.marketName} · Overview`}
              />
            </span>
            <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-game-panel-hover">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-current opacity-70"
                style={{ width: `${barPct}%`, color: row.good.colorHex || chartInk.muted }}
              />
            </div>
            <span className="w-11 shrink-0 text-right text-xs font-semibold text-game-ink-100">
              <Figure value={primary} prefix={metric === "units" ? "" : "$"} />
            </span>
            <span className="w-11 shrink-0 text-right text-xs text-game-ink-500">
              <Figure value={secondary} prefix={metric === "units" ? "$" : ""} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ImportExportSummary({
  goods,
  metric,
  origin,
}: {
  goods: ScopedGoodSummary[];
  metric: GoodsPressureMetric;
  origin: GoodsOrigin;
}) {
  const importRows = useMemo(() => computeImportRows(goods), [goods]);
  const exportRows = useMemo(() => computeExportRows(goods), [goods]);

  const importTableRows = useMemo(
    () =>
      importRows.map((r) => ({
        good: r.good,
        primaryUnits: r.unmetUnits,
        primaryValue: r.unmetValue,
      })),
    [importRows],
  );

  const exportTableRows = useMemo(
    () =>
      [...exportRows]
        .sort((a, b) => b.shippedUnits - a.shippedUnits)
        .slice(0, 10)
        .map((r) => ({
          good: r.good,
          primaryUnits: r.shippedUnits,
          primaryValue: r.shippedValue,
        })),
    [exportRows],
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="flex flex-col gap-2 rounded-panel border border-game-line bg-game-panel p-3">
        <div>
          <SectionTitle className="mb-0">Required imports</SectionTitle>
          <p className="mt-0.5 text-[12px] text-game-ink-500">
            Imports required to meet pop and building needs
          </p>
        </div>
        <SummaryTable rows={importTableRows} metric={metric} origin={origin} />
      </section>

      <section className="flex flex-col gap-2 rounded-panel border border-game-line bg-game-panel p-3">
        <div>
          <SectionTitle className="mb-0">Exports shipped out</SectionTitle>
          <p className="mt-0.5 text-[12px] text-game-ink-500">
            Top exports shipped to other markets
          </p>
        </div>
        <SummaryTable rows={exportTableRows} metric={metric} origin={origin} />
      </section>
    </div>
  );
}

export function MarketGoodsTabContent({
  marketId,
  marketName,
}: {
  marketId: number;
  marketName: string;
}) {
  const nav = usePanelNav();
  const [selectedGoodKey, setSelectedGoodKey] = useState<string | null>(null);
  const [metric, setMetric] = useState<GoodsPressureMetric>("units");
  const { data: goods, loading } = useEu5Trigger(
    (engine) => engine.queries.getMarketGoodsProfile(marketId),
    [marketId],
  );

  const sortedGoods = useMemo(
    () => [...(goods ?? [])].sort((a, b) => a.good.name.localeCompare(b.good.name)),
    [goods],
  );
  const defaultGood = useMemo(() => {
    let best = null as (typeof sortedGoods)[number] | null;
    let bestPct = -Infinity;
    for (const g of sortedGoods) {
      if (!g.defaultMarketPrice || g.defaultMarketPrice <= 0) continue;
      const pct = (g.weightedPrice - g.defaultMarketPrice) / g.defaultMarketPrice;
      if (pct > bestPct) {
        bestPct = pct;
        best = g;
      }
    }
    return best;
  }, [sortedGoods]);

  if (loading && !goods) {
    return <Skeleton className="h-64" />;
  }

  if (!goods || goods.length === 0) {
    return <p className="py-6 text-center text-sm text-game-ink-500">No market goods data.</p>;
  }

  const selectedGood =
    sortedGoods.find((good) => good.good.key === selectedGoodKey) ?? defaultGood ?? sortedGoods[0];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <GameSegmented
          value={metric}
          onValueChange={(value) => setMetric(value as GoodsPressureMetric)}
          aria-label="Goods metric"
        >
          <GameSegmented.Item value="units">Units</GameSegmented.Item>
          <GameSegmented.Item value="value">Value</GameSegmented.Item>
        </GameSegmented>
      </div>

      <ImportExportSummary goods={goods} metric={metric} origin={{ marketId, marketName }} />

      <GoodsPressureChart
        goods={goods}
        selectedGoodKey={selectedGood?.good.key}
        onGoodSelect={(good) => setSelectedGoodKey(good.good.key)}
        onGoodOpen={(good) =>
          nav.pushMany(
            [goodProfileEntry(good.good, { kind: "market", id: marketId, name: marketName })],
            nav.stack.length === 0 ? `${marketName} · Overview` : undefined,
          )
        }
        metric={metric}
        onMetricChange={setMetric}
      />
      <GoodsPriceVsBaseChart
        goods={goods}
        selectedGoodKey={selectedGood?.good.key}
        onGoodSelect={(good) => setSelectedGoodKey(good.good.key)}
      />
      {selectedGood && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle className="mb-0">Selected good diagnostic</SectionTitle>
            <select
              value={selectedGood.good.key}
              onChange={(event) => setSelectedGoodKey(event.target.value)}
              className={cx(
                "rounded-control border border-game-control-line bg-game-panel-hover px-2 py-1 text-xs font-semibold text-game-ink-100",
                focusRing,
              )}
              aria-label="Selected market good"
            >
              {sortedGoods.map((good) => (
                <option key={good.good.key} value={good.good.key}>
                  {good.good.name}
                </option>
              ))}
            </select>
          </div>
          <p className="flex flex-wrap items-center gap-1 text-xs text-game-ink-500">
            Who made
            <GoodLink
              good={selectedGood.good}
              origin={{ kind: "market", id: marketId, name: marketName }}
              backLabel={`${marketName} · Overview`}
            />
            last month, worldwide
          </p>
          <MarketGoodDetail good={selectedGood} />
        </section>
      )}
    </div>
  );
}
