import { useMemo } from "react";
import { cx } from "class-variance-authority";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { Tooltip } from "@/components/Tooltip";
import { sectionLabel } from "@/components/game/SectionTitle";
import { focusRing } from "@/components/game/focusRing";
import { Figure, figureExact, figureText } from "../../components/Figure";
import { DefinedTerm, EntityName, glossaryTerm } from "../../components/EntityName";
import { SectionTitle } from "../../components";
import { formatCount } from "../../numberFormatting";
import { MarketLink } from "../profiles/EntityLink";
import { useMarketHover } from "./useMarketHover";
import type { MarketHoverSetter } from "./useMarketHover";
import { compareRows, rankAmong, shortMarketName } from "./marketPeople";
import type { MarketColumnMedians } from "./marketPeople";

const cell = "h-[30px] border-b border-game-line px-2 py-0.5 align-middle";
const medianBand = "bg-game-panel-2";
const LABEL_COLUMN = 76;
/** The narrowest a market's column gets: room for "100.00%" and its padding */
const MIN_COLUMN = 64;

/** Pointer events that report a market's column as hovered */
function hoverProps(market: number, onHover: (market: number | null) => void) {
  return { onMouseEnter: () => onHover(market), onMouseLeave: () => onHover(null) };
}

function MarketHead({
  market,
  onHover,
}: {
  market: MarketPeopleRow["market"];
  onHover: (market: number | null) => void;
}) {
  const name = shortMarketName(market.market.name);
  return (
    <th
      {...hoverProps(market.market.key, onHover)}
      scope="col"
      className="border-b border-game-line-strong px-2 py-1.5 text-right align-bottom"
    >
      <Tooltip>
        <Tooltip.Trigger asChild>
          <span className="block w-full min-w-0">
            {/* The market's swatch sits above its name. A long name ends in an ellipsis. */}
            <MarketLink
              market={market}
              backLabel="Markets"
              className="h-auto w-full flex-col items-end gap-1"
            >
              <EntityName
                className={cx(
                  "max-w-full min-w-0 text-right text-[12px] font-medium",
                  name.includes(" ") ? "line-clamp-2 break-words" : "truncate",
                )}
              >
                {name}
              </EntityName>
            </MarketLink>
          </span>
        </Tooltip.Trigger>
        <Tooltip.Content side="top" className="text-xs">
          {name}
        </Tooltip.Content>
      </Tooltip>
    </th>
  );
}

/** A cell's full value, if its figure hides one, over its rank among all markets */
function CellTip({ exact, rank }: { exact: string | undefined; rank: string }) {
  return exact === undefined ? (
    rank
  ) : (
    <>
      {exact}
      <br />
      {rank}
    </>
  );
}

/**
 * A few markets side by side: people, value, value per 1M and each pop type's
 * share, with the median of all markets in the last column.
 */
export function MarketPeopleCompare({
  rows,
  medians,
  marketCount,
  onHover,
}: {
  /** The selected markets */
  rows: MarketPeopleRow[];
  /** Each row's median over all markets */
  medians: MarketColumnMedians;
  marketCount: number;
  /** The market of a hovered column */
  onHover: MarketHoverSetter;
}) {
  const lines = useMemo(() => compareRows(rows, medians), [rows, medians]);
  const hover = useMarketHover(
    onHover,
    rows.map((r) => r.market.market.key),
  );
  const all = formatCount(marketCount);

  return (
    <section>
      <SectionTitle>Markets</SectionTitle>
      {/* A narrow panel scrolls the table sideways, so figures never run together. */}
      <div className="overflow-x-auto rounded-(--radius-panel) border border-solid border-game-line-strong bg-game-panel">
        <table
          className="w-full table-fixed border-separate border-spacing-0 font-game-ui text-[12px] text-game-ink-100"
          style={{ minWidth: LABEL_COLUMN + (rows.length + 1) * MIN_COLUMN }}
        >
          <colgroup>
            <col style={{ width: LABEL_COLUMN }} />
            {rows.map((r) => (
              <col key={r.market.market.key} />
            ))}
            <col />
          </colgroup>
          <thead>
            <tr>
              <th className="border-b border-game-line-strong" />
              {rows.map((r) => (
                <MarketHead key={r.market.market.key} market={r.market} onHover={hover} />
              ))}
              <th
                scope="col"
                className={cx(
                  "border-b border-game-line-strong px-2 py-1.5 text-right align-bottom",
                  medianBand,
                )}
              >
                <Tooltip>
                  <Tooltip.Trigger asChild>
                    <span tabIndex={0} className={cx(sectionLabel, "rounded-[1px]", focusRing)}>
                      Median,
                      <br />
                      all {all}
                    </span>
                  </Tooltip.Trigger>
                  <Tooltip.Content side="top" className="text-xs">
                    Each row's median over all {all} markets
                  </Tooltip.Content>
                </Tooltip>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.label}>
                <th scope="row" className={cx(cell, "text-left font-normal")}>
                  {line.label === "Per 1M" ? (
                    <DefinedTerm term="valuePerMillion">
                      <span tabIndex={0} className={cx(glossaryTerm, "rounded-[1px]", focusRing)}>
                        Per 1M
                      </span>
                    </DefinedTerm>
                  ) : (
                    line.label
                  )}
                </th>
                {line.cells.map(({ market, value, rank }) => (
                  <td
                    key={market}
                    {...hoverProps(market, hover)}
                    className={cx(cell, "text-right font-game-num tabular-nums")}
                  >
                    <Tooltip>
                      <Tooltip.Trigger asChild>
                        <span tabIndex={0} className={cx("rounded-[1px]", focusRing)}>
                          {figureText(value, line.form)}
                        </span>
                      </Tooltip.Trigger>
                      <Tooltip.Content side="top" className="font-game-num text-xs tabular-nums">
                        <CellTip
                          exact={figureExact(value, line.form)}
                          rank={rankAmong(rank, marketCount)}
                        />
                      </Tooltip.Content>
                    </Tooltip>
                  </td>
                ))}
                <td className={cx(cell, medianBand, "text-right font-game-num tabular-nums")}>
                  <Figure value={line.median} form={line.form} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
