import { formatFloat, formatInt } from "@/lib/format";
import type { GradientConfig, MapMode } from "@/wasm/wasm_eu5";
import { RampLegend } from "@/components/atlas/TitleBlock";
import { useEu5PaletteGradients } from "../../store";

function formatValue(mode: MapMode, value: number): string {
  switch (mode) {
    case "control":
      return `${formatFloat(value * 100, 1)}%`;
    case "populationGrowth":
      return `${formatFloat(value * 100, 2)}%/yr`;
    case "population":
      if (value >= 1000) return `${formatFloat(value / 1000, 1)}K`;
      return formatInt(value);
    case "development":
    case "buildingLevels":
    case "rgoLevel":
    case "wealth":
    case "unrealizedTaxBase":
      return formatFloat(value, 1);
    default:
      return formatFloat(value, 2);
  }
}

type Props = {
  mode: MapMode;
  gradient: GradientConfig;
};

export function GradientLegend({ mode, gradient }: Props) {
  const paletteGradients = useEu5PaletteGradients();
  return (
    <RampLegend
      background={paletteGradients[gradient.palette]}
      labels={[
        formatValue(mode, gradient.minValue),
        formatValue(mode, gradient.midValue),
        formatValue(mode, gradient.maxValue),
      ]}
    />
  );
}
