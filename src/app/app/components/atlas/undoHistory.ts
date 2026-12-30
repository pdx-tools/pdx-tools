import { dequal } from "@/lib/dequal";

/** The parts of a view that Undo takes back. They are plain values: equal ones are the same view. */
export interface UndoView {
  /** The selection */
  pick: unknown;
  /** The map mode */
  mode: string;
  /** The date or the two dates of the rule */
  date: unknown;
  /** The pages opened in the panel */
  path: unknown;
}

const isSamePlace = (a: UndoView, b: UndoView) => dequal(a.pick, b.pick) && dequal(a.path, b.path);
const isSame = (a: UndoView, b: UndoView) =>
  a.mode === b.mode && isSamePlace(a, b) && dequal(a.date, b.date);

const LIMIT = 100;

/**
 * The views that Undo goes back to. A step is all that one press changes, so a
 * pick that also closes a page is one. All moves of the date in a row are one
 * step, whatever moves it: a drag, keys or a playback. What ends where it began
 * is none.
 */
export class UndoHistory<View extends UndoView, Camera> {
  private steps: { view: View; camera: Camera }[] = [];
  private press = 0;
  /** Null before the first press, when nothing is the reader's doing */
  private camera: { at: Camera } | null = null;
  /** A press whose changes are no step */
  private skipped = -1;
  /** The step that further changes can join */
  private open: { press: number; isDate: boolean } | null = null;

  private isRestoring = false;
  private listeners = new Set<() => void>();

  constructor(private view: View) {}

  readonly hasSteps = () => this.steps.length > 0;

  /** Tells when `hasSteps` can have changed. */
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The reader pressed a key or the pointer, with the camera there. */
  pressed(camera: Camera) {
    this.press += 1;
    this.camera = { at: camera };
  }

  /** What the last press changes is no step. */
  skip() {
    this.skipped = this.press;
  }

  /** The view as it is now */
  see(view: View) {
    const { view: before, camera, open, press } = this;
    this.view = view;
    if (isSame(view, before)) return;
    if (!camera || this.isRestoring || this.skipped === press) {
      this.open = null;
      return;
    }

    const isDate = isSamePlace(view, before) && view.mode === before.mode;
    const joins = open !== null && (open.press === press || (isDate && open.isDate));
    // A run keeps its first press, so what a later press picks during a playback is a step.
    this.open = joins ? { press: open.press, isDate: isDate && open.isDate } : { press, isDate };
    if (!joins) {
      this.steps.push({ view: before, camera: camera.at });
      if (this.steps.length > LIMIT) this.steps.shift();
      this.changed();
    } else if (isSame(view, this.steps[this.steps.length - 1].view)) {
      this.steps.pop();
      this.open = null;
      this.changed();
    }
  }

  /**
   * The view to go back to, with the camera if the step is to another place: a map mode and a date
   * leave the reader where they are. Until `restored`, what changes is the way there and no step.
   */
  pop(): { view: View; camera: Camera | null } | undefined {
    const last = this.steps.pop();
    const step = last && isSamePlace(last.view, this.view) ? { ...last, camera: null } : last;
    this.open = null;
    this.isRestoring = step !== undefined;
    this.changed();
    return step;
  }

  restored() {
    this.isRestoring = false;
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }
}
