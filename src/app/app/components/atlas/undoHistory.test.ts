import { expect, it } from "vitest";
import { UndoHistory } from "./undoHistory";

const START = { pick: [] as string[], mode: "political", date: 0, path: "" };
type Change = Partial<typeof START>;

/** The views that Undo shows after the presses, the first press's last */
function undone(...presses: Change[][]) {
  const history = new UndoHistory<typeof START, null>(START);
  let view = START;
  for (const changes of presses) {
    history.pressed(null);
    for (const change of changes) {
      view = { ...view, ...change };
      history.see(view);
    }
  }
  const views = [];
  for (let step = history.pop(); step; step = history.pop()) views.push(step.view);
  return views;
}

const pick = (name: string): Change[] => [{ pick: [name] }];
const dates = (...days: number[]): Change[] => days.map((date) => ({ date }));

it("goes back one press at a time, whatever the press changed", () => {
  const france = { ...START, pick: ["France"] };
  expect(
    undone(
      [{ pick: ["France"], path: "a page" }, { path: "" }],
      [{ mode: "control" }],
      [],
      [...dates(5, 9, 7)],
    ),
  ).toEqual([{ ...france, mode: "control" }, france, START]);
});

it("takes no step for a press that leads back to the same view", () => {
  expect(undone(pick("Milan"), pick("Milan"), dates(5, 9, 0))).toEqual([START]);
  // The drag that came back can go out again.
  expect(undone(dates(5, 0, 9))).toEqual([START]);
});

it("takes all moves of the date in a row as one step", () => {
  const moves = [dates(1, 2), dates(3), [], dates(4)];
  expect(undone(...moves)).toEqual([START]);
  expect(undone(...moves, pick("France"), dates(7))).toEqual([
    { ...START, pick: ["France"], date: 4 },
    { ...START, date: 4 },
    START,
  ]);
});
