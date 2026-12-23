import { expect, it } from "vitest";
import { fold } from "./fold";

it("leaves out accents and apostrophes", () => {
  expect(fold("Łódź")).toBe("lodz");
  expect(fold("Xī'ān")).toBe("xian");
});
