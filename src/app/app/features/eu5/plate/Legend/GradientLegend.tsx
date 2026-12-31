import type { GradientConfig } from "@/wasm/wasm_eu5";
import { RampLegend } from "@/components/atlas/TopLine";
import { figure, tick } from "@/components/panel/forms";
import type { Form } from "@/components/panel/forms";
import { useEu5PaletteGradients } from "../../store";

export function GradientLegend({ form, gradient }: { form: Form; gradient: GradientConfig }) {
  const paletteGradients = useEu5PaletteGradients();
  const { palette, minValue, midValue, maxValue } = gradient;
  return (
    <RampLegend
      background={paletteGradients[palette]}
      labels={
        // Some land changes by more than the ends of the scale.
        palette === "change"
          ? [
              `\u2264\u00a0${tick(minValue, form)}`,
              tick(midValue, form),
              `\u2265\u00a0+${tick(maxValue, form)}\u00a0a\u00a0year`,
            ]
          : [figure(minValue, form), figure(midValue, form), figure(maxValue, form)]
      }
    />
  );
}
