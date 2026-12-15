import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import type * as echarts from "echarts/core";
import type { CustomSeriesRenderItemReturn } from "echarts";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import ChevronUpIcon from "@heroicons/react/20/solid/ChevronUpIcon";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { Tooltip } from "@/components/Tooltip";
import { Flag } from "@/features/eu4/components/avatars";
import { abbreviateInt, formatInt } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import type { BattleInfo, WarInfo } from "../../worker/module";
import { useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { ROW, frontColumns, frontRows, warCamps } from "./warFront";
import type { Camp, Column, Figures, FrontRow, Member } from "./warFront";

type OnMap = ReturnType<typeof useProvinceOnMap>;
/** An element that a custom series draws */
type Element = Extract<CustomSeriesRenderItemReturn, { type: "group" }>["children"][number];

/** A button's props that light provinces on the map and go to them when pressed. */
export const mapLink = (onMap: OnMap, provinces: number[]) => ({
  className:
    "cursor-pointer underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-sky-600",
  onMouseEnter: () => onMap.hover(provinces),
  onMouseLeave: () => onMap.hover(null),
  onFocus: () => onMap.focus(provinces),
  onBlur: () => onMap.focus(null),
  onClick: () => onMap.go(provinces),
});

const widths: Record<Column, number> = {
  participation: 40,
  battle: 72,
  attrition: 72,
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

const percent = (x: number) => (x > 0 && x < 0.005 ? "<1%" : `${formatInt(x * 100)}%`);
const none = <span className="font-normal text-gray-400 dark:text-slate-500">—</span>;

function ProvinceList({ title, provinces }: { title: string; provinces: Figures["gained"] }) {
  return (
    provinces.length > 0 && (
      <div>
        <div className="font-semibold">{title}</div>
        <ul>
          {provinces.map((x) => (
            <li key={`${x.province_id}-${x.from.tag}`}>{x.name}</li>
          ))}
        </ul>
      </div>
    )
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
      return percent(figures.participation);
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
            <ul>
              {forts.map((x, i) => (
                <li key={i} className="tabular-nums">
                  {x.date} {x.name}: {x.takenFrom.name} → {x.takenBy.name}
                </li>
              ))}
            </ul>
          </Tooltip.Content>
        </Tooltip>
      );
    }
    case "provinces": {
      const { gained, ceded } = figures;
      if (gained.length + ceded.length === 0) return none;
      const net = gained.length - ceded.length;
      const ids = [...gained, ...ceded].map((x) => x.province_id);
      return (
        <Tooltip>
          <Tooltip.Trigger {...mapLink(onMap, [...new Set(ids)])}>
            {net > 0 ? "+" : net < 0 ? "−" : ""}
            {formatInt(Math.abs(net))}
          </Tooltip.Trigger>
          <Tooltip.Content className="flex flex-col gap-2">
            <ProvinceList title="Gained" provinces={gained} />
            <ProvinceList title="Ceded" provinces={ceded} />
          </Tooltip.Content>
        </Tooltip>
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
      className="grid items-end gap-x-1.5 pb-1.5 text-xs whitespace-nowrap text-gray-500 dark:text-slate-400"
      style={{ gridTemplateColumns: template(columns), gridTemplateRows: "auto auto", height: 40 }}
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

/** A member's flag and name, which open its country; its tooltip has its time in the war */
function MemberName({ member, warEnd }: { member: Member; warEnd: string | undefined }) {
  const { country, joined, exited } = member;
  return (
    <Flag tag={country.tag} name={country.name}>
      <Tooltip>
        <Tooltip.Trigger asChild>
          <Flag.DrawerTrigger className="max-w-full min-w-0 gap-x-1.5 pr-0.5">
            <Flag.Image size="xs" />
            <Flag.CountryName className={cx("block truncate", member.leader && "font-semibold")} />
          </Flag.DrawerTrigger>
        </Tooltip.Trigger>
        <Tooltip.Content className="tabular-nums">
          {country.name} ({country.tag}) · {joined} – {exited ?? warEnd ?? "now"}
        </Tooltip.Content>
      </Tooltip>
    </Flag>
  );
}

function WonCount({
  battles,
  text,
  onMap,
}: {
  battles: BattleInfo[];
  text: (count: ReactNode) => ReactNode;
  onMap: OnMap;
}) {
  if (battles.length === 0) return text(null);
  const provinces = [...new Set(battles.map((x) => x.location))];
  return text(
    <button type="button" {...mapLink(onMap, provinces)}>
      {formatInt(battles.length)}
    </button>,
  );
}

/**
 * The war as two camps across a front: each camp's members, with their time
 * in the war on the shared time axis and their figures beside it, and the
 * battles at the front between the camps.
 */
export function WarFront({ war, end }: { war: WarInfo; end: string }) {
  const [expanded, setExpanded] = useState({ attackers: false, defenders: false });
  const { landBattles, navalBattles, attackers, defenders } = useMemo(
    () => warCamps(war, expanded),
    [war, expanded],
  );
  const landCharted = landBattles.length >= 3;
  const seaCharted = navalBattles.length >= 3;
  const naval = navalBattles.length > 0;
  const gutterLines = +(landBattles.length > 0) + +(naval && !seaCharted);
  const layout = useMemo(
    () => frontRows(attackers, defenders, { land: landCharted, sea: seaCharted, gutterLines }),
    [attackers, defenders, landCharted, seaCharted, gutterLines],
  );
  const columns = frontColumns([attackers, defenders]);
  // The counts' own user of the highlight; the chart has another
  const onMap = useProvinceOnMap();

  const landWon = (camp: Camp) => (
    <WonCount
      battles={camp.landWon}
      onMap={onMap}
      text={(n) =>
        naval ? (
          <>{n ?? "None"} won on land</>
        ) : (
          <>
            {n ?? "No"} {camp.landWon.length === 1 ? "battle" : "battles"} won
          </>
        )
      }
    />
  );
  const seaWon = (camp: Camp) => (
    <WonCount battles={camp.seaWon} onMap={onMap} text={(n) => <>{n ?? "None"} won at sea</>} />
  );

  const toggle = (camp: Camp, open: boolean, label: ReactNode) => (
    <button
      type="button"
      aria-expanded={open}
      className="-mx-1.5 flex h-6 items-center gap-1.5 rounded px-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
      onClick={() =>
        setExpanded((x) => ({ ...x, [camp.attacking ? "attackers" : "defenders"]: !open }))
      }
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
            return <MemberName member={row.row.member} warEnd={war.endDate} />;
          case "others":
            return toggle(row.camp, false, `${formatInt(row.row.members.length)} others`);
          case "collapse":
            return toggle(row.camp, true, "Collapse");
        }
        break;
      case "sea":
        return (
          <span className="text-xs text-gray-500 dark:text-slate-400">{seaWon(row.camp)}</span>
        );
      case "half": {
        const { camp } = row;
        const label = (
          <div className="flex min-w-0 items-center font-semibold" style={{ height: ROW }}>
            {camp.single ? (
              <MemberName member={camp.single} warEnd={war.endDate} />
            ) : camp.attacking ? (
              "Attackers"
            ) : (
              "Defenders"
            )}
          </div>
        );
        const won = (
          <>
            {landBattles.length > 0 && (
              <div className="flex h-[22px] items-center">
                <span>{landWon(camp)}</span>
              </div>
            )}
            {naval && !seaCharted && (
              <div className="flex h-[22px] items-center">
                <span>{seaWon(camp)}</span>
              </div>
            )}
          </>
        );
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
    <div className="grid grid-cols-[128px_minmax(0,1fr)_auto] gap-x-3">
      <div className="min-w-0 text-sm">
        {layout.rows.map((row, i) => (
          <div key={key(row, i)} className="flex min-w-0 items-center" style={{ height: row.h }}>
            {name(row)}
          </div>
        ))}
      </div>
      <div className="relative">
        {!layout.bare && (
          <FrontChart
            war={war}
            end={end}
            rows={layout.rows}
            height={layout.height}
            land={landCharted ? landBattles : []}
            sea={seaCharted ? navalBattles : []}
          />
        )}
      </div>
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

const units = (x: BattleInfo["attacker"], naval: boolean) =>
  naval
    ? x.heavy_ship + x.light_ship + x.galley + x.transport
    : x.infantry + x.cavalry + x.artillery;

/**
 * Every mark of the front in one chart: the members' lanes and forts, the
 * land battles' men lost and the naval battles' ships lost, and the years.
 * Its y axis is in pixels from the top of the front row, from the same row
 * table as the names and figures beside it, so nothing is measured.
 */
function FrontChart({
  war,
  end,
  rows,
  height,
  land,
  sea,
}: {
  war: WarInfo;
  end: string;
  rows: FrontRow[];
  height: number;
  land: BattleInfo[];
  sea: BattleInfo[];
}) {
  // Its own user of the highlight, so it lets go of only the chart's provinces
  const onMap = useProvinceOnMap();
  const isDark = isDarkMode();
  const head = rows[0].h;
  const front = rows.find((x) => x.kind === "front") ?? rows[0];

  const marks = useMemo(() => {
    const y = (row: FrontRow) => row.y + row.h / 2 - front.y;
    const ongoing = !war.endDate;
    const lanes = rows.flatMap((row) =>
      row.kind === "camp" && row.row.kind === "member"
        ? [{ row, member: row.row.member, y: y(row) }]
        : [],
    );
    const forts = rows.flatMap((row) => {
      if (row.kind !== "camp" || row.row.kind === "collapse") return [];
      const falls =
        row.row.kind === "member" ? row.row.member.figures.forts : row.row.figures.forts;
      return falls.map((fall) => ({ fall, y: y(row), attacking: row.camp.attacking }));
    });
    return { lanes, forts, ongoing };
  }, [rows, front, war]);

  // The chart's handlers outlive a render, so they read the latest marks through a ref
  const latest = useRef({ marks, land, sea, onMap });
  useEffect(() => {
    latest.current = { marks, land, sea, onMap };
  });

  const option = useMemo((): EChartsOption => {
    const ink = isDark ? "#94a3b8" : "#6b7280";
    const line = isDark ? "#334155" : "#d1d5db";
    const faint = isDark ? "rgba(148,163,184,0.25)" : "rgba(107,114,128,0.25)";
    const surface = isDark ? "#0f172a" : "#fff";
    const seaFill = isDark ? "rgba(148,163,184,0.07)" : "rgba(100,116,139,0.07)";
    const font = (size: number) => `${size}px "Public Sans", system-ui, sans-serif`;
    const start = Date.parse(war.startDate);
    const stop = Date.parse(end);
    const toY = (py: number) => py - front.y;
    const frontH = front.h;

    // A band's baseline is its edge nearest the axis; marks grow away from it
    const band = (kind: "half" | "sea", attacking: boolean) => {
      const row = rows.find(
        (x) =>
          (x.kind === "half" || x.kind === "sea") &&
          x.kind === kind &&
          x.camp.attacking === attacking,
      );
      if (!row) return null;
      const reach = row.h - (kind === "sea" ? 10 : 14);
      return {
        base: toY(attacking ? row.y + row.h : row.y),
        dir: attacking ? -1 : 1,
        reach,
        top: toY(row.y),
        h: row.h,
      };
    };
    const bands = {
      land: land.length > 0 ? [band("half", true), band("half", false)] : [],
      sea: sea.length > 0 ? [band("sea", true), band("sea", false)] : [],
    };
    const landPeak = niceCeil(
      Math.max(1, ...land.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );
    const seaPeak = niceCeil(
      Math.max(1, ...sea.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );

    const tipSide = (side: BattleInfo["attacker"], color: string, naval: boolean) =>
      `<div style="display:flex;justify-content:space-between;gap:16px">` +
      `<span><span style="color:${color}">●</span> ${escapeEChartsHtml(side.country.name)}</span>` +
      `<span>${side.losses ? "−" : ""}${formatInt(side.losses)} of ${formatInt(units(side, naval))}${naval ? " ships" : ""}</span></div>`;
    const battleTip = (x: BattleInfo, naval: boolean) => {
      const victor = (x.attackerWon ? x.attacker : x.defender).country.name;
      return (
        `<div><b>${escapeEChartsHtml(x.name)}</b> ${x.date}</div>` +
        `<div style="opacity:0.75;margin-bottom:4px">${naval ? "Naval battle · " : ""}${escapeEChartsHtml(victor)} won</div>` +
        tipSide(x.attacker, divergingPoles.warm, naval) +
        tipSide(x.defender, divergingPoles.cool, naval)
      );
    };
    const color = (attacking: boolean) => (attacking ? divergingPoles.warm : divergingPoles.cool);
    const clear = "rgba(0,0,0,0)";

    return {
      animation: false,
      useUTC: true,
      grid: { left: 8, right: 8, top: 0, bottom: 0 },
      tooltip: {
        trigger: "item",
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
        // A cursor through every lane: who was still in the war at this battle?
        axisPointer: {
          show: true,
          type: "line",
          snap: false,
          triggerTooltip: false,
          label: { show: false },
          lineStyle: { color: ink, width: 1, type: [3, 3] },
        },
      },
      yAxis: {
        type: "value",
        inverse: true,
        min: toY(head),
        max: toY(height),
        show: false,
      },
      series: [
        {
          // The axis and its years, the sea bands' tint and every band's scale
          type: "custom",
          silent: true,
          clip: false,
          data: [[start, 0]],
          renderItem: (_params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const X = (t: number) => coord([t, 0])[0];
            const Y = (v: number) => coord([start, v])[1];
            const [x0, x1] = [X(start), X(stop)];
            const [ya, yb] = [Y(0), Y(frontH)];
            const hline = (yy: number, stroke = line) => ({
              type: "line" as const,
              shape: { x1: x0, y1: yy, x2: x1, y2: yy },
              style: { stroke, lineWidth: 1 },
            });
            const children: Element[] = [hline(ya), hline(yb)];
            // Whole years, at least 44px apart and clear of both edges
            const perYear = (x1 - x0) / ((stop - start) / 31557600000);
            const step = [1, 2, 5, 10, 20, 50, 100].find((s) => s * perYear >= 44) ?? 100;
            const first = new Date(start).getUTCFullYear() + 1;
            for (
              let year = Math.ceil(first / step) * step;
              Date.UTC(year, 0, 1) < stop;
              year += step
            ) {
              const x = X(Date.UTC(year, 0, 1));
              if (x > x0 + 16 && x < x1 - 16) {
                children.push({
                  type: "text",
                  x,
                  y: (ya + yb) / 2,
                  style: {
                    text: String(year),
                    fill: ink,
                    font: font(12),
                    align: "center",
                    verticalAlign: "middle",
                  },
                });
              }
            }
            for (const [kind, list] of [
              ["land", bands.land],
              ["sea", bands.sea],
            ] as const) {
              for (const b of list) {
                if (!b) continue;
                if (kind === "sea") {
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
                  x: x1,
                  y: yy + (b.dir < 0 ? -3 : 3),
                  style: {
                    text: kind === "sea" ? `${formatInt(seaPeak)} ships` : abbreviateInt(landPeak),
                    fill: ink,
                    font: font(11),
                    align: "right",
                    verticalAlign: b.dir < 0 ? "bottom" : "top",
                  },
                });
              }
            }
            return { type: "group", children };
          },
        },
        {
          // Each member's time in the war: a span with caps, open while it still fights
          id: "lanes",
          type: "custom",
          clip: false,
          data: marks.lanes.map((x) => [
            Date.parse(x.member.joined),
            Date.parse(x.member.exited && x.member.exited < end ? x.member.exited : end),
            x.y,
          ]),
          encode: { x: [0, 1], y: 2 },
          renderItem: (params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const lane = marks.lanes[params.dataIndex];
            const value = [0, 1, 2].map((i) => api.value(i) as number);
            const [x1, y] = coord([value[0], value[2]]);
            const [x2] = coord([value[1], value[2]]);
            const left = !!lane.member.exited && lane.member.exited < end;
            const stroke = color(lane.row.kind === "camp" && lane.row.camp.attacking);
            const cap = (x: number) => ({
              type: "line" as const,
              shape: { x1: x, y1: y - 5, x2: x, y2: y + 5 },
              style: { stroke, lineWidth: 2 },
            });
            return {
              type: "group",
              children: [
                {
                  type: "rect",
                  shape: { x: x1 - 4, y: y - ROW / 2, width: x2 - x1 + 8, height: ROW },
                  style: { fill: clear },
                },
                {
                  type: "line",
                  shape: { x1, y1: y, x2, y2: y },
                  style: { stroke, lineWidth: 1.5, opacity: 0.9 },
                },
                cap(x1),
                ...(left || !marks.ongoing ? [cap(x2)] : []),
              ],
            };
          },
          tooltip: {
            formatter: (params) => {
              const { member } = marks.lanes[(params as { dataIndex: number }).dataIndex];
              const exit =
                member.exited && member.exited < end ? member.exited : marks.ongoing ? "now" : end;
              return `<b>${escapeEChartsHtml(member.country.name)}</b><div>${member.joined} – ${exit}</div>`;
            },
          },
        },
        {
          // Forts on the lane of the member that took them
          id: "forts",
          type: "scatter",
          clip: false,
          symbol: "diamond",
          symbolSize: 10,
          z: 3,
          data: marks.forts.map((x) => ({
            value: [Date.parse(x.fall.date), x.y],
            itemStyle: { color: color(x.attacking), borderColor: surface, borderWidth: 1 },
          })),
          tooltip: {
            formatter: (params) => {
              const { fall } = marks.forts[(params as { dataIndex: number }).dataIndex];
              return (
                `<div><b>${escapeEChartsHtml(fall.name)}</b> ${fall.date}</div>` +
                `<div>${escapeEChartsHtml(fall.takenFrom.name)} → ${escapeEChartsHtml(fall.takenBy.name)}</div>`
              );
            },
          },
        },
        {
          // Men lost in each land battle, away from the axis on each camp's side
          id: "land",
          type: "custom",
          clip: false,
          data: land.map((x) => [Date.parse(x.date)]),
          encode: { x: 0 },
          renderItem: (params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const [ba, bd] = bands.land;
            const battle = land[params.dataIndex];
            if (!ba || !bd) return { type: "group", children: [] };
            const x = coord([Date.parse(battle.date), 0])[0];
            const Y = (v: number) => coord([start, v])[1];
            const ha = (battle.attacker.losses / landPeak) * ba.reach;
            const hd = (battle.defender.losses / landPeak) * bd.reach;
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
          tooltip: {
            formatter: (params) =>
              battleTip(land[(params as { dataIndex: number }).dataIndex], false),
          },
        },
        {
          // Ships lost in each naval battle: a quieter mark for another unit, on its own scale
          id: "sea",
          type: "custom",
          clip: false,
          z: 4,
          data: sea.map((x) => [Date.parse(x.date)]),
          encode: { x: 0 },
          renderItem: (params, api) => {
            const coord = (x: number[]) => api.coord(x);
            const [ba, bd] = bands.sea;
            const battle = sea[params.dataIndex];
            if (!ba || !bd) return { type: "group", children: [] };
            const x = coord([Date.parse(battle.date), 0])[0];
            const Y = (v: number) => coord([start, v])[1];
            const mark = (b: NonNullable<typeof ba>, ships: number, fill: string) => {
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
                ...mark(ba, battle.attacker.losses, divergingPoles.warm),
                ...mark(bd, battle.defender.losses, divergingPoles.cool),
              ],
            };
          },
          tooltip: {
            formatter: (params) =>
              battleTip(sea[(params as { dataIndex: number }).dataIndex], true),
          },
        },
      ],
    };
  }, [war, end, rows, height, head, front, land, sea, marks, isDark]);

  const onInit = (chart: echarts.ECharts) => {
    const provinces = (e: unknown) => {
      const { seriesId, dataIndex } = e as { seriesId?: string; dataIndex: number };
      const { marks, land, sea } = latest.current;
      switch (seriesId) {
        case "forts":
          return [marks.forts[dataIndex].fall.provinceId];
        case "land":
          return [land[dataIndex].location];
        case "sea":
          return [sea[dataIndex].location];
        default:
          return null;
      }
    };
    chart.on("mouseover", (e) => latest.current.onMap.hover(provinces(e)));
    chart.on("mouseout", () => latest.current.onMap.hover(null));
    chart.on("click", (e) => {
      const lit = provinces(e);
      if (lit) latest.current.onMap.go(lit);
    });
  };

  return (
    <EChart
      option={option}
      onInit={onInit}
      className="absolute inset-x-0"
      style={{ top: head, height: height - head }}
    />
  );
}
