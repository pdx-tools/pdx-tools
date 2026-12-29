import { SharedCanvasEventAction } from "@/lib/canvas_courier";
import type { SharedCanvasDecodedEvent, SharedCanvasEventType } from "@/lib/canvas_courier";

type Point = { x: number; y: number };
type PointerInput = Pick<
  Extract<SharedCanvasDecodedEvent, { type: typeof SharedCanvasEventType.Pointer }>,
  "action" | "pointerId" | "x" | "y" | "timestamp"
>;

/** What the fingers on the map do, at a point in CSS pixels of the canvas */
export type TouchGesture = { at: Point } & (
  | { kind: "tap" }
  /** One finger stayed down in its place. It is still down. */
  | { kind: "hold" }
  /** The fingers take hold of the map anew, at the middle between them. */
  | { kind: "grab" }
  /**
   * The middle between the fingers moved. `scale` is their distance apart as
   * a multiple of the distance at the last grab.
   */
  | { kind: "move"; scale: number }
);

/** A finger rolls by a few pixels in a tap. Android allows 8 and iOS 10. */
const TAP_SLIP = 10;

/** The time of a long press on Android and iOS, in milliseconds */
const HOLD_MS = 500;

/**
 * Tells what the fingers on the map do. The map follows from the first pixel,
 * so a tap that slips moves it too, and picks what is then under the finger.
 * Where the map cannot pan, that can be the land beside. Any number of fingers
 * moves the map, and one that joins or lifts only takes a new hold, so nothing
 * jumps.
 */
export class TouchGestures {
  private fingers = new Map<number, Point>();
  /**
   * The only finger so far, until it moves away. `timestamp` is when it came
   * down, and `since` when that was known here.
   */
  private press: { at: Point; timestamp: number; since: number; isHeld: boolean } | null = null;
  /** The distance between the fingers at the last grab, or null after a hold, which moves nothing. */
  private grabSpread: number | null = null;

  /**
   * `now` must come from the clock that `held` gets. A busy page reports a lift
   * late, so a hold can come before the tap that it was. The tap still follows.
   */
  handle({ action, pointerId, x, y, timestamp }: PointerInput, now: number): TouchGesture | null {
    const at = { x, y };
    if (action === SharedCanvasEventAction.Down) {
      this.fingers.set(pointerId, at);
      this.press = this.fingers.size === 1 ? { at, timestamp, since: now, isHeld: false } : null;
      return this.grab();
    }

    // The browser also reports that a lifted finger left.
    if (!this.fingers.has(pointerId)) return null;

    const { press } = this;
    if (action === SharedCanvasEventAction.Move) {
      this.fingers.set(pointerId, at);
      if (press !== null && Math.hypot(x - press.at.x, y - press.at.y) > TAP_SLIP) {
        this.press = null;
      }
      if (this.grabSpread === null) return null;
      const { middle, spread } = this.measure();
      return { kind: "move", at: middle, scale: spread / this.grabSpread };
    }

    const { middle } = this.measure();
    this.fingers.delete(pointerId);
    this.press = null;
    if (press !== null) {
      const isTap =
        action === SharedCanvasEventAction.Up &&
        (!press.isHeld || timestamp - press.timestamp < HOLD_MS);
      return isTap ? { kind: "tap", at: middle } : null;
    }
    return this.fingers.size > 0 && this.grabSpread !== null ? this.grab() : null;
  }

  /** The hold that is due by `now`, once */
  held(now: number): TouchGesture | null {
    const { press } = this;
    if (press === null || press.isHeld || now - press.since < HOLD_MS) return null;
    press.isHeld = true;
    this.grabSpread = null;
    return { kind: "hold", at: this.measure().middle };
  }

  clear() {
    this.fingers.clear();
    this.press = null;
  }

  private grab(): TouchGesture {
    const { middle, spread } = this.measure();
    this.grabSpread = spread;
    return { kind: "grab", at: middle };
  }

  /** The middle of the fingers and their mean distance to it, which is never 0 */
  private measure() {
    const fingers = [...this.fingers.values()];
    const mean = (of: (finger: Point) => number) =>
      fingers.reduce((sum, finger) => sum + of(finger), 0) / fingers.length;
    const middle = { x: mean((finger) => finger.x), y: mean((finger) => finger.y) };
    const spread = mean((finger) => Math.hypot(finger.x - middle.x, finger.y - middle.y));
    return { middle, spread: Math.max(spread, 1) };
  }
}
