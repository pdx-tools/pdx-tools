import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { Mods } from "@/components/panel/Mods";
import { NameLink } from "@/components/panel/names";
import { useKept } from "@/components/panel/nav";
import { Columns, Panel, Section } from "@/components/panel/Panel";
import { ShowAll } from "@/components/panel/ShowAll";
import { useSaveRead } from "@/hooks/useSaveRead";
import { formatIsoDate, formatPlateDate } from "@/lib/gameDate";
import type { CountryRow, Event } from "@/wasm/wasm_hoi4";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { CountryName } from "./CountryFlag";
import { FactoriesAvailable } from "./Factories";
import { playersOf } from "./pages";
import { Wars } from "./Wars";

/** A side with fewer factories at all times is a line along the foot of the chart. */
const LEAST_FACTORIES = 20;

export function WorldPanel() {
  const engine = useHoi4((state) => state.engine);
  const summary = useHoi4((state) => state.summary);
  const { countries, wars, events, mods } = summary;
  const { data } = useSaveRead(engine, ({ queries }) => queries.getSideFactories(null), []);
  const chart = useMemo(
    () =>
      data && {
        ...data,
        lines: data.lines.filter(({ values }) => Math.max(...values) >= LEAST_FACTORIES),
      },
    [data],
  );
  const alive = countries.filter(({ hasLand }) => hasLand);
  const landless = countries.filter(({ hasLand }) => !hasLand);
  const played = countries.filter(({ row }) => playersOf(summary, row).length > 0);
  return (
    <Panel>
      <Columns>
        <Stack>
          {played.length > 0 && <Players countries={played} />}
          <Wars wars={wars} />
          <FactoriesAvailable chart={chart} kind="side" />
        </Stack>
        <Stack>
          {events.length > 0 && <Events events={events} />}
          <Countries
            title={played.length > 0 ? "Other countries" : "Countries"}
            countries={alive.filter((country) => !played.includes(country))}
          />
          <Landless countries={landless} />
          <Mods mods={mods} />
        </Stack>
      </Columns>
    </Panel>
  );
}

/** Parts under each other in a half of the page */
export const Stack = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-col gap-y-6 *:min-w-0 empty:hidden">{children}</div>
);

const nameColumn = (head: string): Column<CountryRow> => ({
  key: "name",
  head,
  form: "text",
  w: 1,
  value: ({ name }) => name,
  cell: ({ row }) => <CountryName row={row} hasPlayers={false} />,
});
const lost: Column<CountryRow> = {
  key: "lost",
  head: "Losses",
  form: "count",
  w: 1,
  value: (country) => country.lost,
  bar: false,
};
const enemyLost = (w: 1 | 2): Column<CountryRow> => ({
  key: "enemyLost",
  head: "Enemy losses",
  form: "count",
  w,
  value: (country) => country.enemyLost,
});
const factories = (w: 1 | 2): Column<CountryRow> => ({
  key: "factories",
  head: "Factories",
  form: "count",
  w,
  value: (country) => country.factories,
  bar: false,
});
const divisions = (w: 1 | 3): Column<CountryRow> => ({
  key: "divisions",
  head: "Divisions",
  form: "count",
  w,
  value: (country) => country.divisions,
});
const player: Column<CountryRow> = {
  key: "player",
  head: "Player",
  form: "text",
  w: 1,
  value: ({ players }) => players.join(", "),
  // A long name leaves the room to the name of the country, whose page has it whole.
  cell: ({ players }) => (
    <span className="block max-w-[110px] truncate @min-[680px]/panel:max-w-none">
      {players.join(", ")}
    </span>
  ),
};

/** With losses of fewer countries than this, a table by losses says little of the world. */
const FEW_AT_WAR = 8;

function Countries({ title, countries }: { title: string; countries: CountryRow[] }) {
  const all = useHoi4((state) => state.summary.countries);
  const own = useHoi4((state) => state.summary.ownCountry);
  const isWar = all.filter(({ lost }) => lost > 0).length >= FEW_AT_WAR;
  const hasFactories = all.some(({ factories }) => factories !== null);
  return (
    <DataTable
      rows={countries}
      columns={[
        nameColumn(title),
        ...(isWar
          ? [lost, enemyLost(1), ...(hasFactories ? [factories(1)] : []), divisions(3)]
          : [...(hasFactories ? [factories(1)] : []), divisions(1)]),
      ]}
      sort={{ key: isWar ? "lost" : hasFactories ? "factories" : "divisions" }}
      subject="country"
      own={own}
    />
  );
}

/** Governments in exile, countries that fell, and tags that can still appear */
function Landless({ countries }: { countries: CountryRow[] }) {
  return (
    <DataTable
      rows={countries}
      columns={[nameColumn("Without land"), divisions(1)]}
      sort={{ key: "divisions" }}
      noun="countries"
      subject="country"
      first={3}
    />
  );
}

/** Those of one side stand together. */
function Players({ countries }: { countries: CountryRow[] }) {
  const isWar = countries.some(({ lost }) => lost > 0);
  const hasFactories = countries.some(({ factories }) => factories !== null);
  return (
    <DataTable
      rows={countries}
      columns={[
        nameColumn("Players"),
        player,
        ...(isWar ? [lost, enemyLost(2)] : []),
        ...(hasFactories ? [factories(isWar ? 2 : 1)] : []),
        divisions(isWar ? 3 : 1),
      ]}
      group={({ name, faction }) => faction ?? name}
      subject="country"
      first={40}
    />
  );
}

function Events({ events }: { events: readonly Event[] }) {
  const { countries } = useHoi4((state) => state.summary);
  const open = useOpen();
  const [isOpen, setOpen] = useKept("Events: open", false);
  const main = events.filter(({ isMain }) => isMain);
  const name = (row: number) => countries[row].name;
  const words = ({ what }: Event) => {
    switch (what.kind) {
      case "war": {
        const [a, b] = what.countries;
        const { war } = what;
        return [`${name(a)} \u2013 ${name(b)}`, "at war", () => open.war(war)] as const;
      }
      case "capitulated":
        return [name(what.country), "capitulated", () => open.country(what.country)] as const;
      case "joined":
        return [
          name(what.country),
          `joined the ${what.faction}`,
          () => open.country(what.country),
        ] as const;
    }
  };
  return (
    <Section title="Events">
      <ol>
        {(isOpen ? events : main).map((event, i) => {
          const [subject, verb, onOpen] = words(event);
          return (
            <li
              key={i}
              className="grid grid-cols-[128px_minmax(0,1fr)] gap-x-3 border-t border-hair py-1 leading-5"
            >
              <time dateTime={formatIsoDate(event.date)} className="text-ink-2 tabular-nums">
                {formatPlateDate(event.date)}
              </time>
              <span className="text-ink-2">
                <span className="text-ink">
                  <NameLink onOpen={onOpen}>{subject}</NameLink>
                </span>{" "}
                {verb}
              </span>
            </li>
          );
        })}
      </ol>
      {main.length < events.length && (
        <ShowAll open={isOpen} onClick={() => setOpen(!isOpen)}>
          {isOpen ? `Show ${main.length}` : `Show ${events.length}`}
        </ShowAll>
      )}
    </Section>
  );
}
