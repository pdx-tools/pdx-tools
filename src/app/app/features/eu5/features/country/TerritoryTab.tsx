import { useMemo } from "react";
import { cx } from "class-variance-authority";
import type { LandDay, LandTable, UiCountryId } from "@/wasm/wasm_eu5";
import { focusRing } from "@/components/game/focusRing";
import { dateFromDayNumber, formatLongDate, yearOf } from "@/lib/gameDate";
import { formatInt } from "@/lib/format";
import { DataTable } from "@/components/panel/DataTable";
import { pressRowName } from "@/components/panel/exactCells";
import { Section } from "@/components/panel/Panel";
import { Series } from "@/components/panel/Series";
import { setActions, useNarrowed, useSet } from "@/components/panel/set";
import { CountryCell, OwnerFlag, ownerName } from "../../panel";
import { PaintButton } from "../../paint";
import { NONE, UNKNOWN } from "../../tables";
import type { CountryTab } from "./CountryPanel";
import type { Move } from "./figures";
import type { LandMoves, World } from "./parts";

type TerritoryProps = CountryTab & { moves: LandMoves };

/** The country had land at some time, as far as the save knows. */
export const hasTerritory = (moves: LandMoves) =>
  moves.table
    ? moves.table.canShow || moves.table.days.length > 0
    : moves.gained.length + moves.lost.length > 0;

export function TerritoryTab(territory: TerritoryProps) {
  useSet("location", `${territory.row} territory`);
  return <Territory {...territory} />;
}

/** How a country's land came and went. A save before 1.4 has only the last change of each location. */
export function Territory({ world: { countries }, row, moves }: TerritoryProps) {
  if (!moves.table)
    return (
      <>
        <Moves
          countries={countries}
          title="Last taken from"
          moves={moves.gained}
          unowned="Settled"
        />
        <Moves countries={countries} title="Last lost to" moves={moves.lost} unowned="Unowned" />
      </>
    );
  const { counts, days } = moves.table;
  return (
    <>
      {counts && <LocationsLine counts={counts} />}
      <TerritorialChanges
        countries={countries}
        days={days}
        row={moves.table.canShow ? row : undefined}
      />
    </>
  );
}

/** How many locations the country had itself, each year */
function LocationsLine({ counts }: { counts: NonNullable<LandTable["counts"]> }) {
  const days = useMemo(() => counts.map(({ day }) => day), [counts]);
  const lines = useMemo(
    () => [{ name: "Locations", values: counts.map(({ locations }) => locations) }],
    [counts],
  );
  if (days.length < 2) return null;
  return (
    <Section title="Locations">
      <Series at={days} form="count" lines={lines} />
    </Section>
  );
}

const head = "h-8 bg-paper-2 text-[12px] font-normal text-ink-2 pointer-coarse:h-11";
const number = "pl-3.5 text-right font-game-num tabular-nums @max-[440px]/panel:pl-[9px]";

/** Each day on which land changed hands. A press on one leaves only its land on the map. */
function TerritorialChanges({
  countries,
  days,
  row,
}: Pick<World, "countries"> &
  Pick<LandTable, "days"> & {
    /** The country, if the map can show them */
    row: number | undefined;
  }) {
  const pressed = useNarrowed("location")?.text;
  const title = (
    <span className="flex items-center gap-2.5 @max-[440px]/panel:gap-1.5">
      <span className="text-[14px] font-semibold text-ink">Territorial changes</span>
      {row !== undefined && (
        <PaintButton
          label="Show on map"
          paint={{
            kind: "land",
            country: {
              id: countries.id[row] as UiCountryId,
              tag: countries.refs[row].tag,
            },
          }}
        />
      )}
    </span>
  );
  if (days.length === 0)
    return (
      row !== undefined && (
        <section>
          {title}
          <p className="mt-1 text-ink-2">None</p>
        </section>
      )
    );
  return (
    <section className="min-w-0 @min-[920px]/panel:max-w-[620px]">
      <table aria-label="Territorial changes" className="isolate w-full">
        {/* The head stays in sight over a list of any length. */}
        <thead className="sticky -top-1 z-10 shadow-[0_1px_var(--rule)]">
          <tr>
            <th scope="col" className={cx(head, "text-left whitespace-nowrap")}>
              {title}
            </th>
            <th scope="col" className={cx(head, "pl-3.5 text-left @max-[440px]/panel:pl-[9px]")}>
              Country
            </th>
            <th scope="col" className={cx(head, number, "font-game-ui")}>
              Acquired
            </th>
            <th scope="col" className={cx(head, number, "font-game-ui")}>
              Lost
            </th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => {
            const text = day.day === NONE ? "Undated" : formatLongDate(dateFromDayNumber(day.day));
            const isPressed = pressed === text;
            return (
              <tr
                key={day.day}
                onClick={pressRowName}
                className="group/row h-8 cursor-pointer border-b border-hair pointer-coarse:h-11"
              >
                <th
                  scope="row"
                  className={cx(
                    "relative text-left font-normal whitespace-nowrap",
                    // The shade runs to the panel's edges, behind the row; in a half, to the half's.
                    "before:pointer-events-none before:absolute before:inset-y-0 before:-left-4 before:-z-10 before:w-[100cqw]",
                    "@min-[920px]/inset:in-data-half:before:left-0",
                    isPressed
                      ? "before:bg-press before:shadow-[inset_3px_0_var(--ink)]"
                      : "group-hover/row:before:bg-hover group-active/row:before:bg-press",
                  )}
                >
                  <button
                    type="button"
                    data-row-name
                    aria-pressed={isPressed}
                    onClick={(event) => {
                      const table = event.currentTarget.closest("table");
                      if (isPressed) setActions.clear(table);
                      else setActions.narrow({ rows: new Set(day.locations), text }, table);
                    }}
                    className={cx("font-game-num tabular-nums", focusRing)}
                  >
                    {text}
                  </button>
                </th>
                <td className="pl-3.5 @max-[440px]/panel:pl-[9px]">
                  <Others countries={countries} others={day.others} />
                </td>
                <td className={number}>{day.gained > 0 && formatInt(day.gained)}</td>
                <td className={number}>{day.lost > 0 && formatInt(day.lost)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** The other country by name, or several by their flags, each with its locations */
function Others({ countries, others }: Pick<World, "countries"> & Pick<LandDay, "others">) {
  if (others.length === 1) {
    const [[row]] = others;
    return (
      <span className="flex max-w-[180px] items-center gap-[7px] @max-[440px]/panel:max-w-[90px]">
        {row === NONE ? "Unowned" : <CountryCell countries={countries} row={row} />}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 font-game-num tabular-nums">
      {others.map(([row, locations]) => (
        <span key={row} className="flex items-center gap-1">
          {row === NONE ? "Unowned" : <OwnerFlag countries={countries} row={row} />}
          {formatInt(locations)}
        </span>
      ))}
    </span>
  );
}

const yearsOf = ({ days }: Move) => {
  const dated = days.filter((day) => day !== NONE);
  const years = [...new Set(dated.map(yearOf))].sort((a, b) => a - b);
  const text = years.length < 3 ? years : [`${years[0]} to ${years[years.length - 1]}`];
  return [...text, ...(dated.length < days.length ? ["undated"] : [])].join(", ");
};

/** Countries by how many locations came from them or went to them */
function Moves({
  countries,
  title,
  moves,
  unowned,
}: Pick<World, "countries"> & {
  title: string;
  moves: readonly Move[];
  /** What land without an owner is called */
  unowned: string;
}) {
  if (moves.length === 0) return null;
  return (
    <DataTable
      rows={moves}
      columns={[
        {
          key: "name",
          head: title,
          form: "text",
          w: 1,
          value: ({ row }) => (row === NONE ? unowned : ownerName(countries, row)),
          cell: ({ row }) =>
            row === NONE ? unowned : <CountryCell countries={countries} row={row} />,
        },
        { key: "years", head: "Year", form: "text", w: 2, value: yearsOf },
        {
          key: "locations",
          head: "Locations",
          form: "count",
          w: 1,
          value: ({ locations }) => locations,
          sum: "add",
          bar: false,
        },
      ]}
      sort={{ key: "locations" }}
      first={5}
      tail={({ row }) => row === UNKNOWN}
      other
    />
  );
}
