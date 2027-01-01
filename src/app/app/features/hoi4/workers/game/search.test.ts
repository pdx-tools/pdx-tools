import { expect, it } from "vitest";
import type { SearchEntry } from "@/wasm/wasm_hoi4";
import { searchIn } from "./search";

const entry = (kind: SearchEntry["kind"], id: number, name: string, names: string[] = []) => ({
  kind,
  id,
  name,
  names,
  holder: null,
  points: null,
});

it("finds a country by a name that does not show, and a war by the words of its sides", () => {
  const search = searchIn([
    entry("country", 0, "East Germany"),
    entry("country", 1, "German Reich", ["Germany", "player one"]),
    entry("war", 0, "Axis \u2013 Comintern"),
    entry("city", 7, "Málaga"),
  ]);
  const found = (query: string) => search(query).map(({ name, found }) => [name, found]);

  // The exact name comes first.
  expect(found("germany")).toEqual([
    ["German Reich", "Germany"],
    ["East Germany", null],
  ]);
  expect(found("Player")).toEqual([["German Reich", "player one"]]);
  expect(found("comintern axis")).toEqual([["Axis \u2013 Comintern", null]]);
  expect(found("malaga")).toEqual([["Málaga", null]]);
  expect(found(" ")).toEqual([]);
});
