import { useRef } from "react";
import type React from "react";

type Offset = { dx: number; dy: number };

/**
 * A handle that is dragged and pressed. The pointer stays with the handle
 * until it is let go, and offsets count from where it went down. A second
 * finger neither starts a drag nor moves the one of the first.
 *
 * A press is whole at pointerup: with no move it is a press, and with one it
 * is a drag. A touch drag fires no click, and Chromium drops the click of the
 * next tap too, so a press never waits for one. The handle may have moved by
 * then, so a tap's click would press what is now under the finger, and
 * touchend cancels it.
 */
export function usePointerDrag({
  slip = 2,
  onStart,
  onMove,
  onEnd,
  onCancel,
  onPress,
}: {
  /** How far a mouse can move in a press, in px */
  slip?: number;
  onStart?: () => void;
  onMove: (offset: Offset) => void;
  /** The pointer let go after a drag. */
  onEnd: (offset: Offset) => void;
  /** The browser took the pointer away: undo the drag. */
  onCancel: () => void;
  /** The pointer let go where it went down, at `time` in milliseconds. */
  onPress: (time: number) => void;
}) {
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const offset = (from: { x: number; y: number }, event: React.PointerEvent): Offset => ({
    dx: event.clientX - from.x,
    dy: event.clientY - from.y,
  });

  return {
    onPointerDown: (event: React.PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { x: event.clientX, y: event.clientY, moved: false };
      onStart?.();
    },
    onPointerMove: (event: React.PointerEvent) => {
      const from = start.current;
      if (!from || !event.isPrimary) return;
      const moved = offset(from, event);
      // A finger is never quite still.
      from.moved ||= Math.hypot(moved.dx, moved.dy) > (event.pointerType === "mouse" ? slip : 6);
      if (from.moved) onMove(moved);
    },
    onPointerUp: (event: React.PointerEvent) => {
      if (!event.isPrimary) return;
      const from = start.current;
      start.current = null;
      if (!from) return;
      if (from.moved) onEnd(offset(from, event));
      else onPress(event.timeStamp);
    },
    onPointerCancel: (event: React.PointerEvent) => {
      if (!start.current || !event.isPrimary) return;
      start.current = null;
      onCancel();
    },
    onTouchEnd: (event: React.TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    },
  };
}
