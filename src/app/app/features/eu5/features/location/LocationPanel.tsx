import { useMemo } from "react";
import { Panel } from "@/components/panel/Panel";
import { NameLink } from "@/components/panel/names";
import { useOpen } from "../../panel";
import { LOCATION_RANKS, NONE, rankOf, useTables } from "../../tables";
import { ownLevels, placeAt, placesOf } from "../country/figures";
import type { Place } from "../country/figures";
import { CountryText, Dotted, useWorld } from "../country/parts";
import type { World } from "../country/parts";
import { BuildingsTab } from "./BuildingsTab";
import { PeopleTab } from "./PeopleTab";
import { SummaryTab } from "./SummaryTab";

/** One location: what it is worth to its owner, and what holds it back. `row` is its location row. */
export function LocationPanel({ row }: { row: number }) {
  const world = useWorld();
  return world ? <Location world={world} row={row} /> : null;
}

/** What each tab gets */
export interface LocationTab {
  world: World;
  place: Place;
  /** All that its owner holds, with the place itself; none for unowned land */
  peers: Place[];
  /** Country row, `NONE` for unowned land */
  owner: number;
}

function Location({ world, row }: { world: World; row: number }) {
  const { countries, locations, trade } = world;
  const open = useOpen();
  const owner = locations.owner[row];
  const buildings = useTables("buildings")?.buildings;
  const levels = useMemo(
    () => buildings && ownLevels({ buildings, locations }),
    [buildings, locations],
  );
  const place = useMemo(() => placeAt(locations, row, levels), [locations, row, levels]);
  const peers = useMemo(
    () => (owner === NONE ? [] : placesOf(locations, owner, levels)),
    [locations, owner, levels],
  );
  const rank = (value: (place: Place) => number) => {
    const found = rankOf(
      peers.map(value),
      peers.findIndex((peer) => peer.row === row),
    );
    // Two ranks side by side are of one whole, with the places that have none of it.
    return found && { ...found, of: peers.length };
  };
  const market = trade.markets.at(place.market);
  const tab = { world, place, peers, owner };
  return (
    <Panel
      name={place.name}
      scope={
        <Dotted>
          {[
            LOCATION_RANKS[place.rank],
            owner === NONE ? (
              "Unowned"
            ) : (
              <>
                {countries.capital[owner] === row ? "Capital of" : "Owned by"}{" "}
                <CountryText countries={countries} row={owner} />
              </>
            ),
            market && (
              <NameLink
                land={{ kind: "market", row: place.market }}
                onOpen={() => open.market(place.market)}
              >
                {market.market.name}
              </NameLink>
            ),
          ]}
        </Dotted>
      }
      totals={[
        {
          label: "people",
          value: place.people,
          form: "people",
          rank: rank(({ people }) => people),
        },
        {
          label: "tax base",
          value: place.taxBase,
          form: "amount",
          rank: rank(({ taxBase }) => taxBase),
        },
      ]}
      tabs={[
        { id: "summary", label: "Summary", body: <SummaryTab {...tab} /> },
        { id: "people", label: "People", body: <PeopleTab {...tab} /> },
        { id: "buildings", label: "Buildings", body: <BuildingsTab {...tab} /> },
      ]}
    />
  );
}
