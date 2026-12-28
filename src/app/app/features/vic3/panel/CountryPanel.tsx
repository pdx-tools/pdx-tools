import { useMemo } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { DataTable } from "@/components/panel/DataTable";
import { figure } from "@/components/panel/forms";
import { nameLine, Swatch } from "@/components/panel/names";
import { ChartAndTable, Panel, Value } from "@/components/panel/Panel";
import type { Total } from "@/components/panel/Panel";
import { useSet } from "@/components/panel/set";
import { focusRing } from "@/components/game/focusRing";
import { yearOf } from "@/lib/gameDate";
import { PEOPLE_FOR_MEAN, ranksOf } from "../figures";
import { changeForm, hasHistory, MEASURE_LIST, MEASURES, measureOf } from "../measures";
import { useEngine, useIsLive, useSave, useVic3 } from "../store/vic3Store";
import type { Vic3Measure, Vic3Save } from "../types";
import { Economy } from "./Economy";
import { MeasureChart } from "./MeasureChart";
import { colorOf, CountryCell, CountryLink, overlordOf, playerOf } from "./names";
import { States } from "./States";
import { Wars } from "./Wars";
import { Years } from "./Years";
import { isPlayed, recorded, useHasStart } from "./WorldPanel";

const SUMMARY = "Summary";

export function CountryPanel({ row }: { row: number }) {
  const save = useSave();
  const engine = useEngine();
  const isLive = useIsLive();
  const tab = useVic3(({ view }) => view.tab);
  const figures = useVic3(({ saveFigures }) => saveFigures);
  const { countries } = save;
  const saveGdp = figures.gdp.now;
  // An old save has no GDP.
  const hasSummary = MEASURE_LIST.some((measure) => !Number.isNaN(figures[measure].now[row]));
  // A revolt of a few days has workers and no record yet. A decentralized country only feeds itself.
  const hasEconomy = hasSummary || (!countries.decentralized[row] && countries.workers[row] > 0);
  const tabs = [
    ...(hasSummary ? [{ id: SUMMARY, label: SUMMARY, body: <Summary row={row} /> }] : []),
    ...(hasEconomy ? [{ id: "Economy", label: "Economy", body: <Economy row={row} /> }] : []),
    { id: "States", label: "States", body: <States country={row} /> },
  ];
  const open = tabs.find(({ id }) => id === tab)?.id ?? tabs[0].id;
  useSet(null, row);

  const overlord = overlordOf(save, row);
  const scope: ReactNode[] = [
    playerOf(save, row),
    countries.rank[row],
    overlord !== null && (
      <>
        {countries.subject[row] || "Subject"} of <CountryLink row={overlord} />
      </>
    ),
    countries.former[row] && `Formerly ${countries.former[row]}`,
  ].filter(Boolean);

  return (
    <Panel
      name={countries.name[row]}
      emblem={<Swatch color={colorOf(save, row)} className="size-3.5" />}
      scope={scope.map((part, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {part}
        </span>
      ))}
      totals={totalsOf(save, row, Number.isNaN(saveGdp[row]) ? null : saveGdp)}
      totalsNote={!isLive ? `in ${yearOf(save.day)}` : undefined}
      tabs={tabs.length > 1 ? tabs : undefined}
      tab={open}
      onTab={(tab) => engine.change({ tab })}
    >
      {tabs.length === 1 && tabs[0].body}
    </Panel>
  );
}

/** `gdp` is that of all countries; null for a country without one. */
function totalsOf({ countries }: Vic3Save, row: number, gdp: Float64Array | null): Total[] {
  const people: Total = { label: "people", value: countries.people[row], form: "people" };
  // Saves of the oldest versions have armies that are not read.
  if (!gdp || !countries.battalions.some((x) => x > 0)) return [people];
  const battalions = countries.battalions[row];
  const { rank, ranked } = ranksOf(countries.battalions, (row) => !Number.isNaN(gdp[row]));
  // A country that is too small for the ranks of the means has none here either.
  const isRanked = battalions > 0 && countries.people[row] >= PEOPLE_FOR_MEAN;
  return [
    people,
    {
      label: battalions === 1 ? "battalion" : "battalions",
      value: battalions,
      form: "count",
      rank: isRanked ? { rank: rank[row], of: ranked } : null,
    },
  ];
}

function Summary({ row }: { row: number }) {
  const save = useSave();
  const measure = useVic3(({ view }) => view.measure ?? measureOf(view.mode));
  const isLive = useIsLive();
  const hasSubjects = save.countries.overlord.includes(row);
  const wars = isLive && <Wars country={row} />;
  return (
    <>
      <Standing row={row} picked={measure} />
      <ChartAndTable
        chart={hasHistory(save) && <Rivals row={row} measure={measure} />}
        table={hasSubjects ? <Subjects row={row} /> : wars}
      />
      {hasHistory(save) && <Years row={row} />}
      {hasSubjects && wars}
    </>
  );
}

const head = "h-8 border-b border-rule text-[12px] font-normal whitespace-nowrap text-ink-2";
const cell = "h-8 border-b border-hair whitespace-nowrap";
const num = "pl-3.5 text-right font-game-num tabular-nums @max-[440px]/panel:pl-[11px]";

/** Where the country stands in each measure. A press on one shows it in the chart. */
function Standing({ row, picked }: { row: number; picked: Vic3Measure }) {
  const { startDay } = useSave();
  const engine = useEngine();
  const { day, figures } = useVic3(({ shown }) => shown);
  const hasStart = useHasStart();
  return (
    <table className="w-full border-collapse @min-[920px]/panel:max-w-[620px]">
      <thead>
        <tr>
          <th scope="col" className={cx(head, "text-left text-[14px] font-semibold text-ink")}>
            Standing
          </th>
          {hasStart && (
            <th scope="col" className={cx(head, num)}>
              {yearOf(startDay)}
            </th>
          )}
          <th scope="col" className={cx(head, num)}>
            {yearOf(day)}
          </th>
          {hasStart && (
            <th scope="col" className={cx(head, num)}>
              Change
            </th>
          )}
          <th scope="col" className={cx(head, num)}>
            Rank
          </th>
        </tr>
      </thead>
      <tbody>
        {MEASURE_LIST.map((measure, i) => {
          const { start, now, change, rank, ranked, isPartial } = figures[measure];
          const { label, form } = MEASURES[measure];
          const isPicked = measure === picked;
          // Only another number of countries than in the row above says something.
          const isSameField = i > 0 && figures[MEASURE_LIST[i - 1]].ranked === ranked;
          const place = isPartial ? 0 : rank[row];
          return (
            <tr
              key={measure}
              onClick={() => engine.change({ measure })}
              className={cx(
                "group/row cursor-pointer hover:bg-hover",
                isPicked && "bg-selected font-semibold",
              )}
            >
              <th scope="row" className={cx(cell, "text-left [font-weight:inherit]")}>
                <button
                  type="button"
                  aria-pressed={isPicked}
                  className={cx("pb-px leading-5", nameLine, focusRing)}
                >
                  {label}
                </button>
              </th>
              {hasStart && (
                <td className={cx(cell, num)}>
                  <Value value={recorded(start[row])} form={form} />
                </td>
              )}
              <td className={cx(cell, num)}>
                <Value value={recorded(now[row])} form={form} />
              </td>
              {hasStart && (
                <td className={cx(cell, num)}>
                  <Value value={recorded(change[row])} form={changeForm(measure)} signed />
                </td>
              )}
              <td className={cx(cell, num)}>
                <Value value={place || null} form="rank" />
                {place > 0 && " "}
                {/* As wide in each row, so that the ranks stand under each other */}
                <span
                  className={cx(
                    "inline-block w-[46px] pl-1 text-left font-normal text-ink-2",
                    isSameField && "opacity-0",
                  )}
                >
                  {place > 0 && `of\u00a0${figure(ranked, "rank")}`}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** How many countries a chart has above the picked one, and below it */
const RIVALS = 3;

/**
 * The country and the ones just above and below it at the save's date. A played one is among the
 * other played ones when there are several.
 */
function Rivals({ row, measure }: { row: number; measure: Vic3Measure }) {
  const save = useSave();
  const { now, rank } = useVic3(({ saveFigures }) => saveFigures[measure]);
  const isAmongPlayers = save.multiplayer && isPlayed(save, row);
  const rows = useMemo(() => {
    if (Number.isNaN(now[row])) return [row];
    const among = Array.from(now.keys())
      .filter(
        (x) =>
          !Number.isNaN(now[x]) &&
          (x === row || (isAmongPlayers ? isPlayed(save, x) : rank[x] > 0)),
      )
      .toSorted((a, b) => now[b] - now[a]);
    const at = among.indexOf(row);
    return among.slice(Math.max(0, at - RIVALS), at + RIVALS + 1);
  }, [save, now, rank, row, isAmongPlayers]);
  return <MeasureChart measure={measure} rows={rows} own={row} hasFigures />;
}

interface SubjectRow {
  row: number;
  people: number;
  gdp: number | null;
}

function Subjects({ row }: { row: number }) {
  const save = useSave();
  const isLive = useIsLive();
  const gdp = useVic3(({ saveFigures }) => saveFigures.gdp.now);
  const { countries } = save;
  const rows = useMemo(
    () =>
      Array.from(countries.overlord.keys())
        .filter((subject) => countries.overlord[subject] === row)
        .map((row): SubjectRow => ({
          row,
          people: countries.people[row],
          gdp: recorded(gdp[row]),
        })),
    [countries, gdp, row],
  );
  return (
    <DataTable
      rows={rows}
      sort={{ key: "people" }}
      first={5}
      subject="country"
      columns={[
        {
          key: "name",
          head: "Subjects",
          unit: isLive ? undefined : String(yearOf(save.day)),
          form: "text",
          w: 1,
          value: ({ row }) => countries.name[row],
          cell: ({ row }) => (
            <CountryCell
              row={row}
              more={playerOf(save, row) ?? countries.subject[row].toLowerCase()}
            />
          ),
        },
        {
          key: "people",
          head: "People",
          form: "people",
          w: 1,
          bar: false,
          value: ({ people }) => people,
        },
        { key: "gdp", head: "GDP", form: "count", w: 1, bar: false, value: ({ gdp }) => gdp },
      ]}
    />
  );
}
