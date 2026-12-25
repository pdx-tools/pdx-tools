import { useMemo } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import type { CountryRef } from "@/wasm/wasm_eu5";
import {
  axisFloor,
  Columns,
  DataTable,
  firstRows,
  Scatter,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
} from "../../panel";
import type { Column } from "../../panel";
import { useEu5GroupSave } from "../../store";
import type { Scope, Tables } from "../../tables";
import type { Plane } from "./modes";

const FIRST = 10;
/** Fewer countries have no pattern to draw. */
export const FEWEST = 8;

export const withoutBar = <R,>(column: Column<R>): Column<R> => ({
  ...column,
  bar: false,
  cut: undefined,
});

interface Subject {
  /** `NONE` for an owner that the save has no country for */
  row: number;
  ref?: CountryRef;
}

const nameOf = (subject: Subject) => subject.ref?.country.name ?? "";
const isUnknown = (subject: Subject) => !subject.ref;

const half =
  "contents *:min-w-0 *:empty:hidden @min-[920px]/inset:grid @min-[920px]/inset:grid-cols-1 @min-[920px]/inset:gap-y-[22px]";

/**
 * The countries as a plane, which gives the overview, and as a table. A drag
 * over the plane narrows both, and the map.
 *
 * They stand in two columns from 920 px, each as long as it is: the plane over
 * `second` or, without one, over `children`, which else come under the table. In one column the table comes right
 * after the plane, and on a phone before it, unless they are a selection.
 */
export function Ranking<R extends Subject>({
  countries,
  scope,
  rows,
  columns,
  lead,
  plane,
  world,
  second,
  isLate = false,
  children,
}: {
  countries: Tables["countries"];
  scope: Scope;
  rows: readonly R[];
  /** The name first */
  columns: readonly Column<R>[];
  lead: string;
  plane: Plane<R>;
  /** All countries, for a selection of them to stand before */
  world?: readonly R[];
  second?: ReactNode;
  /** `second` waits for a panel of 680 px. */
  isLate?: boolean;
  children?: ReactNode;
}) {
  const open = useOpen();
  const remove = useRemoveCountry(countries, scope);
  const isWorld = scope.kind === "world";
  const own = useOwnCountry(countries, scope);
  const { marks, behind } = useMemo(() => {
    // An owner of buildings can have no land, and is then no country of the plane.
    const isMark = (row: R) => row.ref && plane.x.value(row) !== null;
    return { marks: rows.filter(isMark), behind: world?.filter(isMark) };
  }, [rows, world, plane]);

  // Persons stand beside the countries, and need the room of the bar.
  const persons = useEu5GroupSave();
  const shown = useMemo(() => (persons ? columns.map(withoutBar) : columns), [columns, persons]);

  const ownRow = marks.find((row) => row.row === own);
  const min = isWorld || world ? axisFloor(plane.from, ownRow && plane.x.value(ownRow)) : undefined;
  const x = useMemo(() => ({ ...plane.x, min }), [plane, min]);
  // The names go to the rows that lead the table, and under a filter to all.
  const label = useMemo(() => {
    const value = columns.find((column) => column.key === lead)?.value;
    const order = marks.toSorted((a, b) => Number(value?.(b)) - Number(value?.(a)));
    return (isWorld ? order.slice(0, FIRST) : order).map(({ row }) => row);
  }, [marks, columns, lead, isWorld]);

  const table = (
    <div className={cx("order-2", !world && "@max-[420px]/inset:order-1")}>
      <DataTable
        rows={rows}
        columns={shown}
        sort={{ key: lead }}
        subject="country"
        first={firstRows(scope, rows.length)}
        other
        tail={isUnknown}
        own={own}
        remove={remove}
      />
    </div>
  );
  // The table of so few says it all, unless the world is there to compare them with.
  const hasPlane = marks.length >= (world ? 1 : FEWEST);
  const others = <div className="order-4 grid grid-cols-1 gap-y-[22px] *:min-w-0">{children}</div>;
  // The room under a plane without a second chart is theirs.
  const underPlane = hasPlane && !second;
  return (
    <Columns>
      <div className={half}>
        {hasPlane ? (
          <div className="order-1 @max-[420px]/inset:order-2">
            <Scatter
              rows={marks}
              subject="country"
              name={nameOf}
              x={x}
              y={plane.y}
              curves={plane.curves}
              world={behind}
              label={label}
              own={own}
              open={open.country}
            />
          </div>
        ) : (
          table
        )}
        <div className={cx("order-3", isLate && "hidden @min-[680px]/inset:block")}>{second}</div>
        {underPlane && others}
      </div>
      <div className={half}>
        {hasPlane && table}
        {!underPlane && others}
      </div>
    </Columns>
  );
}
