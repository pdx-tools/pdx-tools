import { CursorTooltip } from "@/components/CursorTooltip";
import type { CursorPosition } from "@/components/CursorTooltip";
import { useEu5HoverData, useEu5BoxSelectRect } from "./store";
import { change, figure } from "@/components/panel/forms";
import { usePricedGood } from "./features/trade/priceMap";
import type { PricedGood } from "./features/trade/priceMap";
import { MAP_MODES } from "./plate/modeConfig";
import { GAME_START } from "./tables";
import type { DisplayData, HoverStat } from "@/wasm/wasm_eu5";

interface Eu5CursorTooltipProps {
  cursorRef: React.RefObject<CursorPosition>;
}

interface TooltipContent {
  name: string;
  stat: string | null;
}

function formatHoverStat(stat: HoverStat): string | null {
  switch (stat.mode) {
    case "none":
      return null;
    case "religion":
      return stat.value.religion.name;
    case "markets":
      return figure(stat.value.access, MAP_MODES.markets.form);
    case "populationGrowth":
      return `${change(stat.value.value, MAP_MODES.populationGrowth.form)}/yr`;
    default:
      return figure(stat.value.value, MAP_MODES[stat.mode].form);
  }
}

/** "Acquired 1354 from Prussia", and the subject that has it for the country */
function pastText({
  event,
  year,
  holder,
  holderYear,
}: Extract<DisplayData, { kind: "pastLand" }>): string {
  const since = holder ? ` \u00b7 ${holder} since ${holderYear}` : "";
  switch (event.kind) {
    case "atStart":
      // The record of a campaign from before 1.4 starts later than the campaign.
      return `Owned ${year === GAME_START ? "since" : "before"} ${year}${since}`;
    case "gained":
      return (event.from ? `Acquired ${year} from ${event.from}` : `Settled ${year}`) + since;
    case "lost":
      return event.to ? `Lost ${year} to ${event.to}` : `Lost ${year}`;
  }
}

function getTooltipContent(
  hoverData: DisplayData,
  priced: PricedGood | null,
): TooltipContent | null {
  switch (hoverData.kind) {
    case "clear":
      return null;
    case "location":
      return {
        name: hoverData.location.name,
        // The map shows the price of its market, and not its access to it.
        stat: priced ? null : formatHoverStat(hoverData.stat),
      };
    case "country":
      return {
        name: hoverData.country.country.name,
        stat: formatHoverStat(hoverData.stat),
      };
    case "historicalCountry":
      return {
        name: hoverData.name,
        stat: hoverData.dead ? "no longer exists" : null,
      };
    case "pastLand":
      return { name: hoverData.location.name, stat: pastText(hoverData) };
    case "market": {
      const { key, name } = hoverData.market;
      if (!priced) return { name, stat: figure(hoverData.marketValue, "amount") };
      const price = priced.prices.get(key);
      return { name, stat: price === undefined ? null : figure(price, "price") };
    }
  }

  const _exhaustive: never = hoverData;
  return _exhaustive;
}

export function Eu5CursorTooltip({ cursorRef }: Eu5CursorTooltipProps) {
  const hoverData = useEu5HoverData();
  const priced = usePricedGood();
  const isBoxSelecting = useEu5BoxSelectRect() !== null;

  const content = !isBoxSelecting && hoverData ? getTooltipContent(hoverData, priced) : null;

  return (
    <CursorTooltip cursorRef={cursorRef} visible={content !== null}>
      {content && (
        <div className="rounded-control border border-game-line-strong bg-game-overlay px-2.5 py-1.5 font-game-ui text-xs text-game-ink-100 shadow-lg backdrop-blur-sm">
          <span className="font-medium">{content.name}</span>
          {content.stat && (
            <span className="ml-2 font-game-num text-game-ink-500">{content.stat}</span>
          )}
        </div>
      )}
    </CursorTooltip>
  );
}
