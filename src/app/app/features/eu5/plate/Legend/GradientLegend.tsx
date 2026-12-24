import type { GradientConfig } from "@/wasm/wasm_eu5";
import { RampLegend } from "@/components/atlas/TopLine";
import { figure } from "../../panel/forms";
import type { Form } from "../../panel/forms";
import { useEu5PaletteGradients } from "../../store";

export function GradientLegend({ form, gradient }: { form: Form; gradient: GradientConfig }) {
  const paletteGradients = useEu5PaletteGradients();
  const [min, mid, max] = [gradient.minValue, gradient.midValue, gradient.maxValue].map((value) =>
    figure(value, form),
  );
  return (
    <RampLegend
      background={paletteGradients[gradient.palette]}
      labels={
        // Land that loses people has the color of no growth.
        form === "rate" ? [`\u2264\u00a0${min}`, mid, `${max}\u00a0a\u00a0year`] : [min, mid, max]
      }
    />
  );
}
