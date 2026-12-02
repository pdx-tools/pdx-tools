import { describe, expect, it } from "vitest";
import { compareNames } from "./tanstack-table";

describe("compareNames", () => {
  it("sorts letters with marks beside their base letters", () => {
    const names = ["Zadar", "Ōsaka", "Đakovo", "Ākra", "Delhi", "Bruges"];
    expect([...names].sort(compareNames)).toEqual([
      "Ākra",
      "Bruges",
      "Đakovo",
      "Delhi",
      "Ōsaka",
      "Zadar",
    ]);
  });
});
