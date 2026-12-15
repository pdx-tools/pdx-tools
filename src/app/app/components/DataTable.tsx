import React, {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useState,
} from "react";
import type { ComponentProps } from "react";
import ChevronLeftIcon from "@heroicons/react/24/outline/ChevronLeftIcon";
import ChevronRightIcon from "@heroicons/react/24/outline/ChevronRightIcon";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import { Table } from "./Table";
import { flexRender, useTable } from "@tanstack/react-table";
import type {
  ColumnFiltersState,
  SortingState,
  ColumnOrderState,
  PaginationState,
} from "@tanstack/react-table";
import type { AppCell, AppColumnDef, AppTableOptions, RowData } from "@/lib/tanstack-table";
import { appTableFeatures } from "@/lib/tanstack-table";
import { Button } from "./Button";
import { cx } from "class-variance-authority";
import { DataTableFilter } from "./DataTableFilter";
import { formatInt } from "@/lib/format";
import { Select } from "./Select";
import { create } from "zustand";
import { persist } from "zustand/middleware";

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50, 100] as const;
type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

interface PaginationSettings {
  pageSize: PageSize;
  setPageSize: (size: PageSize) => void;
}

const usePaginationStore = create<PaginationSettings>()(
  persist(
    (set) => ({
      pageSize: 10,

      // Not using an actions object to avoid issues in persistance:
      // https://github.com/pmndrs/zustand/issues/457
      setPageSize: (pageSize: PageSize) => set({ pageSize }),
    }),
    {
      name: "pdx-tools-pagination-settings",
    },
  ),
);

const usePageSize = () => usePaginationStore((state) => state.pageSize);
const usePaginationActions = () => usePaginationStore((state) => state.setPageSize);

type DataTableProps<TData extends RowData> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: AppColumnDef<TData, any>[];
  data: TData[];
  pagination?: boolean;
  summary?: React.ReactNode;
  initialSorting?: SortingState;
  className?: string;
  enableColumnReordering?: boolean;
  pageSizeOptions?: readonly number[];
  /** The plural noun for a row. When given, the table shows how many rows the filters keep. */
  rowNoun?: string;
  /** When given, rows stay in place as their data changes, until this is another object or the user sorts, filters or pages. */
  orderKey?: object;
  /** Receives the rows that the filters keep, each time they change. */
  onFilteredRowsChange?: (rows: TData[]) => void;
  /**
   * Rows that answer the pointer, the focus and a press, which is a click or
   * Enter that no control of the row takes. Hover and focus get null once the
   * pointer or the focus leaves the rows. The rows are one tab stop, moved
   * with the arrow keys; `label` names a row to assistive technology. A row
   * with a cell marked `data-focused` stands out, as another view's focus.
   */
  onRow?: {
    hover?: (row: TData | null) => void;
    focus?: (row: TData | null) => void;
    press: (row: TData, event: { shiftKey: boolean }) => void;
    label?: (row: TData) => string;
  };
  /** The header stays at the top of the sheet as the rows scroll */
  stickyHeader?: boolean;
  /** False for rows whose order and columns are named elsewhere */
  showHeader?: boolean;
} & Omit<Partial<AppTableOptions<TData>>, "columns" | "data"> &
  ComponentProps<typeof Table>;

export function DataTable<TData extends RowData & Partial<{ rowSpan: number }>>({
  data,
  columns,
  pagination,
  summary,
  initialSorting = [],
  className,
  enableColumnFilters = false,
  enableColumnReordering = false,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  rowNoun,
  orderKey,
  onFilteredRowsChange,
  onRow,
  stickyHeader,
  showHeader = true,
  size,
  ...options
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(
    columns.map((col) => String((col as { accessorKey?: string }).accessorKey)),
  );

  const paginationSelectId = useId();
  const storedPageSize = usePageSize();
  const setPageSize = usePaginationActions();

  const [paginationState, setPaginationState] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: storedPageSize,
  });

  const state = useMemo(
    () => ({
      sorting,
      columnFilters,
      columnOrder: enableColumnReordering ? columnOrder : undefined,
      pagination: pagination ? paginationState : { pageIndex: 0, pageSize: 100000 },
    }),
    [sorting, columnFilters, pagination, paginationState, columnOrder, enableColumnReordering],
  );

  const table = useTable({
    data,
    columns,
    features: appTableFeatures,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnOrderChange: enableColumnReordering ? setColumnOrder : undefined,
    manualPagination: !pagination,
    onPaginationChange: pagination ? setPaginationState : undefined,
    state,
    enableColumnFilters,
    ...options,
  });

  const lastPage = Math.max(table.getPageCount() - 1, 0);
  if (pagination && paginationState.pageIndex > lastPage) {
    setPaginationState({ ...paginationState, pageIndex: lastPage });
  }

  const currentRows = table.getRowModel().rows;
  const [held, setHeld] = useState<{ orderKey: object; state: typeof state; ids: string[] }>();
  if (orderKey !== undefined && (held?.orderKey !== orderKey || held.state !== state)) {
    setHeld({ orderKey, state, ids: currentRows.map((x) => x.id) });
  }
  const { rowsById } = table.getCoreRowModel();
  const rows = held?.ids.map((id) => rowsById[id]).filter((x) => x !== undefined) ?? currentRows;
  const filteredRows = table.getFilteredRowModel().rows;
  // An effect event, so a new callback on each render does not notify again.
  const notifyFilteredRows = useEffectEvent((rows: typeof filteredRows) =>
    onFilteredRowsChange?.(rows.map((row) => row.original)),
  );
  useEffect(() => notifyFilteredRows(filteredRows), [filteredRows]);

  // Only the row of leaf columns gets footers.
  const hasFooter = table
    .getAllLeafColumns()
    .some((column) => column.columnDef.footer !== undefined);

  // The row that holds the rows' tab stop: the last one focused, else the first
  const [cursor, setCursor] = useState<string>();
  const tabStop = rows.some((x) => x.id === cursor) ? cursor : rows[0]?.id;

  const totalRows = table.getPreFilteredRowModel().rows.length;
  const rowCount = rowNoun ? (
    <div className="text-sm text-gray-600 tabular-nums dark:text-gray-300" aria-live="polite">
      {filteredRows.length === totalRows
        ? `${formatInt(totalRows)} ${rowNoun}`
        : `${formatInt(filteredRows.length)} of ${formatInt(totalRows)} ${rowNoun}`}
    </div>
  ) : null;

  // Drag and drop handlers
  const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null);
  const [hoveredColumnId, setHoveredColumnId] = useState<string | null>(null);

  const handleDragStart = (e: React.DragEvent<HTMLTableCellElement>, columnId: string) => {
    if (!enableColumnReordering) return;
    setDraggedColumnId(columnId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent<HTMLTableCellElement>, columnId: string) => {
    if (!enableColumnReordering) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";

    // Prevent unnecessary state updates if the column is already hovered
    if (draggedColumnId && draggedColumnId !== columnId && hoveredColumnId !== columnId) {
      setHoveredColumnId(columnId);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLTableCellElement>, targetColumnId: string) => {
    if (!enableColumnReordering || !draggedColumnId || draggedColumnId === targetColumnId) return;

    e.preventDefault();

    // Get current column order
    const newColumnOrder = [...columnOrder];

    // Find positions
    const draggedIndex = newColumnOrder.findIndex((id) => id === draggedColumnId);
    const targetIndex = newColumnOrder.findIndex((id) => id === targetColumnId);

    // Remove dragged column from array
    newColumnOrder.splice(draggedIndex, 1);

    // Insert at new position
    newColumnOrder.splice(targetIndex, 0, draggedColumnId);

    // Update state
    setColumnOrder(newColumnOrder);
    setDraggedColumnId(null);
    setHoveredColumnId(null);
  };

  const handleDragEnd = () => {
    setDraggedColumnId(null);
    setHoveredColumnId(null);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLTableCellElement>) => {
    // Only clear the hovered state if we're actually leaving the cell
    // and not just entering a child element
    if (e.currentTarget.contains(e.relatedTarget as Node)) {
      return;
    }
    setHoveredColumnId(null);
  };

  return (
    <div className={cx("flex flex-col gap-2 rounded-md", className)}>
      <Table size={size} overflow={!stickyHeader}>
        {showHeader && (
          <Table.Header
            className={cx(
              stickyHeader && "sticky top-0 z-10 bg-white dark:bg-slate-900 [&_tr]:border-0",
            )}
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <Table.Row key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <Table.Head
                    colSpan={header.colSpan}
                    className={cx(
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      (header.column.columnDef?.meta as any)?.headClassName,
                      header.colSpan > 1 && "border-r border-l text-center dark:border-gray-600",
                      enableColumnReordering && "relative",
                      enableColumnReordering &&
                        draggedColumnId !== header.column.id &&
                        "cursor-grab",
                      enableColumnReordering &&
                        draggedColumnId === header.column.id &&
                        "cursor-grabbing opacity-50",
                      enableColumnReordering &&
                        draggedColumnId &&
                        draggedColumnId !== header.column.id &&
                        hoveredColumnId === header.column.id &&
                        "bg-blue-100 transition-colors duration-200 dark:bg-slate-700",
                    )}
                    key={header.id}
                    draggable={enableColumnReordering}
                    onDragStart={
                      enableColumnReordering
                        ? (e) => handleDragStart(e, header.column.id)
                        : undefined
                    }
                    onDragOver={
                      enableColumnReordering
                        ? (e) => handleDragOver(e, header.column.id)
                        : undefined
                    }
                    onDragLeave={enableColumnReordering ? (e) => handleDragLeave(e) : undefined}
                    onDrop={
                      enableColumnReordering ? (e) => handleDrop(e, header.column.id) : undefined
                    }
                    onDragEnd={enableColumnReordering ? handleDragEnd : undefined}
                  >
                    {/* Add visual indicator for the drop target */}
                    {enableColumnReordering &&
                      draggedColumnId &&
                      hoveredColumnId === header.column.id && (
                        <div className="pointer-events-none absolute inset-0 z-10">
                          <div className="absolute top-0 bottom-0 left-0 w-1 bg-blue-500"></div>
                        </div>
                      )}

                    <div className={cx("relative z-20", draggedColumnId && "pointer-events-none")}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                      {header.column.getCanFilter() ? (
                        <DataTableFilter column={header.column} />
                      ) : null}
                    </div>
                  </Table.Head>
                ))}
              </Table.Row>
            ))}
          </Table.Header>
        )}
        <RowCursorContext.Provider value={onRow ? tabStop : undefined}>
          <Table.Body
            onMouseLeave={() => onRow?.hover?.(null)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) onRow?.focus?.(null);
            }}
          >
            {rows.length ? (
              rows.map((row) => (
                <Table.Row
                  key={row.id}
                  data-state={row.getIsSelected() && "selected"}
                  {...(onRow && {
                    tabIndex: row.id === tabStop ? 0 : -1,
                    "aria-label": onRow.label?.(row.original),
                    // A row lights at once, as the map and charts that it links to do, and
                    // repaints the page once for it rather than through a fade
                    className:
                      "cursor-pointer duration-0 hover:bg-gray-200/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 has-[[data-focused]]:bg-gray-200 dark:hover:bg-gray-600/50 dark:has-[[data-focused]]:bg-gray-600/50",
                    onMouseEnter: () => onRow.hover?.(row.original),
                    onFocus: () => {
                      setCursor(row.id);
                      onRow.focus?.(row.original);
                    },
                    // Shift+click is a press of its own, so it doesn't extend the text
                    // selection, but the row still takes focus as a click would
                    onMouseDown: (event: React.MouseEvent<HTMLTableRowElement>) => {
                      if (!event.shiftKey) return;
                      event.preventDefault();
                      event.currentTarget.focus({ preventScroll: true });
                    },
                    onClick: (event: React.MouseEvent<HTMLTableRowElement>) => {
                      if (pressesRow(event)) onRow.press(row.original, event);
                    },
                    onKeyDown: (event: React.KeyboardEvent<HTMLTableRowElement>) => {
                      // Keys pressed in a control of the row, or a popover portaled out of it, are theirs
                      if (event.target !== event.currentTarget) return;
                      const next = rowAfterKey(event.currentTarget, event.key);
                      if (next) {
                        event.preventDefault();
                        next.focus();
                        return;
                      }
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      onRow.press(row.original, event);
                    },
                  })}
                >
                  {row.getVisibleCells().map((cell, i) =>
                    i == 0 && cell.row.original.rowSpan === 0 ? null : (
                      <Table.Cell
                        key={cell.id}
                        rowSpan={i == 0 ? cell.row.original.rowSpan : undefined}
                        className={cellClassName<TData>(cell)}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </Table.Cell>
                    ),
                  )}
                </Table.Row>
              ))
            ) : (
              <Table.Row>
                <Table.Cell colSpan={columns.length} className="h-24 text-center">
                  No results.
                </Table.Cell>
              </Table.Row>
            )}
          </Table.Body>
        </RowCursorContext.Provider>
        {hasFooter || summary ? (
          <Table.Footer>
            {hasFooter ? (
              <Table.Row>
                {table.getFooterGroups()[0].headers.map((header) => (
                  <Table.Cell
                    key={header.id}
                    colSpan={header.colSpan}
                    className={footerClassName(header.column.columnDef.meta?.className)}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.footer, header.getContext())}
                  </Table.Cell>
                ))}
              </Table.Row>
            ) : null}
            {summary}
          </Table.Footer>
        ) : null}
      </Table>
      {pagination ? (
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center space-x-2">
            <label htmlFor={paginationSelectId} className="text-sm font-medium">
              Rows per page:
            </label>
            <Select
              value={String(table.state.pagination.pageSize)}
              onValueChange={(value) => {
                const newSize = Number(value) as PageSize;
                table.setPageSize(newSize);
                setPageSize(newSize);
              }}
            >
              <Select.Trigger id={paginationSelectId} className="w-16 px-2 py-1">
                <Select.Value />
                <Select.Icon asChild>
                  <ChevronDownIcon className="h-4 w-4 self-end opacity-50" />
                </Select.Icon>
              </Select.Trigger>
              <Select.Content>
                {pageSizeOptions.map((pageSize) => (
                  <Select.Item key={pageSize} value={String(pageSize)}>
                    {pageSize}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </div>
          {rowCount}
          <div className="flex items-center space-x-2">
            <Button
              shape="square"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <span className="sr-only">Go to previous page</span>
              <ChevronLeftIcon className="h-4 w-4" />
            </Button>
            <div className="flex items-center justify-center text-sm font-medium">
              Page {table.state.pagination.pageIndex + 1} of {table.getPageCount()}
            </div>
            <Button
              shape="square"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              <span className="sr-only">Go to next page</span>
              <ChevronRightIcon className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : (
        rowCount
      )}
    </div>
  );
}

const RowCursorContext = createContext<string | undefined>(undefined);

/**
 * The tab index of a control inside a pressable row: only the row with the
 * rows' tab stop lets the Tab key reach its controls.
 */
export function useRowTabIndex(rowId: string) {
  const cursor = useContext(RowCursorContext);
  return cursor === undefined || cursor === rowId ? 0 : -1;
}

/** The row that an arrow, Home or End key moves to from a row */
export function rowAfterKey(row: Element, key: string): HTMLElement | null {
  const next =
    key === "ArrowDown"
      ? row.nextElementSibling
      : key === "ArrowUp"
        ? row.previousElementSibling
        : key === "Home"
          ? row.parentElement?.firstElementChild
          : key === "End"
            ? row.parentElement?.lastElementChild
            : null;
  return next !== row && next instanceof HTMLElement ? next : null;
}

function footerClassName(className: unknown): string | undefined {
  return typeof className === "string" ? className : undefined;
}

function cellClassName<TData extends RowData>(cell: AppCell<TData, unknown>): string | undefined {
  let cz = "";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const className = (cell.column.columnDef?.meta as any)?.className;
  if (typeof className === "function") {
    // Don't add sorted clsas name if the controller
    cz = className(cell.getValue());
  } else if (typeof className === "string") {
    cz = cx(cell.column.getIsSorted() && "bg-gray-50 dark:bg-slate-700", className);
  }

  return cz;
}

/**
 * A last column that marks rows whose press opens a drilldown. Rows whose
 * press pans the map leave it out.
 */
export function drilldownColumn<TData extends RowData>(): AppColumnDef<TData> {
  return {
    id: "drilldown",
    header: "",
    enableSorting: false,
    meta: { className: "w-px pl-0", headClassName: "w-px pl-0" },
    cell: () => (
      <ChevronRightIcon aria-hidden className="size-4 text-gray-500 dark:text-slate-400" />
    ),
  };
}

/**
 * A click on the row itself, not on a control of a cell nor inside the
 * popover of one, which React passes up to the row too.
 */
export function pressesRow(event: React.MouseEvent<HTMLTableRowElement>) {
  const target = event.target as Element;
  return (
    event.currentTarget.contains(target) &&
    !target.closest("a, button, input, select, textarea, label, [role=button]")
  );
}
