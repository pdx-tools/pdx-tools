import type { ProductionGoodsData } from "@/wasm/wasm_eu5";
import { formatInt } from "@/lib/format";
import { Tooltip } from "@/components/Tooltip";
import { SectionTitle } from "../../components";
import { Figure } from "../../components/Figure";
import { formatRank } from "../../numberFormatting";
import { Eu5InsightEmptyState, Eu5InsightErrorState } from "../Eu5InsightState";
import { InsightReadout, ReadoutFigure } from "../InsightReadout";
import { usePanelNav } from "../profiles/PanelNavContext";
import type { GoodOrigin } from "../profiles/PanelNavContext";
import { ProfileSkeleton } from "../profiles/ProfileSkeleton";
import { BasisToggle, ProductionGoodsTable, ProductionUnrecorded, share } from "./ProductionParts";

/**
 * A country's or a market's Production tab: what it made last month, ranked
 * against the other countries or markets, and its goods.
 */
export function EntityProductionTab({
  data,
  error,
  loading,
  origin,
}: {
  data: ProductionGoodsData | null | undefined;
  error: Error | undefined;
  loading: boolean;
  /** The country or market, whose name is the label of Back from a good */
  origin: GoodOrigin;
}) {
  const name = origin.name;
  const { productionBasis: basis } = usePanelNav();
  if (error) return <Eu5InsightErrorState error={error} />;
  if (!data) return loading ? <ProfileSkeleton /> : null;
  if (!data.recorded) {
    return <ProductionUnrecorded />;
  }
  if (data.goods.length === 0) {
    return <Eu5InsightEmptyState title={`${name} made nothing last month.`} body={null} />;
  }

  const country = origin.kind === "country";
  const rankNote = country
    ? `Among the ${formatInt(data.producerCount)} countries that made goods last month, by output value at base prices.${
        data.landlessProducerCount > 0
          ? ` ${formatInt(data.landlessProducerCount)} of them own no land, only buildings in others' land; the app's other counts of countries leave such countries out.`
          : ""
      }`
    : `Among the ${formatInt(data.producerCount)} markets, by output value at base prices.`;

  const market = basis === "market";
  const value = market ? data.marketValue : data.baseValue;
  const world = market ? data.worldMarketValue : data.worldBaseValue;
  return (
    <div className="flex flex-col gap-4">
      <InsightReadout
        alwaysShow
        figure={<Figure value={value} prefix={country && market ? "≈$" : "$"} />}
        unit="output value last month"
        action={<BasisToggle />}
      >
        <ReadoutFigure
          value={<Figure value={share(value, world)} form="percent" />}
          label="of world"
        />
        {data.rank > 0 && (
          <Tooltip>
            <Tooltip.Trigger asChild>
              <span
                tabIndex={0}
                className="inline-flex cursor-help items-baseline underline decoration-game-ink-rule decoration-dotted underline-offset-2"
              >
                <ReadoutFigure
                  value={formatRank(data.rank, data.tied)}
                  label={`of ${formatInt(data.producerCount)}`}
                />
              </span>
            </Tooltip.Trigger>
            <Tooltip.Content side="top" className="max-w-72 text-xs">
              {rankNote}
            </Tooltip.Content>
          </Tooltip>
        )}
      </InsightReadout>

      <section className="flex flex-col gap-2">
        <SectionTitle>Goods</SectionTitle>
        <ProductionGoodsTable
          goods={data.goods}
          basis={basis}
          origin={origin}
          backLabel={`${name} · Production`}
          ranked
          localPrice={!country}
          estimate={country}
        />
      </section>
    </div>
  );
}
