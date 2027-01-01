import type { Page } from "@/components/panel/nav";
import type { ScriptValue, SaveSummary, WarRow } from "@/wasm/wasm_hoi4";

/** A city that a search or a table opened, on the page of the country that holds it */
export interface City {
  location: number;
  name: string;
  points: number;
}

export const warName = ({ sides: [a, b] }: WarRow) => `${a.side.name} \u2013 ${b.side.name}`;

export function warPage({ wars }: SaveSummary, row: number): Page {
  const war = { kind: "war", row } as const;
  return { subject: war, name: warName(wars[row]), land: war };
}

export function countryPage({ countries }: SaveSummary, row: number, city?: City): Page {
  const country = { kind: "country", row } as const;
  return {
    subject: country,
    name: countries[row].name,
    land: city ? { kind: "city", row: city.location } : country,
  };
}

export function scriptPage(row: number): Page {
  return {
    subject: { kind: "script", row },
    name: "Script values",
    land: { kind: "country", row },
  };
}

/** A script value as the save writes it */
export function asInSave({ name, form, values }: ScriptValue) {
  switch (form) {
    case "number":
      return `${name}=${values[0]}`;
    case "block":
      return `${name}={ ${values.join(" ")} }`;
    case "array":
      return [...values.map((x, i) => `${name}^${i}=${x}`), `${name}^num=${values.length}`].join(
        "\n",
      );
  }
}

export const isMultiplayer = ({ countries }: SaveSummary) =>
  countries.reduce((sum, { players }) => sum + players.length, 0) > 1;

/** Who plays a country, which only a game of several people has to say */
export const playersOf = (summary: SaveSummary, row: number) =>
  isMultiplayer(summary) ? summary.countries[row].players : [];

/** Whether the country is on a side of the war, also without a loss in it */
export function isInWar({ countries }: SaveSummary, { sides }: WarRow, row: number) {
  return sides.some(({ id }) => id === countries[row].side);
}

/**
 * The script values stand under their country, and it is the page that opens them. A country stands
 * under the open war while it is in it. Everything else stands under the world.
 */
export function holdersOf(summary: SaveSummary, { subject }: Page, path: readonly Page[]) {
  if (subject.kind === "script") return path.length;
  const over = path.at(0)?.subject;
  return subject.kind === "country" &&
    over?.kind === "war" &&
    isInWar(summary, summary.wars[over.row], subject.row)
    ? 1
    : 0;
}
