import type { MapKey } from "@/wasm/wasm_eu5";
import { RampLegend } from "@/components/atlas/TopLine";
import { figure } from "@/components/panel/forms";
import { Leave, PaintKey, PaintName } from "./PaintName";

/** What a good costs against the average of the world, and the way back */
export function PriceLegend({
  good,
  row,
  title,
  average,
  ramp,
}: Extract<MapKey, { kind: "price" }>) {
  return (
    <PaintKey
      name={
        <PaintName page={{ subject: { kind: "good", row }, name: good.name, land: null }}>
          {title}
        </PaintName>
      }
      width="w-50 @max-[1060px]/top:w-36"
      leave={<Leave label="Back to the map of markets" />}
    >
      <RampLegend
        background={`linear-gradient(90deg, ${ramp.join(", ")})`}
        labels={[
          `\u2264\u00a0${figure(average / 2, "price")}`,
          figure(average, "price"),
          `\u2265\u00a0${figure(average * 2, "price")}`,
        ]}
      />
    </PaintKey>
  );
}
