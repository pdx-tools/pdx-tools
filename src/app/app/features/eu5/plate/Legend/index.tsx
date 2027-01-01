import { useEu5MapKey, useEu5MapMode, useEu5MapModeGradient } from "../../store";
import { useMapHistory } from "../../history/context";
import { MAP_MODES } from "../modeConfig";
import type { ModeConfig } from "../modeConfig";
import { GradientLegend } from "./GradientLegend";
import { LandLegend } from "./LandLegend";
import { PriceLegend } from "./PriceLegend";

export function Legend() {
  const live = { mode: useEu5MapMode(), gradient: useEu5MapModeGradient() };
  const key = useEu5MapKey();
  // A snapshot on the map has its own legend.
  const shown = useMapHistory()?.preview?.shown;
  const { mode, gradient } = shown ?? live;
  const { form }: ModeConfig = MAP_MODES[mode];
  if (!shown && key)
    return key.kind === "land" ? <LandLegend {...key} /> : <PriceLegend {...key} />;
  if (!gradient || !form) return null;
  return <GradientLegend form={form} gradient={gradient} />;
}
