import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { Mods } from "@/components/panel/Mods";
import { ChartAndTable, Panel } from "@/components/panel/Panel";
import { useSet } from "@/components/panel/set";
import { DAYS_PER_YEAR, yearOf } from "@/lib/gameDate";
import { changeForm, hasHistory, MEASURES, measureOf } from "../measures";
import { useEngine, useIsLive, useSave, useVic3 } from "../store/vic3Store";
import { ownCountry } from "../store/view";
import type { Vic3Measure, Vic3Save } from "../types";
import { MeasureChart } from "./MeasureChart";
import { aboutCountry, CountryCell, playerOf } from "./names";
import { Wars } from "./Wars";

const PLAYERS = "Players";
const ALL = "All";

/** A change from the start says nothing in the first year. */
export const useHasStart = () =>
  useVic3(({ shown, loaded }) => shown.day - loaded.save.startDay >= DAYS_PER_YEAR);

/** NaN is a figure that the save does not record. */
export const recorded = (value: number) => (Number.isNaN(value) ? null : value);

export const isPlayed = (save: Vic3Save, row: number) => playerOf(save, row) !== null;

/** What the map measures of all countries, or of those with a player, and the running wars */
export function WorldPanel() {
  const { multiplayer } = useSave();
  const mode = useVic3(({ view }) => view.mode);
  const tab = useVic3(({ view }) => view.tab);
  const engine = useEngine();
  useSet(null, mode);
  const measure = measureOf(mode);
  return (
    <Panel
      tabs={
        multiplayer
          ? [
              { id: PLAYERS, label: PLAYERS, body: <World measure={measure} ofPlayers /> },
              { id: ALL, label: ALL, body: <World measure={measure} /> },
            ]
          : undefined
      }
      tab={tab === ALL ? ALL : PLAYERS}
      onTab={(tab) => engine.change({ tab })}
    >
      {!multiplayer && <World measure={measure} />}
    </Panel>
  );
}

function World({ measure, ofPlayers = false }: { measure: Vic3Measure; ofPlayers?: boolean }) {
  const save = useSave();
  const isLive = useIsLive();
  return (
    <ChartAndTable
      chart={hasHistory(save) && <Leaders measure={measure} ofPlayers={ofPlayers} />}
      table={<Countries measure={measure} ofPlayers={ofPlayers} />}
      under={
        <div className="flex flex-col gap-y-[22px] empty:hidden">
          {isLive && <Wars />}
          <Mods mods={save.mods} />
        </div>
      }
    />
  );
}

/** The first eight of the save's date, so that the lines stand still while the bar moves */
function Leaders({ measure, ofPlayers }: { measure: Vic3Measure; ofPlayers: boolean }) {
  const save = useSave();
  const { now, rank } = useVic3(({ saveFigures }) => saveFigures[measure]);
  const own = ownCountry(save);
  const rows = useMemo(() => {
    const first = Array.from(rank.keys())
      .filter((row) => (ofPlayers ? isPlayed(save, row) && !Number.isNaN(now[row]) : rank[row] > 0))
      .toSorted((a, b) => now[b] - now[a])
      .slice(0, 8);
    return own === null || first.includes(own) ? first : [...first, own];
  }, [save, now, rank, own, ofPlayers]);
  return <MeasureChart measure={measure} rows={rows} own={own ?? undefined} />;
}

interface CountryRow {
  row: number;
  start: number | null;
  now: number | null;
  change: number | null;
  prestige: number | null;
  /** Among all countries */
  rank: number | null;
}

function Countries({ measure, ofPlayers }: { measure: Vic3Measure; ofPlayers: boolean }) {
  const save = useSave();
  const isPolitical = useVic3(({ view }) => view.mode === "political");
  const shown = useVic3(({ shown }) => shown);
  const hasStart = useHasStart();
  const own = ownCountry(save);

  const { form, isMean } = MEASURES[measure];
  const rows = useMemo(() => {
    const { start, now, change, rank, isPartial } = shown.figures[measure];
    const isListed = ({ row, now }: CountryRow) =>
      ofPlayers
        ? isPlayed(save, row)
        : // A mean of few people says little. Each other table has all countries, also without a figure.
          !isMean || (now !== null && (rank[row] > 0 || row === own));
    return save.countries.name
      .map((_, row): CountryRow => ({
        row,
        start: recorded(start[row]),
        now: recorded(now[row]),
        change: recorded(change[row]),
        prestige: recorded(shown.figures.prestige.now[row]),
        rank: (!isPartial && rank[row]) || null,
      }))
      .filter(isListed);
  }, [save, shown, measure, isMean, ofPlayers, own]);

  const columns: Column<CountryRow>[] = [
    {
      key: "name",
      head: ofPlayers ? PLAYERS : "Countries",
      unit: isPolitical ? MEASURES.gdp.label : undefined,
      of: isMean && !ofPlayers ? "over 1M\u00a0people" : undefined,
      form: "text",
      w: 1,
      value: ({ row }) => `${save.countries.name[row]} ${aboutCountry(save, row) ?? ""}`.trim(),
      cell: ({ row }) => <CountryCell row={row} more={aboutCountry(save, row)} />,
    },
    ...(ofPlayers
      ? [
          {
            key: "rank",
            head: "Rank",
            form: "rank",
            w: 1,
            bar: false,
            value: ({ rank }: CountryRow) => rank,
          } as const,
        ]
      : []),
    ...(hasStart
      ? [
          {
            key: "start",
            head: String(yearOf(save.startDay)),
            form,
            w: 1,
            bar: false,
            value: ({ start }: CountryRow) => start,
          } as const,
        ]
      : []),
    {
      key: "now",
      head: String(yearOf(shown.day)),
      form,
      w: 1,
      bar: false,
      value: ({ now }) => now,
    },
    ...(hasStart
      ? [
          {
            key: "change",
            head: "Change",
            form: changeForm(measure),
            signed: true,
            w: 1,
            value: ({ change }: CountryRow) => change,
          } as const,
        ]
      : []),
    ...(isPolitical
      ? [
          {
            key: "prestige",
            head: MEASURES.prestige.label,
            form: MEASURES.prestige.form,
            // The name of a player needs the room.
            w: ofPlayers ? 3 : 2,
            bar: false,
            value: ({ prestige }: CountryRow) => prestige,
          } as const,
        ]
      : []),
  ];
  return (
    <DataTable
      rows={rows}
      columns={columns}
      sort={{ key: "now" }}
      subject="country"
      first={ofPlayers ? 99 : 8}
      own={own}
    />
  );
}
