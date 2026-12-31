import { expect, it } from "vitest";
import { SharedCanvasEventAction } from "@/lib/canvas_courier";
import { TouchGestures } from "./touchGestures";

const ACTIONS = {
  down: SharedCanvasEventAction.Down,
  move: SharedCanvasEventAction.Move,
  up: SharedCanvasEventAction.Up,
  leave: SharedCanvasEventAction.Leave,
  hold: SharedCanvasEventAction.Hold,
};

/**
 * A step is `<action> <finger> <x>`, and its time if that is not 0. A hold has
 * the time of its press. A gesture is `<kind> <x>`, with the scale of a move.
 */
it.each([
  {
    name: "a tap that slips",
    steps: ["down 1 100", "move 1 110", "up 1 110", "leave 1 110"],
    gestures: ["grab 100", "move 110 1", "tap 110"],
  },
  {
    name: "a pan that comes back is no tap",
    steps: ["down 1 100", "move 1 111", "move 1 100", "up 1 100"],
    gestures: ["grab 100", "move 111 1", "move 100 1"],
  },
  {
    name: "a pan that rests is no hold",
    steps: ["down 1 100", "move 1 120", "hold 1 100", "up 1 120"],
    gestures: ["grab 100", "move 120 1"],
  },
  {
    name: "nothing moves after a hold, and its lift is no tap",
    steps: ["down 1 100", "move 1 105", "hold 1 100", "move 1 150", "up 1 150"],
    gestures: ["grab 100", "move 105 1", "hold 105"],
  },
  {
    name: "the hold of a tap comes during the next press",
    steps: ["down 1 100", "up 1 100", "down 1 200 300", "hold 1 100", "hold 1 200 300"],
    gestures: ["grab 100", "tap 100", "grab 200", "hold 200"],
  },
  {
    name: "a long press whose lift comes before its hold",
    steps: ["down 1 100", "up 1 100 800", "hold 1 100"],
    gestures: ["grab 100", "hold 100"],
  },
  {
    name: "a pinch goes on as a pan with the finger that stays",
    steps: ["down 1 100", "down 2 200", "move 2 300", "up 1 100", "move 2 310", "up 2 310"],
    gestures: ["grab 100", "grab 150", "move 200 2", "grab 300", "move 310 1"],
  },
  {
    name: "a third finger joins",
    steps: ["down 1 0", "down 2 60", "down 3 120", "move 3 300"],
    gestures: ["grab 0", "grab 30", "grab 60", "move 120 3"],
  },
  {
    name: "two fingers that only touch are no tap and no hold",
    steps: ["down 1 100", "down 2 200", "hold 1 100", "hold 2 200", "up 2 200", "up 1 100"],
    gestures: ["grab 100", "grab 150", "grab 100"],
  },
  {
    name: "the browser takes a finger away",
    steps: ["down 1 100", "leave 1 100", "hold 1 100", "down 2 50", "up 2 50"],
    gestures: ["grab 100", "grab 50", "tap 50"],
  },
])("$name", ({ steps, gestures }) => {
  const touches = new TouchGestures();
  const seen = steps.flatMap((step) => {
    const [action, pointerId, x, timestamp = 0] = step.split(" ");
    const gesture = touches.handle({
      action: ACTIONS[action as keyof typeof ACTIONS],
      pointerId: Number(pointerId),
      x: Number(x),
      y: 0,
      timestamp: Number(timestamp),
    });
    if (gesture === null) return [];
    const text = `${gesture.kind} ${gesture.at.x}`;
    return gesture.kind === "move" ? `${text} ${gesture.scale}` : text;
  });
  expect(seen).toEqual(gestures);
});
