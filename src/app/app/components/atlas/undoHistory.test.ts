import { expect, it } from "vitest";
import { UndoHistory } from "./undoHistory";

const START = { pick: [] as string[], mode: "political" as unknown, date: 0, path: "" };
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
  // A mode that is a new object each time is still the same.
  const shaded = (date: number) => ({ date, mode: { land: "France" } });
  expect(undone([shaded(0)], [shaded(1)], [shaded(2), shaded(3)])).toEqual([
    { ...START, ...shaded(0) },
    START,
  ]);
  // A map mode without a history also changes the date, and is no part of the run.
  expect(undone(dates(1), dates(2), [{ mode: "control", date: 0 }])).toEqual([
    { ...START, date: 2 },
    START,
  ]);
});

it("takes a pick during a playback as a step of its own", () => {
  const playing = { date: 3 };
  expect(undone(dates(1, 2), [playing, { pick: ["France"] }, { date: 4 }])).toEqual([
    { ...START, ...playing },
    START,
  ]);
});

it("gives the camera back for another place, and not for a map mode or a date", () => {
  const history = new UndoHistory<typeof START, string>(START);
  const changes: [string, Change][] = [
    ["before France", { pick: ["France"] }],
    ["before control", { mode: "control" }],
    ["before political", { mode: "political" }],
    ["before the date", { date: 1 }],
  ];
  let view = START;
  for (const [camera, change] of changes) {
    history.pressed(camera);
    history.see((view = { ...view, ...change }));
  }
  for (const mode of ["political", "control", "political"]) {
    expect(history.pop()?.camera).toBeNull();
    history.see({ ...START, pick: ["France"], mode });
    history.restored();
  }
  expect(history.pop()?.camera).toBe("before France");
});

it("takes what overtakes Undo as a step from the view that Undo was going to", () => {
  const history = new UndoHistory<typeof START, string>(START);
  const day = { ...START, date: 1 };
  history.pressed("at the start");
  history.see(day);
  history.pressed("at Undo");
  history.pop();
  history.see(START);
  history.pressed("at England");
  history.see({ ...START, pick: ["England"] });
  history.restored();
  expect(history.pop()).toEqual({ view: START, camera: "at England" });
  // A second press of Undo on the way is no step.
  history.pressed("at Undo");
  history.see(START);
  history.restored();
  expect(history.hasSteps()).toBe(false);
});
