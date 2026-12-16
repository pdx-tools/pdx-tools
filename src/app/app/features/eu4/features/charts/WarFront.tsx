import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import type * as echarts from "echarts/core";
import type { CustomSeriesOption, CustomSeriesRenderItemReturn } from "echarts";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import ChevronUpIcon from "@heroicons/react/20/solid/ChevronUpIcon";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { Tooltip } from "@/components/Tooltip";
import { Flag } from "@/features/eu4/components/avatars";
import { abbreviateInt, formatInt, formatShare } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import type { BattleInfo } from "../../worker/module";
import { mapLink, useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import {
  GUTTER_LINE,
  HALF_EDGE,
  ROW,
  forces,
  shipsLost,
  frontColumns,
  frontLayout,
  frontMarks,
} from "./warModel";
import type { Camp, Column, Figures, FrontLayout, FrontRow, Member, WarModel } from "./warModel";

type OnMap = ReturnType<typeof useProvinceOnMap>;
/** An element that a custom series draws */
type Element = Extract<CustomSeriesRenderItemReturn, { type: "group" }>["children"][number];

const widths: Record<Column, number> = {
  participation: 40,
  // Seven figures in the totals' bold, with a gap
  battle: 84,
  attrition: 84,
  ships: 66,
  forts: 34,
  provinces: 56,
};
const labels: Record<Column, string> = {
  participation: "Participation",
  battle: "Battle",
  attrition: "Attrition",
  ships: "Ships lost",
  forts: "Forts",
  provinces: "Provinces",
};
const groups: Partial<Record<Column, string>> = {
  battle: "Men lost",
  attrition: "Men lost",
  provinces: "Peace",
};

const none = <span className="font-normal text-gray-400 dark:text-slate-500">—</span>;

/** A tooltip's list, cut short past a dozen; the map still lights them all */
function TipList({ items }: { items: string[] }) {
  const shown = 12;
  return (
    <ul className="tabular-nums">
      {items.slice(0, shown).map((x, i) => (
        <li key={i}>{x}</li>
      ))}
      {items.length > shown && (
        <li className="text-gray-500 dark:text-slate-400">
          and {formatInt(items.length - shown)} more
        </li>
      )}
    </ul>
  );
}

function ProvinceList({ title, provinces }: { title: string; provinces: Figures["gained"] }) {
  return (
    provinces.length > 0 && (
      <div>
        <div className="font-semibold">{title}</div>
        <TipList items={provinces.map((x) => `${x.name}: ${x.from.name} → ${x.to.name}`)} />
      </div>
    )
  );
}

/** Provinces that changed owner at a peace, which light on the map and are listed, with who, in its tooltip */
export function PeaceProvinces({
  figures: { gained, ceded },
  onMap,
  children,
}: {
  figures: Pick<Figures, "gained" | "ceded">;
  onMap: OnMap;
  children: ReactNode;
}) {
  const ids = [...gained, ...ceded].map((x) => x.province_id);
  return (
    <Tooltip>
      <Tooltip.Trigger {...mapLink(onMap, [...new Set(ids)])}>{children}</Tooltip.Trigger>
      <Tooltip.Content className="flex flex-col gap-2">
        <ProvinceList title="Gained" provinces={gained} />
        <ProvinceList title="Ceded" provinces={ceded} />
      </Tooltip.Content>
    </Tooltip>
  );
}

function FigureCell({
  column,
  figures,
  onMap,
}: {
  column: Column;
  figures: Figures;
  onMap: OnMap;
}) {
  switch (column) {
    case "participation":
      return figures.participation ? formatShare(figures.participation) : none;
    case "battle":
    case "attrition":
    case "ships":
      return figures[column] ? formatInt(figures[column]) : none;
    case "forts": {
      const { forts } = figures;
      if (forts.length === 0) return none;
      return (
        <Tooltip>
          <Tooltip.Trigger {...mapLink(onMap, [...new Set(forts.map((x) => x.provinceId))])}>
            {formatInt(forts.length)}
          </Tooltip.Trigger>
          <Tooltip.Content>
            <TipList
              items={forts.map(
                (x) => `${x.date} ${x.name}: ${x.takenFrom.name} → ${x.takenBy.name}`,
              )}
            />
          </Tooltip.Content>
        </Tooltip>
      );
    }
    case "provinces": {
      const { gained, ceded } = figures;
      if (gained.length + ceded.length === 0) return none;
      const net = gained.length - ceded.length;
      return (
        <PeaceProvinces figures={figures} onMap={onMap}>
          {net > 0 ? "+" : net < 0 ? "−" : ""}
          {formatInt(Math.abs(net))}
        </PeaceProvinces>
      );
    }
  }
}

/** A line of figures in the front's columns, with a rule before the peace */
function FigureRow({
  columns,
  figures,
  onMap,
  total = false,
  className,
}: {
  columns: Column[];
  figures: Figures;
  onMap: OnMap;
  /** A camp's total, whose participation goes without saying */
  total?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx("grid items-center gap-x-1.5 whitespace-nowrap tabular-nums", className)}
      style={{ gridTemplateColumns: template(columns), height: ROW }}
    >
      {columns.map((column) => (
        <span
          key={column}
          className={cx(
            "text-right",
            column === "provinces" &&
              columns.length > 1 &&
              "self-stretch border-l border-gray-300 pl-1.5 leading-7 dark:border-slate-700",
          )}
        >
          {!(total && column === "participation") && (
            <FigureCell column={column} figures={figures} onMap={onMap} />
          )}
        </span>
      ))}
    </div>
  );
}

const template = (columns: Column[]) => columns.map((x) => `${widths[x]}px`).join(" ");

function ColumnHeads({ columns }: { columns: Column[] }) {
  const spans = columns.flatMap((column, i) => {
    const group = groups[column];
    if (!group || groups[columns[i - 1]] === group) return [];
    const end = columns.findLastIndex((x) => groups[x] === group);
    return [{ group, from: i + 1, to: end + 2 }];
  });
  return (
    <div
      className="grid h-full items-end gap-x-1.5 pb-1.5 text-xs whitespace-nowrap text-gray-500 dark:text-slate-400"
      style={{ gridTemplateColumns: template(columns), gridTemplateRows: "auto auto" }}
    >
      {spans.map((x) => (
        <span
          key={x.group}
          className="row-start-1 mb-0.5 border-b border-gray-300 pb-px text-center dark:border-slate-700"
          style={{ gridColumn: `${x.from} / ${x.to}` }}
        >
          {x.group}
        </span>
      ))}
      {columns.map((column, i) => (
        <span
          key={column}
          className="row-start-2 flex min-w-0 justify-end"
          style={{ gridColumn: i + 1 }}
        >
          {labels[column]}
        </span>
      ))}
    </div>
  );
}

/**
 * A member's flag and name, which open its country; its tooltip has its time
 * in the war. A member's row mutes it once it has left the war.
 */
function MemberName({
  member,
  warEnd,
  muted = false,
}: {
  member: Member;
  warEnd: string | undefined;
  muted?: boolean;
}) {
  const { country, joined, exited } = member;
  return (
    <Flag tag={country.tag} name={country.name}>
      <Tooltip>
        <Tooltip.Trigger asChild>
          <Flag.DrawerTrigger className="max-w-full min-w-0 gap-x-1.5 pr-0.5">
            <Flag.Image size="xs" />
            <Flag.CountryName
              className={cx(
                "block truncate",
                member.leader && "font-semibold",
                muted && "text-gray-500 dark:text-slate-400",
              )}
            />
          </Flag.DrawerTrigger>
        </Tooltip.Trigger>
        <Tooltip.Content className="tabular-nums">
          {country.name} ({country.tag}) · {joined} – {exited ?? warEnd ?? "now"}
        </Tooltip.Content>
      </Tooltip>
    </Flag>
  );
}

/** How many battles a camp won, whose provinces light on the map when it can light them */
function WonCount({
  battles,
  label,
  onMap,
}: {
  battles: BattleInfo[];
  label: string;
  onMap?: OnMap;
}) {
  const provinces = [...new Set(battles.map((x) => x.location))];
  return (
    <span>
      {battles.length === 0 ? (
        "No"
      ) : !onMap ? (
        formatInt(battles.length)
      ) : (
        <button type="button" {...mapLink(onMap, provinces)}>
          {formatInt(battles.length)}
        </button>
      )}{" "}
      {label}
    </span>
  );
}

/**
 * The war as two camps across a front: each camp's members, with their time
 * in the war on the shared time axis and their figures beside it, and the
 * battles at the front between the camps.
 */
export function WarFront({ model }: { model: WarModel }) {
  const [expanded, setExpanded] = useState({ attackers: false, defenders: false });
  const layout = useMemo(() => frontLayout(model, expanded), [model, expanded]);
  const columns = frontColumns([model.attackers, model.defenders]);
  // The counts' own user of the highlight; the chart has another
  const onMap = useProvinceOnMap();

  const landWon = ({ landWon: won }: Camp) => {
    const one = won.length === 1;
    const label =
      model.navalBattles.length > 0
        ? one
          ? "win on land"
          : "wins on land"
        : one
          ? "battle won"
          : "battles won";
    return <WonCount battles={won} onMap={onMap} label={label} />;
  };
  const seaWon = ({ seaWon: won }: Camp) => (
    // The map can't light a sea zone
    <WonCount battles={won} label={won.length === 1 ? "win at sea" : "wins at sea"} />
  );

  // Expanding by keyboard reveals members far above the toggle, so focus goes to the first of them
  const front = useRef<HTMLDivElement>(null);
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (revealed.current === null) return;
    front.current
      ?.querySelector<HTMLElement>(`[data-member="${revealed.current}"] button`)
      ?.focus();
    revealed.current = null;
  }, [expanded]);

  const toggle = (camp: Camp, open: boolean, label: ReactNode, reveals?: string) => (
    <button
      type="button"
      aria-expanded={open}
      className="-mx-1.5 flex h-6 items-center gap-1.5 rounded px-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
      onClick={(event) => {
        setExpanded((x) => ({ ...x, [camp.attacking ? "attackers" : "defenders"]: !open }));
        // A click by pointer has a count; the keyboard's has none
        revealed.current = event.detail === 0 ? (reveals ?? null) : null;
      }}
    >
      {open ? <ChevronUpIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />}
      {label}
    </button>
  );

  const name = (row: FrontRow): ReactNode => {
    switch (row.kind) {
      case "head":
      case "front":
        return null;
      case "camp":
        switch (row.row.kind) {
          case "member":
            return (
              <MemberName
                member={row.row.member}
                warEnd={model.war.endDate}
                muted={row.row.member.left}
              />
            );
          case "others":
            return toggle(
              row.camp,
              false,
              `${formatInt(row.row.members.length)} others`,
              row.row.members[0].country.tag,
            );
          case "collapse":
            return toggle(row.camp, true, "Collapse");
        }
        break;
      case "sea":
        return <div className="text-xs text-gray-500 dark:text-slate-400">{seaWon(row.camp)}</div>;
      case "half": {
        const { camp } = row;
        const label = (
          <div className="flex min-w-0 items-center font-semibold" style={{ height: ROW }}>
            {camp.single ? (
              <MemberName member={camp.single} warEnd={model.war.endDate} />
            ) : camp.attacking ? (
              "Attackers"
            ) : (
              "Defenders"
            )}
          </div>
        );
        const won = layout.gutter.map((kind) => (
          <div key={kind} className="flex items-center" style={{ height: GUTTER_LINE }}>
            {kind === "land" ? landWon(camp) : seaWon(camp)}
          </div>
        ));
        return (
          <div className={cx("flex h-full flex-col text-sm", camp.attacking && "justify-end")}>
            {camp.attacking ? won : label}
            {camp.attacking ? label : won}
          </div>
        );
      }
    }
  };

  const figures = (row: FrontRow): ReactNode => {
    switch (row.kind) {
      case "head":
        return <ColumnHeads columns={columns} />;
      case "camp":
        return (
          row.row.kind !== "collapse" && (
            <FigureRow
              columns={columns}
              onMap={onMap}
              figures={row.row.kind === "member" ? row.row.member.figures : row.row.figures}
              className={cx(row.row.kind === "others" && "text-gray-500 dark:text-slate-400")}
            />
          )
        );
      case "half":
        return (
          <div className={cx("flex h-full flex-col", row.camp.attacking && "justify-end")}>
            <FigureRow
              columns={columns}
              onMap={onMap}
              figures={row.camp.total}
              total
              className="font-semibold"
            />
          </div>
        );
      default:
        return null;
    }
  };

  // A row's key stays with the camp's toggle as it moves, so it keeps focus
  const key = (row: FrontRow, i: number) =>
    row.kind === "camp"
      ? row.row.kind === "member"
        ? `member-${row.row.member.country.tag}`
        : `toggle-${row.camp.attacking}`
      : `${row.kind}-${i}`;

  return (
    // The timeline keeps room on a narrow screen, where the sheet scrolls across
    <div
      ref={front}
      className={cx(
        "grid gap-x-3",
        layout.chart ? "grid-cols-[128px_minmax(240px,1fr)_auto]" : "grid-cols-[128px_auto]",
      )}
    >
      <div className="min-w-0 text-sm">
        {layout.rows.map((row, i) => (
          <div
            key={key(row, i)}
            className="flex min-w-0 items-center"
            style={{ height: row.h }}
            data-member={
              row.kind === "camp" && row.row.kind === "member"
                ? row.row.member.country.tag
                : undefined
            }
          >
            {name(row)}
          </div>
        ))}
      </div>
      {layout.chart && (
        <div className="relative">
          <FrontChart model={model} layout={layout} />
        </div>
      )}
      <div>
        {layout.rows.map((row, i) => (
          <div key={key(row, i)} style={{ height: row.h }}>
            {figures(row)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The smallest 1, 2, 3, 4, 5, 6 or 8 × 10ⁿ at or above x */
function niceCeil(x: number) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, x)));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((f) => f * magnitude).find((v) => v >= x) ?? x;
}

/**
 * Every mark of the front in one chart: the members' lanes and forts, the
 * land battles' men lost and the naval battles' ships lost, and the years.
 * Its y axis is in pixels from the top of the front, from the same row
 * table as the names and figures beside it, so nothing is measured.
 */
function FrontChart({ model, layout }: { model: WarModel; layout: FrontLayout }) {
  // Its own user of the highlight, so it lets go of only the chart's provinces
  const onMap = useProvinceOnMap();
  const isDark = isDarkMode();
  const top = layout.head.y + layout.head.h;
  const marks = useMemo(() => frontMarks(layout), [layout]);

  // The chart's handlers outlive a render, so they read the latest highlight through a ref
  const latest = useRef(onMap);
  useEffect(() => {
    latest.current = onMap;
  });

  const option = useMemo((): EChartsOption => {
    const { war, end } = model;
    const { height, front, halves, seaBands, land, sea } = layout;
    const ongoing = !war.endDate;
    const ink = isDark ? "#94a3b8" : "#6b7280";
    const line = isDark ? "#334155" : "#d1d5db";
    const faint = isDark ? "rgba(148,163,184,0.25)" : "rgba(107,114,128,0.25)";
    const surface = isDark ? "#0f172a" : "#fff";
    const seaFill = isDark ? "rgba(148,163,184,0.07)" : "rgba(100,116,139,0.07)";
    const font = (size: number) => `${size}px "Public Sans", system-ui, sans-serif`;
    const start = Date.parse(war.startDate);
    const stop = Date.parse(end);

    // A band's baseline is its edge nearest the axis; marks grow away from it
    const band = (row: Extract<FrontRow, { kind: "half" | "sea" }>) => {
      const { attacking } = row.camp;
      return {
        base: attacking ? row.y + row.h : row.y,
        dir: attacking ? -1 : 1,
        reach: row.h - (row.kind === "sea" ? 8 : HALF_EDGE),
        top: row.y,
        h: row.h,
      };
    };
    type Band = ReturnType<typeof band>;
    const landBands = { attacking: band(halves.attacking), defending: band(halves.defending) };
    const seaPair = seaBands && {
      attacking: band(seaBands.attacking),
      defending: band(seaBands.defending),
    };
    const landPeak = niceCeil(
      Math.max(1, ...land.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );
    const seaPeak = niceCeil(
      Math.max(1, ...sea.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );
    const scales = [
      ...(land.length > 0 ? [landBands.attacking, landBands.defending] : []).map((b) => ({
        b,
        label: abbreviateInt(landPeak),
        tinted: false,
      })),
      ...(seaPair ? [seaPair.attacking, seaPair.defending] : []).map((b) => ({
        b,
        label: `${abbreviateInt(seaPeak)} ships`,
        tinted: true,
      })),
    ];

    const tipSide = (side: BattleInfo["attacker"], color: string, naval: boolean) =>
      `<div style="display:flex;justify-content:space-between;gap:16px">` +
      `<span><span style="color:${color}">●</span> ${escapeEChartsHtml(side.country.name)}</span>` +
      `<span>${naval ? shipsLost(side.losses) : `${side.losses ? "−" : ""}${formatInt(side.losses)} of ${formatInt(forces(side))}`}</span></div>`;
    const battleTip = (x: BattleInfo, naval: boolean) => {
      const victor = (x.attackerWon ? x.attacker : x.defender).country.name;
      return (
        `<div><b>${escapeEChartsHtml(x.name)}</b> ${x.date}</div>` +
        `<div style="opacity:0.75;margin-bottom:4px">${naval ? "Naval battle · " : ""}${escapeEChartsHtml(victor)} won</div>` +
        tipSide(x.attacker, divergingPoles.warm, naval) +
        tipSide(x.defender, divergingPoles.cool, naval)
      );
    };
    // A day's battles, one after another
    const battlesTip = (battles: BattleInfo[], naval: boolean) =>
      battles.map((x) => battleTip(x, naval)).join(`<div style="height:8px"></div>`);
    const dayOf = (battles: BattleInfo[]) => ({
      value: [Date.parse(battles[0].date)],
      provinces: [...new Set(battles.map((x) => x.location))],
    });
    const most = (battles: BattleInfo[], side: "attacker" | "defender") =>
      Math.max(...battles.map((x) => x[side].losses));
    const dataIndex = (params: unknown) => (params as { dataIndex: number }).dataIndex;
    const color = (attacking: boolean) => (attacking ? divergingPoles.warm : divergingPoles.cool);
    const clear = "rgba(0,0,0,0)";

    const seaSeries = (bands: { attacking: Band; defending: Band }): CustomSeriesOption => ({
      // Ships lost in each day's naval battles: a quieter mark for another unit, on its own scale
      type: "custom",
      clip: false,
      z: 4,
      data: marks.sea.map(dayOf),
      encode: { x: 0 },
      renderItem: (params, api) => {
        const coord = (x: number[]) => api.coord(x);
        const { attacking: ba, defending: bd } = bands;
        const battles = marks.sea[params.dataIndex];
        const x = coord([Date.parse(battles[0].date), 0])[0];
        const Y = (v: number) => coord([start, v])[1];
        const mark = (b: Band, ships: number, fill: string) => {
          if (!ships) return [];
          const y0 = Y(b.base);
          const y1 = y0 + b.dir * (ships / seaPeak) * b.reach;
          return [
            {
              type: "line" as const,
              shape: { x1: x, y1: y0, x2: x, y2: y1 },
              style: { stroke: fill, lineWidth: 1, opacity: 0.7 },
            },
            {
              type: "circle" as const,
              shape: { cx: x, cy: y1, r: 2 },
              style: { fill, opacity: 0.85 },
            },
          ];
        };
        return {
          type: "group",
          children: [
            {
              type: "rect",
              shape: { x: x - 4, y: Y(ba.top), width: 8, height: ba.h },
              style: { fill: clear },
            },
            {
              type: "rect",
              shape: { x: x - 4, y: Y(bd.top), width: 8, height: bd.h },
              style: { fill: clear },
            },
            ...mark(ba, most(battles, "attacker"), divergingPoles.warm),
            ...mark(bd, most(battles, "defender"), divergingPoles.cool),
          ],
        };
      },
      tooltip: { formatter: (params) => battlesTip(marks.sea[dataIndex(params)], true) },
    });

    return {
      animation: false,
      useUTC: true,
      // The bands' scales are labelled in the right margin, clear of every mark
      grid: { left: 8, right: scales.length > 0 ? 66 : 8, top: 0, bottom: 0 },
      tooltip: {
        trigger: "item",
        // Above the sheet, so neither its header nor its scrolling body cuts it off
        appendTo: "body",
        backgroundColor: isDark ? "#1e293b" : "#fff",
        borderColor: isDark ? "#334155" : "#e5e7eb",
        textStyle: { color: isDark ? "#e2e8f0" : "#111827", fontSize: 12 },
      },
      xAxis: {
        type: "time",
        min: start,
        max: stop,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: false },
        // On the front's lower edge, so the cursor's date covers the years there
        position: "top",
        offset: -(front.y + front.h - top),
        // A cursor through every lane: who was still in the war, and when?
        axisPointer: {
          show: true,
          type: "line",
          snap: false,
          triggerTooltip: false,
          label: {
            show: true,
            margin: 3,
            padding: [3, 4],
            fontSize: 11,
            color: isDark ? "#e2e8f0" : "#111827",
            backgroundColor: isDark ? "#1e293b" : "#f3f4f6",
            formatter: ({ value }) => new Date(Number(value)).toISOString().slice(0, 10),
          },
          lineStyle: { color: ink, width: 1, type: [3, 3] },
        },
      },
      yAxis: {
        type: "value",
        inverse: true,
        min: top,
        max: height,
        show: false,
      },
      series: [
        {
          // The axis and its years, the sea bands' tint and every band's scale
          type: "custom",
          silent: true,
          clip: false,
          data: [[start, front.y]],
          renderItem: (_params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const X = (t: number) => coord([t, 0])[0];
            const Y = (v: number) => coord([start, v])[1];
            const [x0, x1] = [X(start), X(stop)];
            const [ya, yb] = [Y(front.y), Y(front.y + front.h)];
            const hline = (yy: number, stroke = line) => ({
              type: "line" as const,
              shape: { x1: x0, y1: yy, x2: x1, y2: yy },
              style: { stroke, lineWidth: 1 },
            });
            const children: Element[] = [hline(ya), hline(yb)];
            // Whole years at least 44px apart and clear of both edges, or
            // in a short war, months, so the axis has two anchors
            const perMonth = (x1 - x0) / ((stop - start) / 2629800000);
            const ticks = (months: number) => {
              const from = new Date(start);
              const at: [number, string][] = [];
              // Months since year 0, the first after the start that the step divides
              let month = from.getUTCFullYear() * 12 + from.getUTCMonth() + 1;
              for (month = Math.ceil(month / months) * months; ; month += months) {
                const t = Date.UTC(Math.floor(month / 12), month % 12, 1);
                if (t >= stop) break;
                const x = X(t);
                const label =
                  month % 12 === 0
                    ? String(Math.floor(month / 12))
                    : new Date(t).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
                if (x > x0 + 16 && x < x1 - 16) at.push([x, label]);
              }
              return at;
            };
            const steps = [12, 24, 60, 120, 240, 600, 1200];
            const years = ticks(steps.find((s) => s * perMonth >= 44) ?? 1200);
            const months = [1, 2, 3, 6].find((s) => s * perMonth >= 44);
            const labels = years.length >= 2 || !months ? years : ticks(months);
            for (const [x, text] of labels) {
              children.push({
                type: "text",
                x,
                y: (ya + yb) / 2,
                style: {
                  text,
                  fill: ink,
                  font: font(12),
                  align: "center",
                  verticalAlign: "middle",
                },
              });
            }
            for (const { b, label, tinted } of scales) {
              if (tinted) {
                children.unshift(
                  {
                    type: "rect",
                    shape: { x: x0, y: Y(b.top), width: x1 - x0, height: b.h },
                    style: { fill: seaFill },
                  },
                  hline(Y(b.base)),
                );
              }
              const yy = Y(b.base + b.dir * b.reach);
              children.push(hline(yy, faint), {
                type: "text",
                x: x1 + 6,
                y: yy,
                style: {
                  text: label,
                  fill: ink,
                  font: font(11),
                  align: "left",
                  verticalAlign: "middle",
                },
              });
            }
            return { type: "group", children };
          },
        },
        {
          // Each member's time in the war: a span with caps, open while it still
          // fights, and faint once it has left a war that went on
          type: "custom",
          silent: true,
          clip: false,
          data: marks.lanes.map((x) => [
            Date.parse(x.member.joined),
            Date.parse(x.member.exited ?? end),
            x.y,
          ]),
          encode: { x: [0, 1], y: 2 },
          renderItem: (params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const lane = marks.lanes[params.dataIndex];
            const value = [0, 1, 2].map((i) => api.value(i) as number);
            const [x1, y] = coord([value[0], value[2]]);
            const [x2] = coord([value[1], value[2]]);
            const stroke = color(lane.attacking);
            const opacity = lane.member.left ? 0.4 : 1;
            const cap = (x: number) => ({
              type: "line" as const,
              shape: { x1: x, y1: y - 5, x2: x, y2: y + 5 },
              style: { stroke, lineWidth: 2, opacity },
            });
            return {
              type: "group",
              children: [
                {
                  type: "line",
                  shape: { x1, y1: y, x2, y2: y },
                  style: { stroke, lineWidth: 1.5, opacity: 0.9 * opacity },
                },
                cap(x1),
                ...(lane.member.exited || !ongoing ? [cap(x2)] : []),
              ],
            };
          },
        },
        {
          // The forts that a row took on a day, on its lane
          type: "scatter",
          clip: false,
          symbol: "diamond",
          symbolSize: 10,
          z: 3,
          data: marks.forts.map((x) => ({
            value: [Date.parse(x.date), x.y],
            provinces: [...new Set(x.falls.map((fall) => fall.provinceId))],
            itemStyle: { color: color(x.attacking), borderColor: surface, borderWidth: 1 },
          })),
          tooltip: {
            formatter: (params) => {
              const { date, falls } = marks.forts[dataIndex(params)];
              const fallen = falls.map(
                (fall) =>
                  `<div><b>${escapeEChartsHtml(fall.name)}</b>: ` +
                  `${escapeEChartsHtml(fall.takenFrom.name)} → ${escapeEChartsHtml(fall.takenBy.name)}</div>`,
              );
              return `<div style="margin-bottom:4px">${date}</div>${fallen.join("")}`;
            },
          },
        },
        {
          // Men lost in each day's land battles, away from the axis on each camp's side
          type: "custom",
          clip: false,
          data: marks.land.map(dayOf),
          encode: { x: 0 },
          renderItem: (params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const { attacking: ba, defending: bd } = landBands;
            const battles = marks.land[params.dataIndex];
            const x = coord([Date.parse(battles[0].date), 0])[0];
            const Y = (v: number) => coord([start, v])[1];
            const ha = (most(battles, "attacker") / landPeak) * ba.reach;
            const hd = (most(battles, "defender") / landPeak) * bd.reach;
            const top = Y(ba.base - ba.reach);
            return {
              type: "group",
              children: [
                {
                  type: "rect",
                  shape: { x: x - 5, y: top, width: 10, height: Y(bd.base + bd.reach) - top },
                  style: { fill: clear },
                },
                {
                  type: "rect",
                  shape: { x: x - 2, y: Y(ba.base) - ha, width: 4, height: ha, r: [2, 2, 0, 0] },
                  style: { fill: divergingPoles.warm },
                },
                {
                  type: "rect",
                  shape: { x: x - 2, y: Y(bd.base), width: 4, height: hd, r: [0, 0, 2, 2] },
                  style: { fill: divergingPoles.cool },
                },
              ],
            };
          },
          tooltip: { formatter: (params) => battlesTip(marks.land[dataIndex(params)], false) },
        },
        ...(seaPair ? [seaSeries(seaPair)] : []),
      ],
    };
  }, [model, layout, top, marks, isDark]);

  // Forts and battles carry their provinces, to light and go to on the map
  const onInit = (chart: echarts.ECharts) => {
    const provinces = (e: unknown) =>
      (e as { data?: { provinces?: number[] } }).data?.provinces ?? null;
    chart.on("mouseover", (e) => latest.current.hover(provinces(e)));
    chart.on("mouseout", () => latest.current.hover(null));
    chart.on("click", (e) => {
      const lit = provinces(e);
      if (lit) latest.current.go(lit);
    });
  };

  return (
    <EChart
      option={option}
      onInit={onInit}
      className="absolute inset-x-0"
      style={{ top, height: layout.height - top }}
    />
  );
}
