import { expect, it } from "vitest";
import { sumRows } from "./tableModel";
import type { Column } from "./tableModel";

it("makes a total rate from its sums, and none with an unrecorded part", () => {
  type Row = { people: number; births: number | null };
  const rate = {
    sum: { of: (row) => row.births, per: (row) => row.people },
  } as Column<Row>;
  const rows: Row[] = [
    { people: 100, births: 10 },
    { people: 900, births: 20 },
  ];
  expect(sumRows(rows, rate)).toBe(0.03);
  expect(sumRows([...rows, { people: 500, births: null }], rate)).toBeNull();
});
