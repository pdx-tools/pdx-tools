import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { NONE, PART_KINDS } from "../tables";
import { FilterLine, FilterName } from "./FilterLine";

const mocks = vi.hoisted(() => ({ scope: {}, tables: {} }));
vi.mock("../tables", async (original) => ({
  ...(await original<object>()),
  useScope: () => mocks.scope,
  useTables: () => mocks.tables,
}));
vi.mock("../store", () => ({ useEu5Engine: () => ({ commands: {} }) }));
vi.mock("./nav", () => ({ useDropPart: vi.fn(), useOpen: vi.fn() }));
vi.mock("@/components/panel/names", () => ({
  NameLink: ({ children }: { children: string }) => children,
  Swatch: () => null,
}));
vi.mock("../components/flags/Eu5Flag", () => ({ Eu5Flag: () => null }));
vi.mock("@/components/atlas/insetWidth", () => ({ useInsetWidth: () => 1000 }));

const country = (name: string) => ({ country: { key: 0, name }, flag: null, colorHex: "#000" });

/** Each part as its kind, id, row and whether it is left out */
function show(...parts: [(typeof PART_KINDS)[number], number, number, boolean?][]) {
  mocks.scope = {
    kind: "locations",
    partKind: Uint8Array.from(parts, ([kind]) => PART_KINDS.indexOf(kind)),
    partId: Uint32Array.from(parts, ([, id]) => id),
    partRow: Uint32Array.from(parts, ([, , row]) => row),
    partExcluded: Uint8Array.from(parts, ([, , , isExcluded]) => Number(!!isExcluded)),
  };
  mocks.tables = {
    countries: { refs: [country("Navarra"), country("France")], former: [] },
    locations: {
      names: ["Pamplona", "Paris", "Lübeck"],
      owner: Uint32Array.of(0, 1, NONE),
      market: Uint32Array.of(0, 0, 0),
      people: Uint32Array.of(1, 9, 5),
    },
    trade: { markets: [{ market: { key: 7, name: "" }, colorHex: "#000" }], center: [2] },
  };
}
const textOf = (html: string) => html.replace(/<[^>]*>/g, "");
const items = (html: string) =>
  html
    .split('role="listitem"')
    .slice(1)
    .map((item) => textOf(`<${item.split("<svg")[0]}`));

it("shows each part with its cross, and what is left out last", () => {
  // The second location has no owner and no people, so it has no row and no name.
  show(
    ["location", 31, 1, true],
    ["location", 32, NONE],
    ["market", 7, 0],
    ["country", 11, 0],
    ["country", 12, 1],
  );
  const html = renderToStaticMarkup(<FilterLine />);
  expect(items(html)).toEqual(["France", "Navarra", "Lübeck market", "\u2212without Paris"]);
  expect(html).toContain('aria-label="Remove Lübeck market from the filter"');
  expect(html).toContain('aria-label="Include Paris again"');

  show(["market", 7, 0]);
  expect(items(renderToStaticMarkup(<FilterLine />))).toEqual(["Lübeck"]);
});

it("names the filter in few words", () => {
  show(["country", 12, 1], ["country", 11, 0], ["location", 31, 1, true]);
  expect(textOf(renderToStaticMarkup(<FilterName />))).toBe("France, Navarra +1");
  show(["country", 12, 1], ["location", 31, 1, true]);
  expect(textOf(renderToStaticMarkup(<FilterName />))).toBe("France \u2212without Paris");
});
