import { useMemo } from "react";
import { LineChart } from "@/components/panel/LineChart";
import type { Line } from "@/components/panel/LineChart";
import { Section } from "@/components/panel/Panel";
import type { FactoryChart } from "@/wasm/wasm_hoi4";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { CountryFlag } from "./CountryFlag";
import { useColorOf } from "./useColorOf";

const TITLE = "Factories available";

/**
 * The factories that countries or sides could use, by their own reports. A side
 * is a place in the chart, so that it lights no land.
 */
export function FactoriesAvailable({
  chart,
  kind,
}: {
  chart: FactoryChart | undefined;
  kind: "country" | "side";
}) {
  const { countries } = useHoi4((state) => state.summary);
  const colorOf = useColorOf();
  const open = useOpen();
  const lines = useMemo(
    () =>
      chart?.lines.map(({ side, values }, i): Line => {
        const isCountry = kind === "country" && side.country !== null;
        return {
          row: isCountry ? side.country! : i,
          name: isCountry ? side.name : side.brief,
          colorHex: colorOf(side.color),
          emblem: isCountry ? <CountryFlag country={countries[side.country!]} /> : null,
          values,
          isPlain: side.country === null,
        };
      }) ?? [],
    [chart, kind, colorOf, countries],
  );
  const rows = useMemo(() => lines.map(({ row }) => row), [lines]);
  if (!chart || chart.dates.length < 3 || lines.length === 0) return null;
  return (
    <Section title={TITLE}>
      <LineChart
        at={chart.dates}
        reads="day"
        isSmall
        lines={lines}
        colored={rows}
        kind={kind}
        measure={TITLE}
        // The save does not say who was in a faction earlier.
        about={
          chart.lines.some(({ side }) => side.country === null) ? "Current members" : undefined
        }
        form="count"
        onOpen={(row) => {
          const country = kind === "country" ? row : chart.lines[row].side.country;
          if (country !== null) open.country(country);
        }}
      />
    </Section>
  );
}
