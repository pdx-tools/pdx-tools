import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { useEu5Engine, useEu5HomeCountry, useEu5Players, useEu5PlaythroughName } from "../store";
import type { Scope, Tables } from "../tables";
import { Panel, Waiting } from "./Panel";
import { SUBJECTS } from "./set";
import type { SubjectKind } from "./set";

type Countries = Tables["countries"];

const NAMES: Record<Scope["kind"], string> = {
  world: "World",
  players: "Players",
  countries: "Selection",
  markets: "Selection",
  locations: "Selection",
};

export const scopeName = ({ kind }: Pick<Scope, "kind">) => NAMES[kind];

/** "990 countries", in full */
export const countOf = (kind: SubjectKind, count: number) =>
  `${formatInt(count)} ${count === 1 ? kind : SUBJECTS[kind]}`;

/** What the rows of a narrowed table are a part of, after its title; undefined for all */
export const ofSubjects = (kind: SubjectKind, count: number | undefined) =>
  count === undefined ? undefined : `of\u00a0${countOf(kind, count)}`;

/** "World", or a filter with the count of its subject: "Players · 22 countries" */
export function scopeLine(
  { kind }: Pick<Scope, "kind">,
  count: { countries: number; locations: number },
): string {
  if (kind === "world") return NAMES.world;
  const subject =
    kind === "locations"
      ? countOf("location", count.locations)
      : countOf("country", count.countries);
  return `${NAMES[kind]} \u00b7 ${subject}`;
}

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
export function useOwnCountry(
  { refs, greatPowerRank }: Countries,
  { kind }: Pick<Scope, "kind">,
): number | null {
  const isPlayed = useEu5Players().length > 0;
  const home = useEu5HomeCountry();
  const campaign = useEu5PlaythroughName();
  return useMemo(() => {
    if (kind !== "world") return null;
    const row = refs.findIndex(({ country }, row) =>
      isPlayed ? country.key === home : country.name === campaign && greatPowerRank[row] > 0,
    );
    return row < 0 ? null : row;
  }, [isPlayed, home, campaign, refs, greatPowerRank, kind]);
}

/** A country's way out of the countries that the reader selected; none where they were chosen otherwise, as the players are */
export function useRemoveCountry({ refs }: Countries, { kind }: Pick<Scope, "kind">) {
  const { commands } = useEu5Engine();
  if (kind !== "countries") return undefined;
  return ({ row }: { row: number }) => {
    const country = refs.at(row);
    if (country) void commands.changeSelection("remove", "countries", [country.country.key]);
  };
}

/** A filter of so many countries or fewer shows them all at once. */
const FITS = 30;

/** How many countries a closed table shows: all of a filter that fits, and else the first ten */
export const firstRows = ({ kind }: Pick<Scope, "kind">, count: number) =>
  kind !== "world" && count <= FITS ? FITS : 10;

/** A panel whose tables are not read yet */
export function PanelWaiting({ name, title }: { name: string; title: string }) {
  return (
    <Panel name={name} scope="">
      <Waiting title={title} />
    </Panel>
  );
}
