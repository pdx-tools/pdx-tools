import { createContext, useContext, useMemo } from "react";
import type { CSSProperties } from "react";
import { cx } from "class-variance-authority";
import { DataTable } from "@/components/DataTable";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import { Flag } from "../../../components/avatars";
import { useEu4Actions } from "../../../store";
import { GRID_FACETS, cellText, classify, reference, referenceText } from "./facets";
import type { Class, Facet, Lobby } from "./facets";
import { Breakdown, FacetIcon, Passive, TINT, rankText } from "./cells";
import { Arrow, NameCell } from "./HealthList";
import type { HealthViewProps } from "./HealthList";

const columnHelper = createColumnHelper<CountryHealth>();

/**
 * The lens, for the headers to read: as a dependency of the columns, it would
 * remount the header that a press focused
 */
const LensContext = createContext<Pick<HealthViewProps, "lens" | "dir" | "onLens"> | null>(null);
const useLens = () => {
  const lens = useContext(LensContext);
  if (!lens) throw new Error("Missing LensContext.Provider in the tree");
  return lens;
};

function Rank({ row, lobby }: { row: CountryHealth; lobby: Lobby }) {
  return rankText(row, useLens().lens, lobby);
}

/** The first column of a group gets the group's rule */
const startsGroup = (i: number) => i === 0 || GRID_FACETS[i - 1].group !== GRID_FACETS[i].group;

/** A grid cell: every number printed, tinted at its class, neutral unfilled */
function Cell({
  row,
  f,
  lobby,
  cls,
}: {
  row: CountryHealth;
  f: Facet;
  lobby: Lobby;
  cls: Class | null;
}) {
  if (cls === null) return <span className="text-gray-400 dark:text-slate-500">–</span>;
  // Stability is an alarm column: only a shortfall prints
  if (f.key === "stability" && cls === 0) return null;
  return (
    <Passive content={<Breakdown row={row} f={f} lobby={lobby} />}>
      <span>{cellText(row, f, lobby)}</span>
    </Passive>
  );
}

/**
 * Every facet as a column, grouped, with the reference under the headers.
 * The map is hidden, so a row press folds the sheet back and pans.
 */
export function HealthTable({ rows, lobby, lens, dir, onLens }: HealthViewProps) {
  const { setCharts, panToTag } = useEu4Actions();
  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "rank",
        meta: {
          className: "w-8 pr-0 text-right text-xs text-gray-500 dark:text-slate-400",
          headClassName: "w-8",
        },
        cell: ({ row }) => <Rank row={row.original} lobby={lobby} />,
      }),
      columnHelper.display({
        id: "name",
        meta: { className: "w-52 max-w-52", headClassName: "w-52 align-bottom" },
        header: () => (
          <div className="flex flex-col gap-1 pb-1">
            <span className="font-semibold">Country</span>
            <span className="flex h-5 items-center gap-1.5 border-t border-gray-300 pt-1 text-xs font-normal text-gray-500 dark:border-slate-600 dark:text-slate-400">
              {lobby.pin ? (
                <Flag tag={lobby.pin.tag} name={lobby.pin.name}>
                  <Flag.Image size="micro" />
                  {lobby.pin.name}
                </Flag>
              ) : (
                "Median"
              )}
            </span>
          </div>
        ),
        cell: ({ row }) => <NameCell row={row.original} rowId={row.id} lobby={lobby} />,
      }),
      ...GRID_FACETS.map((f, i) =>
        columnHelper.accessor((x) => classify(x, f, lobby), {
          id: f.key,
          meta: {
            className: (cls: ReturnType<typeof classify>) =>
              cx(
                "px-1.5 text-right whitespace-nowrap tabular-nums",
                cls !== null && TINT[cls],
                startsGroup(i) && "border-l border-gray-300 dark:border-slate-600",
              ),
            headClassName: cx(
              "px-0 align-bottom",
              startsGroup(i) && "border-l border-gray-300 dark:border-slate-600",
            ),
          },
          header: () => (
            <>
              <div className="h-4 px-1.5 text-xs font-normal whitespace-nowrap text-gray-500 dark:text-slate-400">
                {startsGroup(i) && f.group}
              </div>
              <Header f={f} lobby={lobby} />
            </>
          ),
          cell: ({ row, getValue }) => (
            <Cell row={row.original} f={f} lobby={lobby} cls={getValue()} />
          ),
        }),
      ),
    ],
    [lobby],
  );
  const lensContext = useMemo(() => ({ lens, dir, onLens }), [lens, dir, onLens]);

  const density = {
    "--row-h": `clamp(19px, calc((100cqh - 120px) / ${Math.max(rows.length, 1)}), 28px)`,
  } as CSSProperties;

  return (
    <div className="[container-type:size] h-full">
      <div style={density} className="text-[13px] leading-none">
        <LensContext.Provider value={lensContext}>
          <DataTable
            columns={columns}
            data={rows}
            size="small"
            stickyHeader
            getRowId={(row) => row.tag}
            enableSorting={false}
            className="[&_tbody_tr]:h-(--row-h) [&_tr]:border-gray-200 dark:[&_tr]:border-slate-700"
            onRow={{
              press: (row) => {
                setCharts({ expanded: false });
                // The folded sheet is 800px wide, the map clear of it
                void panToTag(row.tag, Math.min(800, window.innerWidth));
              },
              label: (row) => `${row.name}, ${lens.label} ${cellText(row, lens, lobby)}`,
            }}
          />
        </LensContext.Provider>
      </div>
    </div>
  );
}

/** A column header: the lens when pressed, with the reference under it */
function Header({ f, lobby }: { f: Facet; lobby: Lobby }) {
  const { lens, dir, onLens } = useLens();
  const on = f === lens;
  const fallback = lobby.pin && !reference(lobby, f).pinned && f.kind !== "anchors";
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          onClick={() => onLens(f.key as Parameters<typeof onLens>[0])}
          aria-pressed={on}
          aria-label={on ? `${f.label}, ${dir === "best" ? "best" : "worst"} first` : f.label}
          className={cx(
            "flex w-full flex-col items-end gap-1 px-1.5 pt-1 pb-1 text-xs font-normal text-gray-500 hover:text-gray-900 dark:text-slate-400 dark:hover:text-slate-100",
            on && "bg-gray-100 text-gray-900 dark:bg-slate-800 dark:text-slate-100",
          )}
        >
          <FacetIcon facet={f} />
          <span className="flex items-center gap-0.5 whitespace-nowrap">
            {on && <Arrow dir={dir} />}
            {f.short}
          </span>
          <span
            className={cx(
              "flex h-5 w-full items-center justify-end border-t border-gray-300 pt-1 tabular-nums dark:border-slate-600",
              fallback && "text-gray-400 italic dark:text-slate-500",
            )}
          >
            {referenceText(lobby, f)}
          </span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Content side="top">{f.label}</Tooltip.Content>
    </Tooltip>
  );
}
