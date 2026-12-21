import { expect, it } from "vitest";
import { copyName, parseCopyName } from "./keptSaves";

const copy = {
  written: 1766000000123,
  date: "1502-03-01",
  size: 5_123_456,
  tag: "D01",
  country: "萨卢佐",
  name: "mp_Кастилия 1502.eu4",
};

it("finds what a copy is of in its name", () => {
  expect(parseCopyName(copyName(copy), copy.size)).toEqual(copy);
});

it("keeps the parts apart when the save's text has separators", () => {
  const name = copyName({ ...copy, country: "A/B~C", name: `${"long ".repeat(60)}..\\~1.eu4` });
  expect(name).not.toMatch(/[/\\]/);
  const parsed = parseCopyName(name, copy.size);
  expect(parsed).toMatchObject({ date: copy.date, country: "A_B_C" });
  expect(parsed?.name).toMatch(/__1\.eu4$/);
});

it("takes a file that was cut short for no copy", () => {
  expect(parseCopyName(copyName(copy), copy.size - 1)).toBeNull();
});
