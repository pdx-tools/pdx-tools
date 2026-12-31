import type { CountryDetail } from "@/wasm/wasm_eu5";
import { Columns, Panel, Waiting } from "@/components/panel/Panel";
import { NameLink } from "@/components/panel/names";
import { useSet } from "@/components/panel/set";
import { CountryFlag } from "../../panel";
import { NONE, rankOf, recordedYears, useTables } from "../../tables";
import { DiplomacyTab } from "./DiplomacyTab";
import { isAtWar, warsOf } from "./figures";
import { GoodsTab } from "./GoodsTab";
import { History } from "./History";
import { useLandToggle } from "./landMap";
import { LocationsTab } from "./LocationsTab";
import { CountryText, Dotted, useCountryDetail, useLandMoves, usePlayer, useWorld } from "./parts";
import type { World } from "./parts";
import { PeopleTab } from "./PeopleTab";
import { SummaryTab } from "./SummaryTab";
import { hasTerritory, Territory, TerritoryTab } from "./TerritoryTab";

/** One country: how strong it is, and what it lives on. `row` is its country row. */
export function CountryPanel({ row }: { row: number }) {
  const world = useWorld();
  if (!world) return null;
  const Page = world.countries.alive[row] ? Country : Gone;
  return <Page world={world} row={row} />;
}

/** What each tab gets */
export interface CountryTab {
  world: World;
  row: number;
}

/** What a tab gets that shows the detail, which is undefined until it is read */
export type DetailTab = CountryTab & { detail: CountryDetail | undefined };

/** A country that is gone has a past alone: the save's other figures of it are 0, or of its last month. */
function Gone({ world, row }: CountryTab) {
  const { countries } = world;
  useSet("location", row);
  const country = countries.refs[row];
  const player = usePlayer(countries, row);
  const detail = useCountryDetail(row);
  const records = useTables("records")?.records;
  const moves = useLandMoves(world, row);
  const map = useLandToggle(world, row, moves?.history);
  const last = records && recordedYears(records, [row]).at(-1);
  return (
    <Panel
      name={country.country.name}
      emblem={<CountryFlag country={country} size="lg" />}
      scope={<Dotted>{[player, last === undefined ? "Gone" : `Gone since ${last}`]}</Dotted>}
    >
      {detail && records && moves ? (
        <Columns>
          <History world={world} row={row} detail={detail} />
          {hasTerritory(moves) && (
            <div className="grid gap-y-[22px]">
              <Territory world={world} moves={moves} map={map} />
            </div>
          )}
        </Columns>
      ) : (
        <Waiting title="History" rows={5} />
      )}
    </Panel>
  );
}

function Country({ world, row }: CountryTab) {
  const { countries, land } = world;
  // The save has the people of a tribe without land only in its yearly record.
  const hasLand = land.locations[row] > 0;
  const country = countries.refs[row];
  const player = usePlayer(countries, row);
  const rank = countries.greatPowerRank[row];
  const overlord = countries.overlord[row];
  const detail = useCountryDetail(row);
  const wars = useTables("wars")?.wars;
  const buildings = useTables("buildings")?.buildings;
  const moves = useLandMoves(world, row);
  const hasGoods = hasLand || !!buildings?.owner.includes(row);
  const map = useLandToggle(world, row, moves?.history);
  const union = detail?.relations.find(({ kind }) => kind === "unionLeader");
  const tab = { world, row };
  return (
    <Panel
      name={country.country.name}
      emblem={<CountryFlag country={country} size="lg" />}
      scope={(openTab) => (
        <Dotted>
          {[
            player,
            rank > 0 && `Great power rank ${rank}`,
            overlord !== NONE && (
              <>
                Subject of <CountryText countries={countries} row={overlord} />
              </>
            ),
            union && (
              <>
                In union under <CountryText countries={countries} row={union.country} />
              </>
            ),
            wars && warsOf(wars, row).some(isAtWar) && (
              <NameLink onOpen={() => openTab("diplomacy")}>At war</NameLink>
            ),
          ]}
        </Dotted>
      )}
      totals={
        hasLand
          ? [
              {
                label: land.locations[row] === 1 ? "location" : "locations",
                value: land.locations[row],
                form: "count",
              },
              {
                label: "people",
                value: land.people[row],
                form: "people",
                rank: rankOf(land.people, row),
              },
              { label: "development", value: land.development[row], form: "count" },
            ]
          : []
      }
      tabs={[
        { id: "summary", label: "Summary", body: <SummaryTab {...tab} detail={detail} /> },
        ...(hasGoods ? [{ id: "goods", label: "Goods", body: <GoodsTab {...tab} /> }] : []),
        ...(hasLand ? [{ id: "people", label: "People", body: <PeopleTab {...tab} /> }] : []),
        ...(hasLand
          ? [{ id: "locations", label: "Locations", body: <LocationsTab {...tab} moves={moves} /> }]
          : []),
        ...(moves && hasTerritory(moves)
          ? [
              {
                id: "territory",
                label: "Territory",
                body: <TerritoryTab {...tab} moves={moves} map={map} />,
              },
            ]
          : []),
        { id: "diplomacy", label: "Diplomacy", body: <DiplomacyTab {...tab} detail={detail} /> },
      ]}
    />
  );
}
