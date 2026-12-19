import { Fragment, useMemo } from "react";
import type { CSSProperties } from "react";
import { cx } from "class-variance-authority";
import { DataTable, useRowTabIndex } from "@/components/DataTable";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import { Flag } from "../../../components/avatars";
import { useSideBarContainerRef } from "../../../components/SideBarContainer";
import { useEu4Actions } from "../../../store";
import { LENS_FACETS, cellText, classify, reference, referenceText, standouts } from "./facets";
import type { Chip, Direction, Facet, FacetKey, Lobby } from "./facets";
import { Breakdown, ChipView, FacetIcon, MoreView, Passive, TINT, rankText } from "./cells";

export type HealthViewProps = {
  /** In the lens's order */
  rows: CountryHealth[];
  lobby: Lobby;
  lens: Facet;
  dir: Direction;
  onLens: (facet: FacetKey) => void;
};

/** ▲ is best-first in every facet */
export const Arrow = ({ dir }: { dir: Direction }) => (
  <span aria-hidden className="text-[9px]">
    {dir === "best" ? "▲" : "▼"}
  </span>
);

/** A row's name, with a flag that opens the country drawer */
export function NameCell({
  row,
  rowId,
  lobby,
}: {
  row: CountryHealth;
  rowId: string;
  lobby: Lobby;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Flag tag={row.tag} name={row.name}>
        <Flag.DrawerTrigger tabIndex={useRowTabIndex(rowId)} aria-label={`Open ${row.name}`}>
          <Flag.Image size="mini" />
        </Flag.DrawerTrigger>
      </Flag>
      {/* The pinned nation has the only bold name */}
      <span className={cx("truncate", row === lobby.pin && "font-semibold")}>{row.name}</span>
    </div>
  );
}

/** A row's value of the lens, tinted at its class, with its breakdown */
function LensValue({ row, lobby, lens }: { row: CountryHealth; lobby: Lobby; lens: Facet }) {
  const cls = classify(row, lens, lobby);
  if (cls === null) {
    return <span className="block pr-1.5 text-right text-gray-400 dark:text-slate-500">–</span>;
  }
  return (
    <Passive content={<Breakdown row={row} f={lens} lobby={lobby} />}>
      <span
        className={cx(
          "flex h-(--chip-h) items-center justify-end rounded-[3px] px-1.5 tabular-nums",
          TINT[cls],
        )}
      >
        {cellText(row, lens, lobby, true)}
      </span>
    </Passive>
  );
}

/** Each row's standouts, and the sentence that names them all */
function useStandouts(rows: CountryHealth[], lobby: Lobby, lens: Facet) {
  return useMemo(() => {
    const said = (row: CountryHealth, chips: Chip[]) =>
      chips.map((x) => `${x.facet.label} ${cellText(row, x.facet, lobby)}`).join(", ");
    return new Map(
      rows.map((row) => {
        const s = standouts(row, lobby, lens);
        const bad = [...s.bad, ...s.restBad];
        const good = [...s.good, ...s.restGood];
        const ranked = rankText(row, lens, lobby, true);
        const label = [
          `${row.name}, ${lens.label} ${cellText(row, lens, lobby)}${ranked ? `, ${ranked}` : ""}.`,
          bad.length ? `Troubles: ${said(row, bad)}.` : "",
          s.quiet.length
            ? `${s.quiet.map((x) => (x.facet.kind === "state" ? x.facet.label : "No general")).join(", ")}.`
            : "",
          good.length ? `Strengths: ${said(row, good)}.` : "",
        ];
        return [row, { ...s, label: label.filter(Boolean).join(" ") }];
      }),
    );
  }, [rows, lobby, lens]);
}

const columnHelper = createColumnHelper<CountryHealth>();

/**
 * The lobby at 800px: one line per nation, ordered by the lens, with its
 * troubles from the left and its strengths from the right. On a phone the chips
 * wrap under the name, as a trouble must not run off the row.
 */
export function HealthList({ rows, lobby, lens, dir, onLens }: HealthViewProps) {
  const { panToTag } = useEu4Actions();
  const sheet = useSideBarContainerRef();
  const chips = useStandouts(rows, lobby, lens);
  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "rank",
        meta: { className: "w-7 pr-0 text-right text-xs text-gray-500 dark:text-slate-400" },
        cell: ({ row }) => rankText(row.original, lens, lobby),
      }),
      columnHelper.display({
        id: "name",
        meta: { className: "w-[9.5rem] max-w-[9.5rem] @max-2xl:w-auto @max-2xl:max-w-none" },
        cell: ({ row }) => <NameCell row={row.original} rowId={row.id} lobby={lobby} />,
      }),
      columnHelper.display({
        id: "lens",
        meta: { className: "w-[4.25rem] px-0" },
        cell: ({ row }) => <LensValue row={row.original} lobby={lobby} lens={lens} />,
      }),
      columnHelper.display({
        id: "chips",
        // The chips take what width is left, never widening the table
        meta: {
          className: "w-full max-w-0 @max-2xl:col-start-2 @max-2xl:col-end-4 @max-2xl:max-w-none",
        },
        cell: ({ row }) => {
          const x = row.original;
          const s = chips.get(x);
          if (!s) return null;
          return (
            <div className="flex items-center gap-[3px] empty:hidden @max-2xl:flex-wrap @max-2xl:pt-1">
              {s.bad.map((chip) => (
                <ChipView key={chip.facet.key} row={x} chip={chip} lobby={lobby} />
              ))}
              <MoreView row={x} chips={s.restBad} lobby={lobby} />
              {s.quiet.map((chip) => (
                <ChipView key={chip.facet.key} row={x} chip={chip} lobby={lobby} />
              ))}
              {s.good.length > 0 && (
                <div className="ml-auto flex min-w-0 items-center gap-[3px] pl-1.5">
                  <MoreView row={x} chips={s.restGood} lobby={lobby} />
                  {/* Strongest at the edge: where the row is short of room, the weakest wrap out of sight */}
                  <div className="flex h-(--chip-h) min-w-0 flex-row-reverse flex-wrap gap-[3px] overflow-hidden @max-2xl:h-auto">
                    {s.good.toReversed().map((chip) => (
                      <ChipView key={chip.facet.key} row={x} chip={chip} lobby={lobby} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        },
      }),
    ],
    [lens, lobby, chips],
  );

  // Rows shrink from 34px to 19px so that a large lobby fits the sheet
  const density = {
    "--row-h": `clamp(19px, calc((100cqh - 64px) / ${Math.max(rows.length, 1)}), 34px)`,
    "--chip-h": "min(24px, calc(var(--row-h) - 4px))",
  } as CSSProperties;

  return (
    <div className="@container-size h-full">
      <div style={density} className="text-[13px] leading-none">
        <div className="sticky top-0 z-10 overflow-x-auto bg-white pb-2 dark:bg-slate-900">
          <LensStrip lobby={lobby} lens={lens} dir={dir} onLens={onLens} />
        </div>
        <DataTable
          columns={columns}
          data={rows}
          size="small"
          showHeader={false}
          getRowId={(row) => row.tag}
          enableSorting={false}
          className="@max-2xl:[&_td[colspan]]:col-span-full [&_tr]:h-(--row-h) [&_tr]:border-gray-200 @max-2xl:[&_tr]:grid @max-2xl:[&_tr]:h-auto @max-2xl:[&_tr]:grid-cols-[1.75rem_minmax(0,1fr)_4.25rem] @max-2xl:[&_tr]:items-center @max-2xl:[&_tr]:py-1 dark:[&_tr]:border-slate-700"
          onRow={{
            // Pan clear of the sheet
            press: (row) => void panToTag(row.tag, sheet.current?.getBoundingClientRect().width),
            label: (row) => chips.get(row)?.label ?? row.name,
          }}
        />
      </div>
    </div>
  );
}

/**
 * The facets that can order the list. Each names its reference in small
 * numerals: the median, the pinned nation's value, or the game's anchor.
 */
function LensStrip({ lobby, lens, dir, onLens }: Omit<HealthViewProps, "rows">) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      aria-label="Order by"
      value={lens.key}
      // Pressing the lens again gives no value: it flips the order
      onValueChange={(key) => onLens((key || lens.key) as FacetKey)}
      className="flex w-max items-stretch gap-0.5 rounded-md bg-gray-100 p-[3px] dark:bg-slate-800"
    >
      {LENS_FACETS.map((f, i) => {
        const on = f === lens;
        const fallback = lobby.pin && !reference(lobby, f).pinned && f.kind !== "anchors";
        return (
          <Fragment key={f.key}>
            {i > 0 && LENS_FACETS[i - 1].group !== f.group && (
              <span
                aria-hidden
                className="mx-0.5 h-6 w-px self-center bg-gray-300 dark:bg-slate-600"
              />
            )}
            <Tooltip>
              <Tooltip.Trigger asChild>
                <ToggleGroupPrimitive.Item
                  value={f.key}
                  aria-label={
                    on ? `${f.label}, ${dir === "best" ? "best" : "worst"} first` : f.label
                  }
                  className={cx(
                    "flex min-w-9 flex-col items-center justify-center gap-0.5 rounded px-1.5 py-1 text-xs transition",
                    // The tooltip's data-state replaces the toggle's: style from `on`
                    on
                      ? "bg-white text-gray-900 shadow-sm dark:bg-slate-700 dark:text-white"
                      : "text-gray-600 hover:text-gray-900 dark:text-slate-400 dark:hover:text-slate-200",
                  )}
                >
                  <span className="flex h-5 items-center gap-1 font-medium">
                    <FacetIcon facet={f} />
                    {on && (
                      <>
                        {f.short}
                        <Arrow dir={dir} />
                      </>
                    )}
                  </span>
                  <span
                    className={cx(
                      "text-[10px] tabular-nums",
                      fallback
                        ? "text-gray-400 italic dark:text-slate-500"
                        : "text-gray-500 dark:text-slate-400",
                    )}
                  >
                    {referenceText(lobby, f, true)}
                  </span>
                </ToggleGroupPrimitive.Item>
              </Tooltip.Trigger>
              <Tooltip.Content side="bottom">{f.label}</Tooltip.Content>
            </Tooltip>
          </Fragment>
        );
      })}
    </ToggleGroupPrimitive.Root>
  );
}
