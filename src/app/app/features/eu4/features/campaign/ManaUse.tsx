import { useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import type * as echarts from "echarts/core";
import { cx } from "class-variance-authority";
import { EChart } from "@/components/viz/EChart";
import type { EChartsOption } from "@/components/viz/EChart";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { useCampaignSheet } from "@/features/eu4/store";
import { dateFromDayNumber, dayNumber, formatLongDate } from "@/features/timeline/date";
import { formatInt } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import type { CountryTag } from "@/wasm/wasm_eu4";
import type { CampaignFigure } from "./figures";
import { HistoryHeader } from "./HistoryHeader";
import { PendingMarks } from "./HistoryOverlay";
import type { AxisMarks } from "./HistoryOverlay";
import { palettes, plotMap, sessionBand } from "./historyOption";
import { timeTicks } from "./timeTicks";
import {
  MANA_USES,
  baselineOf,
  chosenTypes,
  percent,
  shares,
  signed,
  emptyText,
  notCarried,
  notCarriedText,
  typesText,
  manaUseColors,
  sinceHead,
  useFullName,
  useName,
} from "./mana";
import type { ManaView } from "./mana";
import { ManaViewRow } from "./ManaControls";
import { alignColumns, lineageKey, nameOf, unclearTags } from "./model";
import { findKey, knownSpan, valueScale } from "./history";
import { useCampaignQuery } from "./queries";
import type { Eu4Campaign } from "./useEu4Campaign";
import { useWatchStart } from "./useWatchStart";
import { selectSave, useCountryNames, useFocus } from "./view";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";

/** One country's spend by use at each read save. */
type UseLine = {
  key: string;
  name: string;
  played: boolean;
  /** Per column: the spend by use, or null where the save does not carry the country. */
  values: (number[] | null)[];
};

/** By use, with the figures of the chart's countries. */
export function ManaUseView({
  campaign,
  selection,
  figure,
  tags,
  foot,
}: {
  campaign: Eu4Campaign;
  selection: AnalysisSelection;
  figure: CampaignFigure;
  /** The chart's countries. */
  tags: readonly CountryTag[];
  /** The sheet's foot, with a note on the countries that have no mana figures. */
  foot: (
    notCarried: { text: string; count: number } | null,
    unclear: readonly string[],
  ) => React.ReactNode;
}) {
  const names = useCountryNames();
  // A toggle keeps the figure on screen until the answers of the new view.
  const view = useDeferredValue(useCampaignSheet().mana);
  const {
    result: { uses: result },
    snapshotIds,
  } = useCampaignQuery(selection, {
    uses: { kind: "manaUses", tags: [...tags], types: chosenTypes(view) },
  });
  const { columns, lines, missing, unclear, spentNothing } = useMemo(() => {
    const { columns, at } = alignColumns(snapshotIds, campaign.saves, campaign.waiting);
    const lines: UseLine[] = result.flatMap((x) => {
      const values = at.map((i) => x.values[i] ?? null);
      if (!values.some((uses) => uses && uses.some((v) => v > 0))) return [];
      const held = x.lineage.tags;
      return [
        {
          key: lineageKey(x.lineage),
          name: nameOf(names, held[held.length - 1].tag),
          played: x.played,
          values,
        },
      ];
    });
    // The chart's countries that no save carries mana for.
    const missing = notCarried(result, tags);
    // A tag whose holders cannot be told apart has no values, so it is named apart.
    const unclear = unclearTags(result);
    // Carried, with nothing spent on the types.
    const spentNothing = !!result.length && !lines.length && !unclear.length;
    return { columns, lines, missing, unclear, spentNothing };
  }, [result, snapshotIds, campaign.saves, campaign.waiting, names, tags]);
  const notes = missing.length
    ? {
        text: notCarriedText(missing.map((tag) => nameOf(names, tag))),
        count: missing.length,
      }
    : null;
  return (
    <ManaUse
      campaign={campaign}
      figure={figure}
      view={view}
      columns={columns}
      lines={lines}
      missing={missing}
      empty={emptyText({ allSpentNothing: spentNothing, view })}
      foot={foot(notes, unclear)}
    />
  );
}

/**
 * By use: where one country's mana went. Its spend since 1444, stacked by
 * use, with a table that gives each use its figures. Without lines, the
 * plot and the table keep their room.
 */
export function ManaUse({
  campaign,
  figure,
  view,
  columns,
  lines,
  missing = [],
  empty,
  foot,
}: {
  campaign: Eu4Campaign;
  figure: CampaignFigure;
  view: ManaView;
  columns: readonly AnalysisSave[];
  lines: readonly UseLine[];
  /** The chart's countries that no save carries mana for. */
  missing?: readonly string[];
  /** What stands in the chart's place when the selected save is read and no save gives a line. */
  empty?: string;
  foot: React.ReactNode;
}) {
  const { playthroughId } = campaign;
  const names = useCountryNames();

  // The subject: the one chosen here, else the followed country, else a played one.
  const focus = useFocus(playthroughId);
  const [chosen, setChosen] = useState<string | null>(null);
  const followed = lines.find((x) => x.key === findKey(lines, focus.subject)) ?? null;
  const subject =
    lines.find((x) => x.key === chosen) ??
    followed ??
    lines.find((x) => x.played) ??
    lines[0] ??
    null;
  // The followed country has no mana figures, so another is shown: say so. A followed
  // key that a tag switch extended still names the tag.
  const subjectKey = focus.subject;
  const followedTag = subjectKey
    ? (missing.find((tag) => findKey([{ key: subjectKey }], tag)) ?? null)
    : null;
  const missingFollowed = !chosen && !followed && followedTag ? nameOf(names, followedTag) : null;

  const selected = campaign.selected ? columns.indexOf(campaign.selected) : -1;
  const waiting = !!campaign.waiting;
  const watchStart = useWatchStart(columns);
  const days = useMemo(() => columns.map((x) => dayNumber(x.date)), [columns]);
  const select = useCallback(
    (column: number) => {
      const save = columns[column];
      if (save && playthroughId) selectSave(playthroughId, save.save.key);
    },
    [columns, playthroughId],
  );
  const selectedSave = columns[selected];
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const hovered = days.findIndex((day) => day === hoveredDay);

  const viewRow = (
    <ManaViewRow
      option="use"
      subject={
        subject || waiting
          ? {
              options: lines.map((x) => ({ key: x.key, name: x.name })),
              value: subject?.key ?? null,
              onChange: setChosen,
            }
          : undefined
      }
    />
  );
  if (selected < 0 || (!subject && !waiting)) {
    return (
      <div className="flex flex-col gap-3">
        {viewRow}
        {empty && <p className="text-sm text-gray-700 dark:text-gray-200">{empty}</p>}
        {foot}
      </div>
    );
  }
  // Pointing at a save shows it in the table, as the stack's values there.
  const values = subject?.values ?? NO_VALUES;
  const at = values[hovered] ? hovered : selected;
  const baseline = baselineOf(at, watchStart);
  const now = values[at];
  const before = baseline ? values[baseline.column] : null;
  const since = now && before ? now.map((x, i) => x - before[i]) : null;
  const total = now ? now.reduce((a, b) => a + b, 0) : null;
  const sinceTotal = since ? since.reduce((a, b) => a + b, 0) : null;
  const b = (text: string) => <strong className="font-semibold">{text}</strong>;
  // Only why another country is shown, or why none is: the table and chart say the rest.
  const instead = missingFollowed && subject && (
    <>
      No mana figures for {b(missingFollowed)}; showing {subject.name}.{" "}
    </>
  );
  const said = subject && !values[selected] && !waiting && (
    <>No mana figures for {b(subject.name)} in this save.</>
  );
  const sentence = (instead || said) && (
    <>
      {instead}
      {said}
    </>
  );
  // The use colors for the sheet's theme.
  const colors = manaUseColors(isDarkMode());
  // The since column names its baseline.
  const sinceText = baseline ? sinceHead(columns, baseline, watchStart) : null;
  const parts = now ? shares(now) : [];

  return (
    <div className="flex flex-col gap-3">
      {viewRow}
      <div
        role="group"
        data-campaign-chart
        tabIndex={0}
        aria-label="Mana by use. Left and right arrows select an earlier or a later save; Home and End the first and the last."
        className="flex flex-col gap-3 rounded-md focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:outline-none"
        onKeyDown={(event) => {
          const key = event.key;
          if (key === "ArrowLeft" || key === "ArrowRight")
            select(
              Math.min(columns.length - 1, Math.max(0, selected + (key === "ArrowLeft" ? -1 : 1))),
            );
          else if (key === "Home" || key === "End") select(key === "Home" ? 0 : columns.length - 1);
          else return;
          event.preventDefault();
        }}
      >
        <HistoryHeader save={selectedSave} waiting={waiting} sentence={sentence} />
        <div className="flex flex-wrap gap-4">
          <UseChart
            values={values}
            days={days}
            axis={knownSpan(campaign.saves)}
            selected={selected}
            waiting={waiting}
            marks={campaign.marks}
            session={watchStart >= 0 ? days[watchStart] : null}
            label={`${[figure.title, subject?.name, formatLongDate(selectedSave.date)].filter(Boolean).join(", ")}`}
            onSelect={select}
            onHover={setHoveredDay}
          />
          <table
            className={cx("min-w-64 grow self-start text-sm tabular-nums", !subject && "invisible")}
          >
            <caption className="sr-only">
              {subject?.name}, {typesText(view)} by use, {formatLongDate(columns[at].date)}
            </caption>
            <thead>
              <tr className="text-xs text-gray-600 dark:text-gray-300">
                <th className="text-left font-normal">
                  {typesText(view)[0].toUpperCase() + typesText(view).slice(1)}
                </th>
                {/* Wide enough for any year and date, so pointing along the chart never reflows. */}
                <th className="min-w-24 text-right font-normal whitespace-nowrap">
                  spent by {columns[at].date.year}
                </th>
                <th className="text-right font-normal">share</th>
                {since && (
                  <th className="min-w-30 text-right font-normal whitespace-nowrap">{sinceText}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {[...MANA_USES].reverse().map((use) => {
                const i = MANA_USES.indexOf(use);
                return (
                  <tr key={use} title={useFullName[use]}>
                    <td className="py-0.5">
                      <span
                        aria-hidden
                        className="mr-2 inline-block size-2.5 rounded-sm"
                        style={{ background: colors[use] }}
                      />
                      {useName[use]}
                    </td>
                    <td className="text-right">{now ? formatInt(now[i]) : ""}</td>
                    <td className="text-right">{now ? percent(parts[i]) : ""}</td>
                    {since && <td className="text-right">{signed(since[i])}</td>}
                  </tr>
                );
              })}
              <tr className="border-t border-solid border-gray-300 font-semibold dark:border-gray-600">
                <td className="py-0.5">Total</td>
                <td className="text-right">{total === null ? "" : formatInt(total)}</td>
                <td />
                {since && sinceTotal !== null && (
                  <td className="text-right">{signed(sinceTotal)}</td>
                )}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      {foot}
    </div>
  );
}

const NO_VALUES: UseLine["values"] = [];

/** The plot's margins: the top leaves room for the hovered date. */
const GRID = { left: 52, right: 12, top: 22, bottom: 28 };
const HEIGHT = 400;

/** The subject's spend since 1444 stacked by use, a dot per save on its total. */
function UseChart({
  values,
  days,
  axis,
  selected,
  waiting,
  marks,
  session,
  label,
  onSelect,
  onHover,
}: {
  values: UseLine["values"];
  days: readonly number[];
  /** The days that the axis spans: every known save, read or not. */
  axis: readonly [number, number];
  selected: number;
  /** The selected save waits for its figures, and the bands pass it by. */
  waiting: boolean;
  marks: AxisMarks;
  /** The day the watched session began, shaded to the last save. */
  session: number | null;
  label: string;
  onSelect: (column: number) => void;
  /** The day of the save under the pointer, as a save that comes in moves the columns. */
  onHover: (day: number | null) => void;
}) {
  const dark = isDarkMode();
  const palette = palettes[dark ? "dark" : "light"];
  const [first, last] = axis;
  const option = useMemo((): EChartsOption => {
    // The plot is at least 320 px wide.
    const band =
      session === null
        ? null
        : sessionBand(session, days[days.length - 1], palette, {
            perPixel: Math.max(1, last - first) / 320,
            left: first,
          });
    // Round years, as the other figures' axes have, as many as fit the narrowest plot.
    const { ticks, label, room } = timeTicks(first, last);
    const every = Math.max(1, Math.ceil((room * ticks.length) / 320));
    const labels = ticks.filter((_, i) => i % every === 0);
    const read = days.flatMap((day, i) => (waiting && i === selected ? [] : [{ day, i }]));
    return {
      animation: false,
      grid: { ...GRID, outerBoundsMode: "none" },
      xAxis: {
        type: "value",
        min: first,
        // One save alone still has a span, so it stands at the left, as in the other figures.
        max: Math.max(last, first + 1),
        axisTick: { customValues: labels },
        axisLabel: { customValues: labels, formatter: label, color: palette.faint, margin: 12 },
        splitLine: { show: false },
      },
      yAxis: {
        // Without a value, there is no scale yet.
        show: values.some(Boolean),
        type: "value",
        min: 0,
        axisLabel: { formatter: (value: number) => formatInt(value), color: palette.faint },
        splitLine: { lineStyle: { color: palette.grid } },
      },
      series: [
        ...MANA_USES.map((use, k) => ({
          type: "line" as const,
          name: useName[use],
          stack: "uses",
          symbol: "none",
          // A save that does not carry the country breaks the bands there.
          connectNulls: false,
          // A thin edge in the ground color keeps neighboring bands apart.
          lineStyle: { width: 2, color: palette.ground },
          areaStyle: { color: manaUseColors(dark)[use], opacity: 0.9 },
          emphasis: { disabled: true },
          data: read.map(({ day, i }) => [day, values[i]?.[k] ?? null]),
          ...(k === 0 && {
            markLine: {
              silent: true,
              symbol: ["none", "none"],
              label: { show: false },
              lineStyle: { color: palette.ink, width: 1, type: "solid" as const },
              data: [{ xAxis: days[selected] }, ...(band ? [band.edge] : [])],
            },
            ...(band && { markArea: band.markArea }),
          }),
        })),
        {
          type: "scatter" as const,
          name: "All uses",
          symbolSize: 5,
          // Over the bands.
          z: 3,
          itemStyle: { color: palette.ink },
          data: read.map(({ day, i }) => {
            const uses = values[i];
            return [day, uses ? uses.reduce((a, b) => a + b, 0) : null];
          }),
        },
      ],
    };
  }, [values, days, first, last, selected, waiting, session, palette, dark]);
  // The chart lives across renders, so a click reads the latest saves.
  const latest = useRef({ days, values, onSelect, onHover });
  useLayoutEffect(() => {
    latest.current = { days, values, onSelect, onHover };
  });
  const [rule, setRule] = useState<{ day: number; x: number; y: number; width: number } | null>(
    null,
  );
  const [width, setWidth] = useState(0);
  const onInit = useCallback((chart: echarts.ECharts) => {
    const zr = chart.getZr();
    // The save with figures nearest the pointer, or -1 off the plot.
    const nearest = (offsetX: number) => {
      const { days, values } = latest.current;
      if (offsetX < GRID.left - 6 || offsetX > chart.getWidth() - GRID.right + 6) return -1;
      // An axis alone converts one coordinate, not a point.
      const day = chart.convertFromPixel({ xAxisIndex: 0 }, offsetX);
      let best = -1;
      days.forEach((x, i) => {
        if (values[i] && (best < 0 || Math.abs(x - day) < Math.abs(days[best] - day))) best = i;
      });
      return best;
    };
    const click = (event: { offsetX: number }) => {
      const best = nearest(event.offsetX);
      if (best >= 0) latest.current.onSelect(best);
    };
    zr.on("click", click);
    // Pointing at a save marks it, and the table shows it.
    let shown: number | null = null;
    const place = () => {
      setWidth(chart.getWidth());
      const { days, values } = latest.current;
      const uses = values[days.findIndex((day) => day === shown)];
      setRule(
        shown !== null && uses
          ? {
              day: shown,
              x: chart.convertToPixel({ xAxisIndex: 0 }, shown),
              y: chart.convertToPixel(
                { yAxisIndex: 0 },
                uses.reduce((a, b) => a + b, 0),
              ),
              width: chart.getWidth(),
            }
          : null,
      );
    };
    const move = (event: { offsetX: number }) => {
      const day = latest.current.days[nearest(event.offsetX)] ?? null;
      if (day === shown) return;
      shown = day;
      place();
      latest.current.onHover(day);
    };
    const out = () => {
      shown = null;
      setRule(null);
      latest.current.onHover(null);
    };
    zr.on("mousemove", move);
    zr.on("globalout", out);
    // A save that comes in can move the scale.
    chart.on("finished", place);
    return () => {
      zr.off("click", click);
      zr.off("mousemove", move);
      zr.off("globalout", out);
      chart.off("finished", place);
    };
  }, []);
  return (
    // On a narrow sheet the plot takes the width and the table stands under it.
    <div role="img" aria-label={label} className="relative min-w-80 grow basis-[32rem]">
      <EChart option={option} onInit={onInit} style={{ height: HEIGHT, width: "100%" }} />
      {width > 0 && (
        <PendingMarks
          marks={marks}
          map={plotMap(
            {
              left: GRID.left,
              top: GRID.top,
              width: width - GRID.left - GRID.right,
              height: HEIGHT - GRID.top - GRID.bottom,
            },
            [first, last],
            valueScale(0, 1, true),
          )}
        />
      )}
      {/* The hovered save, as the other figures mark it: a rule, the date over it, a dot on the total. */}
      {rule && rule.day !== days[selected] && (
        <>
          <svg
            aria-hidden
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          >
            <line
              x1={Math.round(rule.x) + 0.5}
              x2={Math.round(rule.x) + 0.5}
              y1={GRID.top - 4}
              y2={HEIGHT - GRID.bottom}
              stroke={palette.hoverRule}
            />
            <circle
              cx={rule.x}
              cy={rule.y}
              r={3.6}
              fill={palette.ink}
              stroke={palette.ground}
              strokeWidth={1.5}
            />
          </svg>
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 -translate-x-1/2 text-xs font-semibold whitespace-nowrap text-gray-950 tabular-nums dark:text-white"
            style={{
              left: Math.min(Math.max(rule.x, GRID.left + 32), rule.width - GRID.right - 32),
              textShadow: `0 0 2px ${palette.ground}, 0 0 2px ${palette.ground}, 0 0 3px ${palette.ground}`,
            }}
          >
            {formatLongDate(dateFromDayNumber(rule.day))}
          </div>
        </>
      )}
    </div>
  );
}
