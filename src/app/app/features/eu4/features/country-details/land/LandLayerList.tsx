import { cx } from "class-variance-authority";
import { Flag } from "@/features/eu4/components/avatars";
import { categoryColors } from "@/features/eu4/utils/categoryColors";
import { formatInt } from "@/lib/format";
import { landCauses, layerName } from "./land";
import type { LandLayer, LandLayers, LandView } from "./land";
import type { CountryInfo } from "../../campaign/model";

/** A layer's color, and its edge a step from it, as borders on the map are, so that like colors part. */
export type LayerColor = { fill: string; edge: string };

/** The colors by layer ID: a country's on the political map, or By origin the cause's. */
export function layerColors(
  layers: LandLayers,
  view: LandView,
  names: ReadonlyMap<string, CountryInfo>,
  followed: string,
  dark: boolean,
): ReadonlyMap<string, LayerColor> {
  const fillOf = ({ of }: LandLayer) => {
    if (of.kind === "others") return dark ? "#3f4c61" : "#c5cad2";
    if (of.kind === "country") return names.get(of.country?.tag ?? "")?.color ?? "#808080";
    if (view === "origin") return categoryColors(dark)[landCauses[of.cause].color];
    if (of.cause === "HandedOver")
      return `color-mix(in srgb, ${followed} 45%, ${dark ? "#0f172a" : "#ffffff"})`;
    return followed;
  };
  return new Map(
    [...layers.held, ...layers.gone].map((layer) => {
      const fill = fillOf(layer);
      return [
        layer.id,
        { fill, edge: `color-mix(in srgb, ${fill} 65%, ${dark ? "white" : "black"})` },
      ];
    }),
  );
}

/** The key of the chart, with the provinces of each layer on its day. */
export function LandLayerList({
  layers,
  view,
  colors,
  tag,
  step,
  picked,
  onPick,
  onPoint,
  onFocus,
}: {
  layers: LandLayers;
  view: LandView;
  colors: ReadonlyMap<string, LayerColor>;
  /** The country, whose flag the land of the start has. */
  tag: string;
  step: number;
  picked: LandLayer | null;
  onPick: (layer: LandLayer) => void;
  onPoint: (layer: LandLayer | null) => void;
  onFocus: (layer: LandLayer | null) => void;
}) {
  const line = (layer: LandLayer, heading?: string) => {
    const name = heading ?? layerName(layer);
    const count = layer.counts[step];
    const { fill, edge } = colors.get(layer.id)!;
    const on = picked === layer;
    const { of } = layer;
    const flag =
      view === "origin"
        ? null
        : of.kind === "country"
          ? of.country?.tag
          : of.kind === "cause" && of.cause === "Start" && tag;
    return (
      <button
        key={layer.id}
        type="button"
        aria-pressed={on}
        className={cx(
          "flex h-7 w-full items-center gap-[7px] rounded-[3px] px-2 text-left hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-600 aria-pressed:bg-gray-200 aria-pressed:font-medium md:h-[21px] dark:hover:bg-slate-700/50 dark:aria-pressed:bg-slate-700",
          heading && "text-sm font-semibold",
          // On a phone, only the day's layers, so that the ledger starts on the first screen
          !count && !on && "text-gray-500 max-md:hidden dark:text-slate-400",
        )}
        onClick={() => onPick(layer)}
        onMouseEnter={() => onPoint(layer)}
        onMouseLeave={() => onPoint(null)}
        onFocus={() => onFocus(layer)}
        onBlur={() => onFocus(null)}
      >
        <span
          aria-hidden
          className="h-3.5 w-2 shrink-0 rounded-[1.5px]"
          style={{ background: fill, boxShadow: `0 0 0 0.75px ${edge}` }}
        />
        {flag && (
          <span className={cx("shrink-0", !count && "opacity-35")}>
            <Flag tag={flag} name={name}>
              <Flag.Image size="mini" />
            </Flag>
          </span>
        )}
        <span className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        <span>{formatInt(count)}</span>
      </button>
    );
  };
  const group = (title: string, list: readonly LandLayer[]) => (
    <section aria-label={title}>
      <h3 className="flex justify-between px-2 pb-0.5 text-sm leading-5 font-semibold">
        {title}
        <span>{formatInt(list.reduce((sum, x) => sum + x.counts[step], 0))}</span>
      </h3>
      <div className="grid grid-cols-2 gap-x-3 md:grid-cols-1">{list.map((x) => line(x))}</div>
    </section>
  );
  const handedOver = layers.gone.filter(
    (x) => x.of.kind === "cause" && x.of.cause === "HandedOver",
  );
  const lost = layers.gone.filter((x) => !handedOver.includes(x));
  return (
    <div className="flex w-full shrink-0 flex-col gap-1 text-[13px] leading-5 tabular-nums md:w-[204px] md:gap-2.5">
      {/* From the top of the stack down, as the chart has them */}
      {group("Held", layers.held.toReversed())}
      <div className="flex flex-col gap-1 empty:hidden">
        {handedOver.map((x) => line(x, layerName(x)))}
        {lost.length === 1 && lost[0].of.kind === "others"
          ? line(lost[0], "Lost")
          : lost.length > 0 && group(view === "country" ? "Lost to" : "Lost", lost)}
      </div>
    </div>
  );
}
