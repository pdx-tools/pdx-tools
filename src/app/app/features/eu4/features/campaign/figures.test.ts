import { expect, it } from "vitest";
import { campaignFigures, csvSuffix, figureOf } from "./figures";

it("keeps each family's last option", () => {
  const chosen = { mana: "mana-banked", military: "mana-use" } as const;
  expect(figureOf("mana", chosen)).toBe("mana-banked");
  // A choice that is not of the family falls back to its first figure.
  expect(figureOf("military", chosen)).toBe("army");
});

it("names the chosen option in the CSV's file name", () => {
  expect(csvSuffix("autonomy-development")).toBe("-campaign-development-autonomy-adjusted.csv");
  expect(csvSuffix("development-distribution")).toBe("-campaign-development-distribution.csv");
  expect(csvSuffix("navy")).toBe("-campaign-military-navy.csv");
  expect(csvSuffix("casualties")).toBe("-campaign-casualties.csv");
});

it("never writes a value just under zero as -0", () => {
  const { format, fine } = campaignFigures["mana-banked"];
  expect(format(-0.3)).toBe("0");
  expect(format(-1.2)).toBe("-1");
  expect(fine(-0.001, 2)).toBe("0.00");
});
