import { expect, it } from "vitest";
import type { War } from "@/wasm/wasm_eu5";
import { sidesOf } from "./figures";

it("shows a war from the side of a country in it", () => {
  const war = {
    score: -18,
    attacker: { countries: [{ country: 1 }] },
    defender: { countries: [{ country: 2 }] },
    largestBattle: { attackersWon: false },
  } as War;
  expect(sidesOf(war, 2)).toMatchObject([
    { name: "Own side", score: 18, wonBattle: true },
    { name: "Enemy side", score: -18, wonBattle: false },
  ]);
});
