import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { StatBreakdown, StatGroup } from "@/wasm/wasm_eu4";
import { StatLedger, StatTotalText } from "./StatLedger";

const group = (x: Partial<StatGroup>): StatGroup => ({
  label: "Modifiers",
  op: "mul",
  sum: 0,
  lines: [],
  ...x,
});

const stat = (groups: StatGroup[], x: Partial<StatBreakdown> = {}): StatBreakdown => ({
  stat: "Development cost",
  subject: "Delhi",
  better: "lower",
  digits: 0,
  total: 41,
  base: { label: "Base", value: 50 },
  groups,
  ...x,
});

const bound = (sum: number) => ({ sum, uncapped: sum, capped: false });

/** The cells of each row */
function rows(element: ReactElement) {
  const text = (html: string) => html.replaceAll(/<[^>]*>/g, "");
  const markup = renderToStaticMarkup(element);
  return Array.from(markup.matchAll(/<tr.*?<\/tr>/g), ([row]) =>
    Array.from(row.matchAll(/<(th|td).*?<\/\1>/g), ([cell]) => text(cell)),
  );
}

test("the only group with lines shows its sum", () => {
  const breakdown = stat([
    group({ label: "Development cost modifier" }),
    group({
      sum: -0.063,
      lines: [
        { name: "Economic ideas", value: -0.2 },
        { name: "Devastation", value: 0.037 },
        { name: "Arid", value: 0.1 },
      ],
    }),
  ]);

  expect(rows(<StatLedger breakdown={breakdown} />)).toEqual([
    ["Base", "50"],
    ["Modifiers −6.3%"],
    ["Economic ideas", "−20%"],
    ["Devastation", "+3.7%"],
    ["Arid", "+10%"],
  ]);
});

test("groups that compound show factors", () => {
  const breakdown = stat([
    group({ label: "Reform", sum: -0.05, lines: [{ name: "Inward Focus", value: -0.05 }] }),
    group({ sum: 0.76, lines: [{ name: "Jungle", value: 0.76 }] }),
  ]);

  expect(rows(<StatLedger breakdown={breakdown} />)).toEqual([
    ["Base", "50"],
    ["Reform ×0.95"],
    ["Inward Focus", "−5%"],
    ["Modifiers ×1.76"],
    ["Jungle", "+76%"],
  ]);
});

test("a group named like its stat has no row", () => {
  const missionaries = group({
    label: "Missionaries",
    op: "count",
    sum: 1,
    lines: [{ name: "Church", value: 1 }],
  });
  const of = (groups: StatGroup[]) =>
    rows(<StatLedger breakdown={stat(groups, { stat: "Missionaries", base: undefined })} />);

  expect(of([missionaries])).toEqual([["Church", "+1"]]);
  // Unless another group needs to be told from it
  const other = group({ lines: [{ name: "Reform", value: 0.1 }] });
  expect(of([missionaries, other])).toContainEqual(["Missionaries +1"]);
});

test("a cap shows what it limits, as percentages even among factors", () => {
  const breakdown = stat(
    [
      group({ label: "Reform", sum: -0.05, lines: [{ name: "Inward Focus", value: -0.05 }] }),
      group({
        sum: -0.9,
        cap: { limit: -0.9, uncapped: -0.94 },
        bounds: { lo: bound(-0.9), hi: bound(-0.84) },
        lines: [
          { name: "Ideas", value: -0.94 },
          { name: "Siege", value: 0.1, uncertain: true },
        ],
      }),
    ],
    { cap: { limit: 999, uncapped: 1200 } },
  );

  const actual = rows(<StatLedger breakdown={breakdown} />);
  expect(actual).toContainEqual(["Modifiers −94% →limited to −90%"]);
  expect(actual).toContainEqual(["Range −90% to −84%"]);
  expect(actual).toContainEqual(["Limit 1,200 →limited to 999"]);
});

test("uncertain lines end their group with the range of its sum", () => {
  const uncertain = (hi: number) =>
    stat([
      group({
        sum: 0.76,
        bounds: { lo: bound(0.66), hi: bound(hi) },
        lines: [
          { name: "Land Reform", value: -0.1, uncertain: true },
          { name: "Jungle", value: 0.76 },
        ],
      }),
    ]);

  expect(rows(<StatLedger breakdown={uncertain(0.81)} />).slice(2)).toEqual([
    ["Jungle", "+76%"],
    ["May apply: Land Reform", "−10%"],
    ["Range +66% to +81%"],
  ]);
  expect(rows(<StatLedger breakdown={uncertain(0.66)} />)).not.toContainEqual([
    expect.stringMatching("Range"),
  ]);
});

test("a line tells when it ends, or else what it is from", () => {
  const breakdown = stat([
    group({
      lines: [
        { name: "Golden Era", value: -0.1, until: "1508-05-31" },
        { name: "Cloth", value: -0.1, kind: "trade-good" },
        { name: "Center of Trade", value: -0.05, kind: "center-of-trade", until: "1508-12-01" },
        { name: "Free Cities", value: -0.1, kind: "idea", uncertain: true },
        { name: "Verden", value: -0.1, subject_type: "vassal" },
      ],
    }),
  ]);

  expect(rows(<StatLedger breakdown={breakdown} />).slice(2)).toEqual([
    ["Golden Era\u2002until May 1508", "−10%"],
    ["Cloth\u2002trade good", "−10%"],
    ["Center of Trade\u2002until Dec 1508", "−5%"],
    ["Verden\u2002vassal", "−10%"],
    ["May apply: Free Cities\u2002idea", "−10%"],
  ]);
});

test("editing replaces the adjustment of the province only", () => {
  const breakdown = stat([
    group({ label: "Reform", lines: [{ name: "Inward Focus", value: -0.05 }] }),
    group({
      lines: [
        { name: "Your adjustment", value: -0.2, user: "province" },
        { name: "Country-wide adjustment", value: 0.1, user: "country" },
        { name: "Jungle", value: 0.05 },
      ],
    }),
  ]);
  const editor = (
    <tr>
      <td>editor</td>
    </tr>
  );

  expect(rows(<StatLedger breakdown={breakdown} adjustment={editor} />)).toEqual([
    ["Base", "50"],
    ["Reform ×1.00"],
    ["Inward Focus", "−5%"],
    ["Modifiers ×1.00"],
    ["Jungle", "+5%"],
    ["Country-wide adjustment", "+10%"],
    ["editor"],
  ]);

  // Even a province without modifiers can be adjusted
  const bare = stat([group({})]);
  expect(rows(<StatLedger breakdown={bare} adjustment={editor} />)).toContainEqual(["editor"]);
});

test("a line that raises what is better low is adverse", () => {
  const adverse = (better: StatBreakdown["better"]) =>
    renderToStaticMarkup(
      <StatLedger
        breakdown={stat([group({ lines: [{ name: "Arid", value: 0.1 }] })], { better })}
      />,
    ).includes("rose");

  expect(adverse("lower")).toBe(true);
  expect(adverse("higher")).toBe(false);
});

test("a total has the digits of its stat, and a range reads as words", () => {
  expect(renderToStaticMarkup(<StatTotalText total={7.26} digits={1} />)).toBe("7.3");
  expect(renderToStaticMarkup(<StatTotalText total={7} range={[4, 7]} digits={1} />)).toBe(
    '<span aria-hidden="true">4.0–7.0</span><span class="sr-only">4.0 to 7.0</span>',
  );
});

test("a percentage shows its sign on the total and the base", () => {
  expect(renderToStaticMarkup(<StatTotalText total={108.4} digits={1} percent />)).toBe("108.4%");
  const breakdown = stat([group({ sum: 0.084, lines: [{ name: "Absolutism", value: 0.084 }] })], {
    stat: "Discipline",
    digits: 1,
    percent: true,
    base: { label: "Base", value: 100 },
  });
  expect(rows(<StatLedger breakdown={breakdown} />)).toEqual([
    ["Base", "100.0%"],
    ["Modifiers +8.4%"],
    ["Absolutism", "+8.4%"],
  ]);
});

test("the lines that add up to a percentage are percentages", () => {
  const lines = [{ name: "Hungarian ideas", value: 0.2 }];
  const breakdown = stat([group({ op: "count", sum: 0.2, lines })], {
    stat: "Cavalry combat ability",
    digits: 1,
    percent: true,
    base: undefined,
  });
  expect(rows(<StatLedger breakdown={breakdown} />)).toEqual([
    ["Modifiers +20%"],
    ["Hungarian ideas", "+20%"],
  ]);
});
