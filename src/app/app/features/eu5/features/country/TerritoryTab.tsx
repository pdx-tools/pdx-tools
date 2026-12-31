import { useMemo } from "react";
import { cx } from "class-variance-authority";
import MapIcon from "@heroicons/react/24/outline/MapIcon";
import { atlasIconButton } from "@/components/atlas/buttons";
import { focusRing } from "@/components/game/focusRing";
import { dateFromDayNumber, dayNumber, formatLongDate, yearOf } from "@/lib/gameDate";
import { formatInt } from "@/lib/format";
import { DataTable } from "@/components/panel/DataTable";
import { pressRowName } from "@/components/panel/exactCells";
import { Section } from "@/components/panel/Panel";
import { Series } from "@/components/panel/Series";
import { setActions, useNarrowed, useSet } from "@/components/panel/set";
import { CountryCell, OwnerFlag, ownerName } from "../../panel";
import { useEu5SaveDate, useEu5Timeline } from "../../store";
import { NONE, UNKNOWN } from "../../tables";
import type { CountryTab } from "./CountryPanel";
import { landDays, locationsByYear } from "./figures";
import type { LandDay, LandHistory, Move } from "./figures";
import type { useLandToggle } from "./landMap";
import type { LandMoves, World } from "./parts";

interface TerritoryProps {
  world: World;
  moves: LandMoves;
  /** The map of when the land came and went, for a save that dates it */
  map: ReturnType<typeof useLandToggle>;
}

/** The country had land at some time, as far as the save knows. */
export const hasTerritory = (moves: LandMoves) =>
  (moves.history ? moves.history.land.length : moves.gained.length + moves.lost.length) > 0;

export function TerritoryTab({ row, ...territory }: TerritoryProps & CountryTab) {
  useSet("location", `${row} territory`);
  return <Territory {...territory} />;
}

/** How a country's land came and went. A save before 1.4 has only the last change of each location. */
export function Territory({ world: { countries }, moves, map }: TerritoryProps) {
  if (!moves.history)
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
  const { land, given, counts } = moves.history;
  return (
    <>
      <LocationsLine counts={counts} />
      <TerritorialChanges countries={countries} land={land} map={map} />
      <Moves countries={countries} title="Now held by subjects" moves={given} unowned="Unowned" />
    </>
  );
}

/** How many locations the country had itself, each year */
function LocationsLine({ counts }: Pick<LandHistory, "counts">) {
  const start = dayNumber(useEu5Timeline().start);
  const end = dayNumber(useEu5SaveDate());
  const { days, values } = useMemo(() => locationsByYear(counts, start, end), [counts, start, end]);
  const lines = useMemo(() => [{ name: "Locations", values }], [values]);
  // Land that came or went at an unknown time makes every year of the line wrong.
  if (days.length < 2 || counts.length === 0 || counts.some(({ day }) => day === NONE)) return null;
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
  land,
  map,
}: Pick<World, "countries"> & Pick<LandHistory, "land"> & Pick<TerritoryProps, "map">) {
  const days = useMemo(() => landDays(land), [land]);
  const pressed = useNarrowed("location")?.text;
  if (days.length === 0) return null;
  return (
    <section className="min-w-0 @min-[920px]/panel:max-w-[620px]">
      <table aria-label="Territorial changes" className="isolate w-full">
        {/* The head stays in sight over a list of any length. */}
        <thead className="sticky -top-1 z-10 shadow-[0_1px_var(--rule)]">
          <tr>
            <th scope="col" className={cx(head, "text-left whitespace-nowrap")}>
              <span className="flex items-center gap-2.5 @max-[440px]/panel:gap-1.5">
                <span className="text-[14px] font-semibold text-ink">Territorial changes</span>
                {map && (
                  <button
                    type="button"
                    disabled={map.isLocked}
                    aria-pressed={map.isOn}
                    aria-label="Show on map"
                    title="Show on map"
                    onClick={map.toggle}
                    className={cx(
                      atlasIconButton,
                      "border border-edge hover:border-ink aria-pressed:border-ink aria-pressed:hover:bg-ink-2 pointer-coarse:size-9",
                    )}
                  >
                    <MapIcon className="size-[18px]" />
                  </button>
                )}
              </span>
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
                      else setActions.narrow({ rows: day.locations, text }, table);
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
