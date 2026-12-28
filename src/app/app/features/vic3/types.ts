import type { Columns } from "@/lib/wasmColumns";
import type { LocalSaveRef } from "@/features/campaign/types";
import type { DateComponents } from "@/lib/gameDate";
import type {
  Vic3CountryTable,
  Vic3Hover,
  Vic3MapMode,
  Vic3MapSubject,
  Vic3Measure,
  Vic3Overview,
  Vic3Scale,
  Vic3StateTable,
} from "@/wasm/wasm_vic3";

/** The modes whose colors are figures */
export type ColoredMode = Exclude<Vic3MapMode, "political">;
export type { Vic3Hover, Vic3MapMode, Vic3MapSubject, Vic3Measure };
export type Countries = Columns<Vic3CountryTable>;
export type States = Columns<Vic3StateTable>;

/** A save as it was read: a file handle gives a `File`, which later reads take again. */
export type Vic3ParsedSave = Extract<LocalSaveRef, { kind: "file" }>;
export type Vic3SaveData = { save: Vic3ParsedSave };

/** All that the page reads of a save as it opens. A row is a place in these tables. */
export interface Vic3Save extends Vic3Overview {
  /** Like "1.15.3" */
  version: string;
  /** That of the game files, like "1.15". Null without any. */
  filesVersion: string | null;
  date: DateComponents;
  playthroughId: string;
  /** The save is in the game's binary form, which can be written as text. */
  isBinary: boolean;
  countries: Countries;
  states: States;
  scales: Record<ColoredMode, Vic3Scale>;
}

export const isSameSave = (a: LocalSaveRef, b: LocalSaveRef) => a.file === b.file;
