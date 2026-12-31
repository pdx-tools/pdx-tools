import { useEu5MapMode, useEu5MapModeGradient } from "../../store";
import { useMapHistory } from "../../history/context";
import { RampLegend } from "@/components/atlas/TopLine";
import { useLandMap } from "../../features/country/landMap";
import { PRICE_RAMP, usePricedGood } from "../../features/trade/priceMap";
import { figure } from "@/components/panel/forms";
import { MAP_MODES } from "../modeConfig";
import type { ModeConfig } from "../modeConfig";
import { GradientLegend } from "./GradientLegend";
import { LandLegend } from "./LandLegend";

export function Legend() {
  const { form }: ModeConfig = MAP_MODES[useEu5MapMode()];
  const live = useEu5MapModeGradient();
  // A snapshot on the map has its own legend.
  const shown = useMapHistory()?.preview?.shown;
  const gradient = shown ? shown.gradient : live;

  const land = useLandMap();
  const price = usePricedGood();
  if (land) return <LandLegend land={land} />;
  if (price)
    return (
      <RampLegend
        title={`${price.name} price`}
        background={PRICE_RAMP}
        labels={[
          `\u2264\u00a0${figure(price.average / 2, "price")}`,
          figure(price.average, "price"),
          `\u2265\u00a0${figure(price.average * 2, "price")}`,
        ]}
      />
    );
  if (!gradient || !form) return null;
  return <GradientLegend form={form} gradient={gradient} />;
}
