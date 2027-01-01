import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { change, figure, NOT_RECORDED } from "@/components/panel/forms";
import { Chevron } from "@/components/atlas/Menu";
import { useSaveRead } from "@/hooks/useSaveRead";
import { dateFromDayNumber, MONTH_ABBR, startOfYear, yearOf } from "@/lib/gameDate";
import { changeForm, MEASURE_LIST, MEASURES } from "../measures";
import { useEngine, useVic3 } from "../store/vic3Store";

const cell = "border-b border-hair py-[5px] align-top font-normal leading-[17px] whitespace-nowrap";
/** Stays while the measures scroll under it */
const yearCell = "sticky left-0 bg-paper-2 text-left";
const headCell =
  "border-b border-rule py-[5px] align-bottom font-normal leading-[15px] @min-[780px]/panel:whitespace-nowrap";
const figureCell = "pl-2 text-right";
const beside =
  "block min-h-[15px] text-[12px] leading-[15px] text-ink-2 @min-[780px]/panel:inline-block @min-[780px]/panel:w-[66px] @min-[780px]/panel:pl-1.5";

/** The day of the save, or the year of a 1 January */
function dayLabel(day: number) {
  const { year, month, day: ofMonth } = dateFromDayNumber(day);
  return day === startOfYear(yearOf(day)) ? year : `${ofMonth} ${MONTH_ABBR[month]} ${year}`;
}

/** All measures of a country on each 1 January and on the day of the save, the last first */
export function Years({ row }: { row: number }) {
  const engine = useEngine();
  const isOpen = useVic3(({ view }) => view.hasYears);
  return (
    <section>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => engine.change({ hasYears: !isOpen })}
        className={cx(
          "flex h-8 w-full items-center gap-1.5 border-b border-rule text-[14px] font-semibold hover:bg-hover pointer-coarse:h-11",
          focusRing,
        )}
      >
        <Chevron className={cx("text-ink-2", !isOpen && "-rotate-90")} />
        Years
      </button>
      {isOpen && <YearTable row={row} />}
    </section>
  );
}

function YearTable({ row }: { row: number }) {
  const loaded = useVic3(({ loaded }) => loaded);
  const { data: years, error } = useSaveRead(loaded, ({ readYears }) => readYears(), []);
  if (error) throw error;
  if (!years) return null;
  const isKnown = (at: number) =>
    MEASURE_LIST.some((measure) => !Number.isNaN(years.value(measure, row, at)));
  const first = years.days.findIndex((_, at) => isKnown(at));
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-game-num tabular-nums">
        <thead>
          <tr className="text-[12px] text-ink-2">
            <th scope="col" className={cx(headCell, yearCell)}>
              Year
            </th>
            {MEASURE_LIST.map((measure) => (
              <th key={measure} scope="col" className={cx(headCell, figureCell)}>
                {MEASURES[measure].label}
                <span className={beside}>
                  <span className="sr-only">change</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {years.days
            .map((day, at) =>
              at < first ? null : (
                <tr key={day}>
                  <th scope="row" className={cx(cell, yearCell)}>
                    {dayLabel(day)}
                  </th>
                  {MEASURE_LIST.map((measure) => {
                    const value = years.value(measure, row, at);
                    const changed = years.change(measure, row, at);
                    return (
                      <td key={measure} className={cx(cell, figureCell)}>
                        {Number.isNaN(value) ? NOT_RECORDED : figure(value, MEASURES[measure].form)}
                        <span className={beside}>
                          {!Number.isNaN(changed) && change(changed, changeForm(measure))}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ),
            )
            .toReversed()}
        </tbody>
      </table>
    </div>
  );
}
