import { useEu5MapMode, useEu5MapModeGradient } from "../../store";
import { useMapHistory } from "../../history/context";
import { MAP_MODES } from "../modeConfig";
import type { ModeConfig } from "../modeConfig";
import { GradientLegend } from "./GradientLegend";

export function Legend() {
  const { form }: ModeConfig = MAP_MODES[useEu5MapMode()];
  const live = useEu5MapModeGradient();
  // A snapshot on the map has its own legend.
  const shown = useMapHistory()?.preview?.shown;
  const gradient = shown ? shown.gradient : live;

  if (!gradient || !form) return null;
  return <GradientLegend form={form} gradient={gradient} />;
}
