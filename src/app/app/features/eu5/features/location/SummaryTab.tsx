import { useMemo } from "react";
import { dayNumber, yearOf } from "@/lib/gameDate";
import { DataTable } from "@/components/panel/DataTable";
import { Change, Facts, KeyFigures } from "@/components/panel/Facts";
import { Columns, Section, Waiting } from "@/components/panel/Panel";
import { figure } from "@/components/panel/forms";
import { Swatch } from "@/components/panel/names";
import { useSet } from "@/components/panel/set";
import { CountryCell, GoodLink, ownerName } from "../../panel";
import type { Fact } from "@/components/panel/Facts";
import type { Form } from "@/components/panel/forms";
import { useEu5Timeline } from "../../store";
import { GAME_START, NONE, popGroups, rankOf, useTables } from "../../tables";
import type { Place } from "../country/figures";
import { ControlScatter } from "../country/land";
import { gap, lost } from "../land/measures";
import { ownersOf } from "./figures";
import type { LocationTab } from "./LocationPanel";

export function SummaryTab(tab: LocationTab) {
  useSet("location", `${tab.place.row} summary`);
  return (
    <Columns>
      <Worth {...tab} />
      {tab.peers.length > 0 && <Among {...tab} />}
      <Owners {...tab} />
    </Columns>
  );
}

const STANDING = [
  { label: "Development", form: "amount", value: (place) => place.development },
  { label: "Control", form: "percent", value: (place) => place.control },
  { label: "Wealth", form: "amount", value: (place) => place.wealth },
  { label: "Building levels", form: "count", value: (place) => place.levels },
  { label: "RGO level", form: "count", value: (place) => place.rgo },
  { label: "Market access", form: "percent", value: (place) => place.access },
] as const satisfies { label: string; form: Form; value: (place: Place) => number | null }[];

/** Every figure that a map paints of a location, but for those in the head */
function Worth({ world: { countries, locations, trade }, place, peers, owner }: LocationTab) {
  const { row, levels } = place;
  const tables = useTables("buildings", "pops");
  const read = useMemo(() => {
    if (!tables) return undefined;
    const { buildings, pops } = tables;
    let all = 0;
    buildings.location.forEach((location, i) => {
      if (location === row) all += buildings.levels[i];
    });
    return {
      buildings: all,
      religion: popGroups(pops, "religion", (location) => location === row).at(0),
      religions: pops.religions,
    };
  }, [tables, row]);
  if (!read || levels === null) return <Waiting rows={STANDING.length} />;

  const { religion, religions } = read;
  const foreign = read.buildings - levels;
  const units: Partial<Record<(typeof STANDING)[number]["label"], string>> = {
    Control: place.control < 1 ? `proximity ${figure(locations.proximity[row], "amount")}` : "",
    Wealth: "ducats a month",
    "Building levels": foreign > 0 ? `+${figure(foreign, "count")} foreign-owned` : "",
  };
  const facts: Fact[] = [
    // At full control there is none, and wealth and tax base are one figure.
    ...(gap(place) >= 0.05
      ? [{ label: "Tax base gap", value: gap(place), form: "amount" as const }]
      : []),
    {
      label: "Natural growth a year",
      value: <Change value={place.people && locations.natural[row] / place.people} form="rate" />,
    },
  ];
  const material = trade.goods.at(place.good);
  if (material)
    facts.push({
      label: "Raw material",
      value: <GoodLink good={material} row={place.good} />,
    });
  if (religion) {
    const { name, colorHex } = religions[religion.row];
    facts.push({
      label: "Religion",
      value: (
        <>
          <Swatch color={colorHex} />
          {name}
        </>
      ),
      after: figure(religion.people / place.people, "percent"),
    });
  }
  if (owner === NONE)
    return (
      <Facts
        title={place.name}
        rows={[
          ...STANDING.map(({ label, form, value }) => ({ label, form, value: value(place) })),
          ...facts,
        ]}
      />
    );

  const country = countries.refs[owner].country.name;
  const own = peers.findIndex((peer) => peer.row === row);
  return (
    <Section>
      <KeyFigures
        name={place.name}
        rankHead={`Rank in ${country.length > 20 ? "country" : country}`}
        rows={STANDING.map(({ label, form, value }) => ({
          label,
          form,
          unit: units[label] ?? "",
          value: value(place),
          rank: rankOf(
            peers.map((peer) => value(peer) ?? 0),
            own,
          ),
        }))}
      />
      <Facts title={place.name} rows={facts} />
    </Section>
  );
}

/** Whose it was, and since when */
function Owners({ world: { countries, locations }, place }: LocationTab) {
  const ownership = useTables("ownership")?.ownership;
  const timeline = useEu5Timeline();
  const start = dayNumber(timeline.start);
  const isWhole = timeline.start.year === GAME_START;
  const owners = useMemo(
    () => (ownership ? ownersOf({ ownership, locations }, place.row, start, isWhole) : []),
    [ownership, locations, place.row, start, isWhole],
  );
  // Land that never changed hands has its owner in the head.
  if (owners.length < 2 && (owners[0]?.day ?? start) <= start) return null;
  const nameOf = (country: number) =>
    country === NONE ? "Unowned" : ownerName(countries, country);
  return (
    <DataTable
      rows={owners}
      columns={[
        {
          key: "name",
          head: "Owners",
          form: "text",
          w: 1,
          value: ({ country }) => nameOf(country),
          cell: ({ country }) =>
            country === NONE ? "Unowned" : <CountryCell countries={countries} row={country} />,
        },
        {
          key: "since",
          head: "Since",
          form: "year",
          w: 1,
          value: ({ day }) => (day === null ? null : yearOf(day)),
        },
      ]}
      first={5}
    />
  );
}

/** The place among all that its owner holds, so that a weak place in a weak province shows as such */
function Among({ place, peers }: LocationTab) {
  const { keys, pale, label } = useMemo(() => {
    const isNear = ({ province }: Place) => province === place.province;
    return {
      keys: [{ label: `${place.provinceName} province`, has: isNear }],
      pale: (other: Place) => !isNear(other),
      label: peers
        .filter((other) => isNear(other) && other.row !== place.row)
        .sort((a, b) => lost(b) - lost(a))
        .slice(0, 4)
        .map(({ row }) => row),
    };
  }, [peers, place]);
  return <ControlScatter places={peers} keys={keys} pale={pale} label={label} own={place.row} />;
}
