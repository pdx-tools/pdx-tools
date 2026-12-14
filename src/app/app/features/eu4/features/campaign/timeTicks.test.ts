import { expect, it } from "vitest";
import { dayNumber } from "@/features/timeline/date";
import { timeTicks } from "./timeTicks";

it("puts ticks on round years, or on months for saves within one year", () => {
  const long = timeTicks(
    dayNumber({ year: 1444, month: 11, day: 11 }),
    dayNumber({ year: 1527, month: 1, day: 27 }),
  );
  expect(long.ticks.map(long.label)).toEqual([
    "1450",
    "1460",
    "1470",
    "1480",
    "1490",
    "1500",
    "1510",
    "1520",
  ]);

  // Two saves in June.
  const short = timeTicks(
    dayNumber({ year: 1444, month: 5, day: 27 }),
    dayNumber({ year: 1444, month: 7, day: 5 }),
  );
  expect(short.ticks.map(short.label)).toEqual(["1444 Jun", "1444 Jul"]);

  // Two saves in one month.
  const days = timeTicks(
    dayNumber({ year: 1444, month: 3, day: 12 }),
    dayNumber({ year: 1444, month: 3, day: 16 }),
  );
  expect(days.ticks.map(days.label)).toEqual(["1444 Mar 12", "1444 Mar 16"]);
});

it("labels month ticks with their month, so a dense zoom repeats no year", () => {
  const { ticks, label } = timeTicks(
    dayNumber({ year: 1445, month: 2, day: 1 }),
    dayNumber({ year: 1446, month: 5, day: 1 }),
  );
  expect(ticks.map(label)).toEqual([
    "1445 Mar",
    "1445 May",
    "1445 Jul",
    "1445 Sep",
    "1445 Nov",
    "1446 Jan",
    "1446 Mar",
    "1446 May",
  ]);
});
