import { expect, it } from "vitest";
import { csvLine } from "./csv";

it("quotes special characters and neutralizes spreadsheet formulas", () => {
  expect(csvLine(["=HYPERLINK(1)", "a,b", 'say "hi"', -5, "1444-11-11"])).toBe(
    `'=HYPERLINK(1),"a,b","say ""hi""",-5,1444-11-11\n`,
  );
  expect(csvLine(["\t=1+1", "\r=1+1", "a\rb", "+cmd", "-1", "@sum"])).toBe(
    `'\t=1+1,"'\r=1+1","a\rb",'+cmd,'-1,'@sum\n`,
  );
});
