import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { useEu5HomeCountry, useEu5Players, useEu5PlaythroughName } from "../store";
import { showsWorld } from "../tables";
import type { Scope, Tables } from "../tables";
import { Panel, Waiting } from "@/components/panel/Panel";
import type { Total } from "@/components/panel/Panel";
import { useRemove } from "@/components/panel/nav";
import type { LandKind } from "./map";

type Countries = Tables["countries"];

const NAMES: Record<Scope["kind"], string> = {
  world: "World",
  players: "Players",
  countries: "Selection",
  markets: "Selection",
  locations: "Selection",
};

export const scopeName = ({ kind }: Pick<Scope, "kind">) => NAMES[kind];

/** What several of a kind are called */
export const SUBJECTS: Record<LandKind, string> = {
  country: "countries",
  location: "locations",
  market: "markets",
};

/** "990 countries", in full */
export const countOf = (kind: LandKind, count: number) =>
  `${formatInt(count)} ${count === 1 ? kind : SUBJECTS[kind]}`;

/** How many countries a filter leaves, beside the totals of a panel, where it does not name them */
export const countsOf = (scope: Scope, countries: number): Total[] =>
  showsWorld(scope) || scope.kind === "countries"
    ? []
    : [{ label: countries === 1 ? "country" : "countries", value: countries, form: "count" }];

/** What the rows of a narrowed table are a part of, after its title; undefined for all */
export const ofSubjects = (kind: LandKind, count: number | undefined) =>
  count === undefined ? undefined : `of\u00a0${countOf(kind, count)}`;

/** The head of a share, which names its whole: the scope, or the countries that a drag left */
export function shareHead(scope: Pick<Scope, "kind">, narrowed?: number): string {
  if (narrowed !== undefined) return narrowed === 1 ? "% of country" : `% of the ${narrowed}`;
  // "% of players" would be a share of the persons.
  return scope.kind === "players" ? "% of people" : `% of ${scopeName(scope).toLowerCase()}`;
}

/**
 * The row of the country that the world marks: the only player's, and in a save
 * that nobody plays the one that the campaign is named after, if it is still
 * there. In a selection the reader chose them all.
 */
export function useOwnCountry({ refs, greatPowerRank }: Countries, scope: Scope): number | null {
  const isWorld = showsWorld(scope);
  const isPlayed = useEu5Players().length > 0;
  const home = useEu5HomeCountry();
  const campaign = useEu5PlaythroughName();
  return useMemo(() => {
    if (!isWorld) return null;
    const row = refs.findIndex(({ country }, row) =>
      isPlayed ? country.key === home : country.name === campaign && greatPowerRank[row] > 0,
    );
    return row < 0 ? null : row;
  }, [isPlayed, home, campaign, refs, greatPowerRank, isWorld]);
}

/** A country's way out of the countries that the reader selected; none where they were chosen otherwise, as the players are */
export function useRemoveCountry(scope: Scope) {
  const remove = useRemove();
  return scope.kind === "countries" && !showsWorld(scope)
    ? ({ row }: { row: number }) => remove(row)
    : undefined;
}

/** A filter of so many countries or fewer shows them all at once. */
const FITS = 30;

/** How many countries a closed table shows: all of a filter that fits, and else the first ten */
export const firstRows = (scope: Scope, count: number) =>
  !showsWorld(scope) && count <= FITS ? FITS : 10;

/** A panel whose tables are not read yet */
export function PanelWaiting({ name, title }: { name: string; title?: string }) {
  return (
    <Panel name={name} scope="">
      <Waiting title={title} />
    </Panel>
  );
}
