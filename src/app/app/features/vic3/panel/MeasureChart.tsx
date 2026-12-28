import { useMemo } from "react";
import { LineChart } from "@/components/panel/LineChart";
import type { Line } from "@/components/panel/LineChart";
import { Say, Section } from "@/components/panel/Panel";
import { useLitRow } from "@/components/panel/set";
import { YearBars } from "@/components/panel/YearBars";
import { useSaveRead } from "@/hooks/useSaveRead";
import { dateFromDayNumber, startOfYear, yearOf } from "@/lib/gameDate";
import { useCamera } from "../camera";
import { steadyRecord } from "../figures";
import { changeForm, MEASURES } from "../measures";
import { useEngine, useIsLive, useSave, useVic3 } from "../store/vic3Store";
import type { Vic3Measure } from "../types";
import { colorOf } from "./names";

interface ChartProps {
  measure: Vic3Measure;
  /** Those with a name in the chart, the largest at the save's date first */
  rows: readonly number[];
  own?: number;
  hasFigures?: boolean;
}

const VALUE = "Value";
const CHANGE = "Yearly change";

/** How a measure of some countries went since the start of the game, or its change in each year */
export function MeasureChart(props: ChartProps) {
  const engine = useEngine();
  const isChange = useVic3(({ view }) => view.isChange);
  const isEmpty = useVic3(({ saveFigures }) =>
    props.rows.every((row) => Number.isNaN(saveFigures[props.measure].now[row])),
  );
  const choice = {
    options: [VALUE, CHANGE],
    value: isChange ? CHANGE : VALUE,
    onChange: (value: string) => engine.change({ isChange: value === CHANGE }),
  };
  const Chart = isChange ? Changes : Values;
  return (
    <Section title={MEASURES[props.measure].label} choice={isEmpty ? undefined : choice}>
      {isEmpty ? <Say>No record</Say> : <Chart {...props} />}
    </Section>
  );
}

/** The country of the page that is open, which a chart does not open again */
const usePicked = () => useVic3(({ view }) => view.pick?.country);

/** The date of the bar, where that is not the save's */
function useMark() {
  const mark = useVic3(({ shown }) => shown.day);
  const isLive = useIsLive();
  return useMemo(() => (isLive ? undefined : dateFromDayNumber(mark)), [isLive, mark]);
}

/** The first chart takes its room while it is read. */
const Room = () => <div data-chart="leads" className="h-[276px]" />;

function Changes({ measure, rows, own }: ChartProps) {
  const save = useSave();
  const loaded = useVic3(({ loaded }) => loaded);
  const { open } = useCamera();
  const mark = useMark();
  const picked = usePicked();
  const { data: years, error } = useSaveRead(loaded, ({ readYears }) => readYears(), []);
  if (error) throw error;
  const bars = useMemo(() => {
    if (!years) return null;
    const { days } = years;
    const ends = days.flatMap((day, i) => (i > 0 && day === startOfYear(yearOf(day)) ? i : []));
    return rows
      .map((row) => ({
        row,
        name: save.countries.shortName[row],
        colorHex: colorOf(save, row),
        isPlain: row === picked,
        changes: ends.map((at) => {
          const value = years.change(measure, row, at);
          return Number.isNaN(value) ? null : value;
        }),
      }))
      .filter(({ changes }) => changes.some((value) => value !== null));
  }, [years, measure, rows, picked, save]);
  const [from, to] = useMemo(
    () => [dateFromDayNumber(save.startDay), dateFromDayNumber(save.day)],
    [save],
  );
  if (!bars) return <Room />;
  if (bars.length === 0) return <Say>No record</Say>;
  return (
    <YearBars
      from={from}
      to={to}
      rows={bars}
      kind="country"
      measure={MEASURES[measure].label}
      form={changeForm(measure)}
      own={own}
      mark={mark}
      onOpen={(row) => open({ kind: "country", row })}
    />
  );
}

function Values({ measure, rows, own, hasFigures }: ChartProps) {
  const save = useSave();
  const queries = useVic3(({ loaded }) => loaded.queries);
  const { open } = useCamera();
  const lit = useLitRow("country");
  const picked = usePicked();
  const { data, error } = useSaveRead(
    queries,
    async (queries) => {
      const lines = await queries.getLines(Uint32Array.from(rows), measure);
      return { measure, rows, at: Array.from(lines.days, dateFromDayNumber), ...lines };
    },
    [measure, rows.join()],
  );
  if (error) throw error;
  // A country that is lit elsewhere has a line for as long. All lines are of the same days.
  const isGuest = lit !== null && data !== undefined && !data.rows.includes(lit);
  const { data: other } = useSaveRead(
    queries,
    async (queries) => {
      if (!isGuest) return null;
      const { values, starts } = await queries.getLines(Uint32Array.of(lit), measure);
      return { row: lit, measure, values: values.subarray(starts[0]) };
    },
    [isGuest, lit, measure],
  );

  const lineOf = useMemo(
    () =>
      (row: number, values: Float64Array): Line => {
        const known = Array.from(values, (value) => (Number.isNaN(value) ? null : value));
        return {
          row,
          name: save.countries.shortName[row],
          colorHex: colorOf(save, row),
          emblem: null,
          values: row === own ? known : steadyRecord(known),
          isPlain: row === picked,
        };
      },
    [save, own, picked],
  );
  const lines = useMemo(() => {
    if (!data) return null;
    const { days, rows, starts, values } = data;
    return rows.map((row, i) =>
      lineOf(row, values.subarray(i * days.length + starts[i], (i + 1) * days.length)),
    );
  }, [data, lineOf]);
  const guest = useMemo(() => {
    const isLit = other && other.row === lit && other.measure === data?.measure;
    return isLit ? lineOf(other.row, other.values) : undefined;
  }, [other, lit, data, lineOf]);
  const mark = useMark();

  if (!data || !lines) return <Room />;
  const { isLog, alone, label } = MEASURES[data.measure];
  // Small countries can all be at 0, which a log scale does not have.
  const hasLog = isLog && lines.some(({ values }) => values.some((value) => (value ?? 0) > 0));
  return (
    <LineChart
      at={data.at}
      reads="month"
      lines={lines}
      colored={data.rows}
      guest={guest}
      kind="country"
      isSmall
      measure={label}
      about={hasLog ? "Log scale" : undefined}
      form={alone}
      scale={hasLog ? "log" : isLog ? "zero" : "fit"}
      own={own}
      hasFigures={hasFigures}
      mark={mark}
      onOpen={(row) => open({ kind: "country", row })}
    />
  );
}
