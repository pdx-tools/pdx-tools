import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";

/*
 * The atlas's controls. Only pressable things shade on hover, and ink fill
 * marks only the active state and a row's one commit.
 *
 * `cx` joins classes and does not merge them, so a color that a caller adds
 * may lose to the one here. A control in other colors is its own export.
 */

const buttonFrame = cx(
  "inline-flex h-[30px] items-center gap-1.5 border px-2.5 text-sm font-medium whitespace-nowrap",
  focusRing,
);

export const atlasButton = cx(
  buttonFrame,
  "border-edge bg-paper-2 text-ink",
  "hover:border-ink hover:bg-paper-3 active:bg-paper-4 aria-expanded:border-ink aria-expanded:bg-paper-3",
  "disabled:border-rule disabled:bg-paper-2 disabled:text-edge",
);

/** The button that commits, such as Share save: paper on ink. */
export const atlasCommitButton = cx(
  buttonFrame,
  "border-ink bg-ink text-paper-2 hover:bg-ink-2 active:bg-ink-2",
);

/** An icon whose glyph alone tells its state, as Play turns into Pause. */
export const atlasGlyphButton = cx(
  "inline-grid size-7 shrink-0 place-items-center text-ink",
  "hover:bg-hover active:bg-press disabled:bg-transparent disabled:text-edge",
  focusRing,
);

/** In the bottom margin a finger's target is as tall as a phone's margin. */
export const touchInRow = "pointer-coarse:h-10 pointer-coarse:min-w-10";

/**
 * On the control line under the date, a finger's target reaches over the date
 * and to the window's edge. The line has no room for wider buttons.
 */
export const touchOnLine =
  "relative pointer-coarse:min-h-7 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-top-3.5 pointer-coarse:after:-bottom-0.5";

/** An icon that fills with ink while it is pressed. */
export const atlasIconButton = cx(
  atlasGlyphButton,
  "aria-pressed:bg-ink aria-pressed:text-paper-2",
);

/** A control on the top margin's line: bare on the paper, and a finger's size under one. */
export const atlasLineButton = cx(
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 px-2 text-sm font-medium whitespace-nowrap text-ink",
  "hover:bg-hover active:bg-press disabled:bg-transparent disabled:text-edge aria-expanded:bg-hover",
  "pointer-coarse:h-11 pointer-coarse:min-w-11",
  focusRing,
);

/** A quiet text button, such as a crumb. */
export const atlasTextButton = cx(
  "inline-flex h-6 items-center gap-1 px-0.5 text-[13px] text-ink-2",
  "hover:bg-hover hover:text-ink aria-expanded:text-ink",
  focusRing,
);
