import { dateFromDayNumber, formatIsoDate } from "@/lib/gameDate";
import type { Years } from "./figures";
import { MEASURE_LIST, MEASURES } from "./measures";
import type { Vic3Save } from "./types";

/** The columns that the file has always had come first, in their order, since other tools read it. */
const FIRST = ["gdp", "sol", "pop", "gdpc", "gdpGrowth", "gdpcGrowth"];

/** Eight digits, and nothing for a figure that the save lacks */
const digits = (value: number) => (Number.isNaN(value) ? "" : String(Number(value.toPrecision(8))));

const quoted = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** All years of all countries with a figure. `pop` counts in hundred thousands of people. */
export function yearsCsv({ countries }: Vic3Save, { days, value, people, change }: Years): string {
  const columns = Object.fromEntries<(country: number, at: number) => number>([
    ...MEASURE_LIST.flatMap((measure) => {
      const { name, times = 1 } = MEASURES[measure].csv;
      return [
        [name, (country: number, at: number) => value(measure, country, at) * times] as const,
        [`${name}Growth`, (country: number, at: number) => change(measure, country, at)] as const,
      ];
    }),
    ["pop", (country, at) => people(country, at) / 1e5] as const,
  ]);
  const names = [...FIRST, ...Object.keys(columns).filter((name) => !FIRST.includes(name))];
  const lines = countries.name.flatMap((name, country) =>
    days.flatMap((day, at) => {
      const figures = names.map((name) => digits(columns[name](country, at)));
      if (figures.every((text) => text === "")) return [];
      const date = formatIsoDate(dateFromDayNumber(day));
      return [[countries.tag[country], date, ...figures, quoted(name)].join(",")];
    }),
  );
  return [["country", "date", ...names, "name"].join(","), ...lines, ""].join("\n");
}
