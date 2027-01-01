import type { MapTheme } from "@/components/atlas/colorScheme";
import type { MapReply, OverlayReply } from "./workers/game/game-module";
import type { LocationClickChangeEvent, CanvasPoint } from "@/features/map/map-module";
import type {
  BoxSelectOverlayRect,
  CursorHint,
  GameInstance,
  SaveCommands,
  SaveQueries,
  GradientConfig,
  DisplayData,
  PaletteGradients,
  SelectionSummaryData,
  TimelineData,
} from "./game-adapter";
import { addDays, addMonths, addYears, clampDate, daysBetween, sameDate } from "@/lib/gameDate";
import {
  TIMELAPSE_FPS,
  savedDatePlan,
  timelapsePlan,
  timelapseQuality,
} from "@pdx.tools/timelapse";
import { readDatePlateColors, readDatePlateFonts } from "@/features/timeline/datePlate";
import type { MapViewport, TimelapseFile, TimelapseOptions } from "@pdx.tools/timelapse";
import type {
  TimelapseProgress,
  TimelapseStatus,
  TimelinePlayback,
  TimelineStepUnit,
} from "@/features/timeline/controller";
import { eu5SaveFileUrl } from "./store/types";
import type { Eu5ParsedSave, Eu5SaveData, Eu5SaveInput } from "./store/types";
import { download } from "@/lib/download";
import type { DownloadProgress } from "@/lib/download";
import type {
  Eu5DateComponents,
  Eu5PlayerData,
  MapKey,
  MapMode,
  Paint,
  View,
} from "@/wasm/wasm_eu5";
import type { WasmCameraView, WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import { isAbortError } from "@/lib/abortController";
import { dequal } from "@/lib/dequal";
import { log } from "@/lib/log";
import { toPlaythroughId } from "@/features/campaign/types";
import type { PlaythroughId } from "@/features/campaign/types";
import { formatInt } from "@/lib/format";

type TimelapsePhase = "date" | "render" | "encode" | "hop" | "pace" | "finish";

/**
 * Where the time of a recording goes, one phase at a time, so the log can
 * say whether a slow export is the game worker, the render, the encoder, or
 * the messages between them.
 */
class TimelapseTiming {
  frames = 0;
  /** Frames that waited for the film's cadence; the rest ran unpaced. */
  paced = 0;
  private readonly start = performance.now();
  private readonly ms: Record<TimelapsePhase, number> = {
    date: 0,
    render: 0,
    encode: 0,
    hop: 0,
    pace: 0,
    finish: 0,
  };

  add(phase: TimelapsePhase, ms: number) {
    this.ms[phase] += ms;
  }

  /** Charge the time since `since` to `phase`; returns now, for the next lap. */
  lap(phase: TimelapsePhase, since: number): number {
    const now = performance.now();
    this.ms[phase] += now - since;
    return now;
  }

  summary(): string {
    const total = performance.now() - this.start;
    const per = (phase: TimelapsePhase) =>
      `${phase} ${(this.ms[phase] / Math.max(1, this.frames)).toFixed(1)}`;
    const phases: TimelapsePhase[] = ["date", "render", "encode", "hop", "pace"];
    return (
      `timelapse timing: ${this.frames} frames in ${(total / 1000).toFixed(1)}s ` +
      `(${(total / Math.max(1, this.frames)).toFixed(1)}ms/frame): ` +
      phases.map(per).join(" · ") +
      ` · finish ${(this.ms.finish / 1000).toFixed(2)}s · paced ${this.paced}/${this.frames}`
    );
  }
}

/** Playback rate of the campaign timeline: one campaign year per real second. */
export const TIMELINE_DAYS_PER_SECOND = 365;

export type { TimelineStepUnit, TimelinePlayback, TimelapseStatus };

/** How long the playhead takes to glide back to the campaign start, in ms. */
export const TIMELINE_REWIND_MS = 420;

export type TimelapseState = TimelapseProgress;

const TIMELAPSE_IDLE: TimelapseState = { status: "idle", frame: 0, frames: 0 };

/** A finished recording: the file and the extension it should be saved under. */
export type TimelapseRecording = TimelapseFile;

/** The saved dates of a campaign, for a film of them. */
export type SavedDateRecording = {
  /** The snapshots of the saved dates, in date order. */
  snapshots: { id: string; date: Eu5DateComponents }[];
  /**
   * Paint a snapshot into the overlay. Resolves false when the map did not
   * accept the frame.
   */
  present: (snapshotId: string) => Promise<boolean>;
};

/** One step of a recording: the date its plate shows, and how many frames the film holds it. */
type RecordingStep = { date: Eu5DateComponents; repeat: number };

export interface AppState {
  /** The mode whose borders, names and hover the map has, also under another kind of `paint` */
  currentMapMode: MapMode;
  /** What the colors of the map stand for */
  paint: Paint;
  /** The key of a paint that is not a map mode */
  mapKey: MapKey | null;
  hoverDisplayData: DisplayData | null;
  isGeneratingScreenshot: boolean;
  ownerBordersEnabled: boolean;
  /** The names of realms, religions or markets show on the map. */
  mapNamesVisible: boolean;
  paletteGradients: PaletteGradients;
  mapModeGradient: GradientConfig | null;
  selectionState: SelectionSummaryData | null;
  /** Bumps on any change to the selected locations. */
  selectionRevision: number;
  /** Bumps when the user changes the selection, not when the timeline moves it. */
  userSelectionRevision: number;
  /** Where on the canvas a press on the map made the selection. Null when anything else made it. */
  selectionPress: CanvasPoint | null;
  boxSelectRect: BoxSelectOverlayRect | null;
  cursorHint: CursorHint;
  timeline: TimelineData;
  /**
   * The date the user asked for. Updates on every drag frame, ahead of the
   * map, which follows at the pace the worker can render.
   */
  timelineDate: Eu5DateComponents;
  /**
   * The date the map shows. Lags `timelineDate` during a drag. The map is
   * live, and every map mode valid, when this is the timeline end.
   */
  timelineMapDate: Eu5DateComponents;
  timelinePlayback: TimelinePlayback;
  timelapse: TimelapseState;
  /**
   * Where the live map is looking, in world units. Null until the first
   * frame has rendered.
   */
  mapViewport: MapViewport | null;
}

export type AppStateListener = (state: AppState) => void;

export interface AppTriggers {
  connectMapFrames(id: string, port: MessagePort | null): Promise<void>;
  getMapLayoutKey(): Promise<string>;
  /**
   * Show a snapshot over the loaded save, which does not change. The reply
   * tells if the map accepted the frame.
   */
  presentOverlay(snapshotId: string, mode: MapMode, token: number): Promise<OverlayReply>;
  /** Stop the snapshot paint in progress, if there is one. */
  stopOverlay(): Promise<void>;
  /** Show the loaded save again. Frames with an older token have no effect. */
  clearOverlay(token: number): Promise<void>;
  /** Send map clicks to `onClick`, and ignore hover and box select. Null ends this. */
  setInputGate(onClick: ((event: LocationClickChangeEvent) => void) | null): Promise<void>;
  /**
   * Show what the map of this save showed before, and then apply a click. An AbortError says that
   * a later change won, such as a click while the map still drew this.
   */
  restoreView(view: View, click?: LocationClickChangeEvent): Promise<void>;
  /** Show what the map of another save of the campaign showed, and then apply a click. */
  carryIn(view: View, click?: LocationClickChangeEvent): Promise<void>;
  /** Change what the colors of the map stand for. A recording refuses it. */
  paint(paint: Paint): Promise<void>;
  /**
   * Show the map on a date. Calls coalesce: only the latest date renders.
   * The save date returns the map to the live state and keeps the map mode.
   */
  setTimelineDate(date: Eu5DateComponents): void;
  stepTimeline(unit: TimelineStepUnit, direction: 1 | -1): void;
  pauseTimeline(): void;
  toggleTimelinePlayback(): void;
  /**
   * Record the whole campaign to a video file. Resolves with the file, or
   * with null when the recording was stopped before it finished.
   */
  recordTimelapse(options: TimelapseOptions): Promise<TimelapseRecording | null>;
  /**
   * Record the saved dates of a campaign to a video file, each as a still
   * over the loaded save. Resolves like `recordTimelapse`. The overlay stays
   * on the last date; the caller puts back what the map showed before.
   */
  recordSavedDates(
    options: TimelapseOptions,
    recording: SavedDateRecording,
  ): Promise<TimelapseRecording | null>;
  /** Stop a recording in progress and discard what it had encoded. */
  stopTimelapse(): void;
  generateScreenshot(fullResolution: boolean): Promise<Blob>;
  setOwnerBorders(visible: boolean): void;
  setMapNamesVisible(visible: boolean): void;
  /** Print the map on the page's paper, sea and ink. Game colors do not change. */
  setMapTheme(theme: MapTheme): void;
  /** Zoom in (positive steps) or out about a point of the canvas, in CSS pixels. */
  zoomMap(point: { x: number; y: number }, steps: number): void;
  /** Show the whole map. */
  fitWholeMap(): void;
  jumpToLocation(locationIdx: number, insets: WasmViewportInsets): Promise<void>;
  /** Where the map looks, for the way back from a jump. */
  mapView(): Promise<WasmCameraView>;
  /** Undo the jumps since `view`. The map stays where it is if the reader has moved it since. */
  returnToView(view: WasmCameraView): Promise<void>;
  /** Frame the focused location, else the main land of the selection. */
  frameSubject(insets: WasmViewportInsets): Promise<void>;
  /** Bring the point of the canvas a press was at into the clear area, unless it is there already. */
  revealPress(at: CanvasPoint, insets: WasmViewportInsets): Promise<void>;
}

/** Only ownership has a history in the save, so only the political map can show a past date. */
export function isHistoricalMapMode(mode: MapMode): boolean {
  return mode === "political";
}

/** True when the map shows the save date, so every map mode is valid. */
export function isTimelineLive(state: Pick<AppState, "timeline" | "timelineMapDate">): boolean {
  return sameDate(state.timelineMapDate, state.timeline.end);
}

export interface AppEngine {
  /** Actions that change the map view or the engine state. */
  trigger: AppTriggers;
  queries: SaveQueries;
  commands: SaveCommands;
  state: AppState;
  subscribe(listener: AppStateListener): () => void;
  getState(): AppState;
  destroy(): void;
}

export class Eu5UIEngine implements AppEngine {
  private _state: AppState;
  private listeners: Set<AppStateListener> = new Set();

  /** The last date that was asked for, until the map has it */
  private wantedDate: Eu5DateComponents | null = null;
  private timelineInFlight = false;
  /** The date request in flight, so a recording can wait for it to settle. */
  private timelineRequest: Promise<void> | null = null;
  private playbackFrame: number | null = null;
  private rewindTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set by `stopTimelapse`, read between frames of a recording. */
  private timelapseStopped = false;
  private destroyed = false;
  /** Of the reply that the state is from */
  private order = 0;
  private selectionGeneration = 0;

  readonly queries: SaveQueries;
  readonly commands: SaveCommands;

  constructor(
    private gameInstance: GameInstance,
    paletteGradients: PaletteGradients,
    timeline: TimelineData,
    initialState?: Partial<AppState>,
  ) {
    this.queries = gameInstance.queries;
    this.commands = gameInstance.commands;
    this._state = {
      currentMapMode: "political",
      paint: { kind: "mode", mode: "political" },
      mapKey: null,
      hoverDisplayData: null,
      isGeneratingScreenshot: false,
      ownerBordersEnabled: true,
      mapNamesVisible: true,
      paletteGradients,
      mapModeGradient: null,
      selectionState: null,
      selectionRevision: 0,
      userSelectionRevision: 0,
      selectionPress: null,
      boxSelectRect: null,
      cursorHint: "default",
      timeline,
      timelineDate: timeline.end,
      timelineMapDate: timeline.end,
      timelinePlayback: "paused",
      timelapse: TIMELAPSE_IDLE,
      mapViewport: null,
      ...initialState,
    };

    // The map worker outlives a save, so it takes the names setting of each new one.
    this.gameInstance.showMapNames(this._state.mapNamesVisible);

    // Set up hover display data callback
    this.gameInstance.onHoverDisplayUpdate((data) => {
      this.updateState(() => ({
        hoverDisplayData: data,
      }));
    });

    this.gameInstance.onReply((reply) => void this.adopt(reply));

    this.gameInstance.onBoxSelectRectUpdate((rect) => {
      this.updateState(() => ({
        boxSelectRect: rect,
      }));
    });

    this.gameInstance.onCursorHintUpdate((hint) => {
      this.updateState(() => ({ cursorHint: hint }));
    });

    this.gameInstance.onViewportChange((viewport) => {
      this.updateState(() => ({ mapViewport: viewport }));
    });

    // Start hover tracking
    this.gameInstance.startHoverTracking();
  }

  public readonly trigger: AppTriggers = {
    connectMapFrames: (id, port) => this.gameInstance.connectMapFrames(id, port),
    getMapLayoutKey: () => this.gameInstance.getMapLayoutKey(),
    presentOverlay: (snapshotId, mode, token) =>
      this.gameInstance.presentOverlay(snapshotId, mode, token),
    stopOverlay: () => this.gameInstance.stopOverlay(),
    clearOverlay: (token) => this.gameInstance.clearOverlay(token),
    setInputGate: (onClick) => this.gameInstance.setInputGate(onClick),
    restoreView: (view, click) => this.show(this.gameInstance.restoreView(view, click)),
    carryIn: (view, click) => this.show(this.gameInstance.carryIn(view, click)),
    paint: (paint) => this.handlePaint(paint),
    setTimelineDate: (date) => this.handleSetTimelineDate(date),
    stepTimeline: (unit, direction) => this.handleStepTimeline(unit, direction),
    pauseTimeline: () => this.handlePauseTimeline(),
    toggleTimelinePlayback: () =>
      this.isTimelineRunning() ? this.handlePauseTimeline() : this.handlePlayTimeline(),
    recordTimelapse: (options) => this.handleRecordTimelapse(options),
    recordSavedDates: (options, recording) => this.handleRecordSavedDates(options, recording),
    stopTimelapse: () => this.handleStopTimelapse(),
    generateScreenshot: (fullResolution) => this.handleGenerateScreenshot(fullResolution),
    setOwnerBorders: (visible) => {
      this.gameInstance.setOwnerBorders(visible);
      this.updateState(() => ({ ownerBordersEnabled: visible }));
    },
    setMapNamesVisible: (visible) => {
      // The map worker can outlive this engine, and then it follows the next one.
      if (this.destroyed) return;
      this.gameInstance.showMapNames(visible);
      this.updateState(() => ({ mapNamesVisible: visible }));
    },
    setMapTheme: (theme) => this.gameInstance.setMapTheme(theme),
    zoomMap: (point, steps) => this.gameInstance.zoomAbout(point.x, point.y, steps),
    fitWholeMap: () => this.gameInstance.fitMap(),
    jumpToLocation: (locationIdx, insets) => this.gameInstance.jumpToLocation(locationIdx, insets),
    mapView: () => this.gameInstance.mapView(),
    returnToView: (view) => this.gameInstance.returnToView(view),
    frameSubject: (insets) => this.gameInstance.frameSubject(insets),
    revealPress: (at, insets) => this.gameInstance.revealPress(at, insets),
  };

  get state(): AppState {
    return { ...this._state };
  }

  subscribe(listener: AppStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): AppState {
    return this.state;
  }

  /** Release save resources while retaining the session workers. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.handlePauseTimeline();
    if (this.isTimelapseRunning()) {
      // Discard a recording that still depends on this save.
      this.timelapseStopped = true;
      void this.gameInstance.endTimelapseRecording();
    }
    this.gameInstance.stopHoverTracking();
    this.gameInstance.release();
    // The page shows this save until the next one loads, but its tooltip would no longer update.
    this.updateState(() => ({ hoverDisplayData: null }));
    this.listeners.clear();
  }

  private updateState(updater: (state: AppState) => Partial<AppState>): void {
    const updates = updater(this._state);
    this._state = { ...this._state, ...updates };
    this.notifyListeners();
  }

  private notifyListeners(): void {
    this.listeners.forEach((listener) => listener(this.state));
  }

  private async handlePaint(paint: Paint): Promise<void> {
    // A recording owns the map until it is done; another paint mid-film would
    // pull the date to the save and spoil what has been encoded.
    if (this.isTimelapseRunning()) return;
    const hasPast =
      paint.kind === "land" || (paint.kind === "mode" && isHistoricalMapMode(paint.mode));
    try {
      // What has no past pulls the map back to the save date, also from a date that waits.
      if (hasPast) this.adopt(await this.gameInstance.paint(paint));
      else await this.show(this.gameInstance.paint(paint));
    } catch (error) {
      if (!isAbortError(error)) console.error("Failed to paint the map:", error);
    }
  }

  /** Take a view that has its own date, which one that waits or a playback would replace. */
  private async show(reply: Promise<MapReply>): Promise<void> {
    this.wantedDate = null;
    this.handlePauseTimeline();
    if (!this.adopt(await reply)) throw new DOMException("A later change won", "AbortError");
  }

  /** Show on the page what the map shows. False for the reply to a change that a later one passed. */
  private adopt(reply: MapReply): boolean {
    if (reply.order <= this.order) return false;
    this.order = reply.order;
    const hasNewLand = reply.isPick || reply.selectionGeneration !== this.selectionGeneration;
    this.selectionGeneration = reply.selectionGeneration;
    // A playback replies with equal values many times a second, which are no change to the page.
    const keep = <T>(before: T, after: T) => (dequal(before, after) ? before : after);
    this.updateState((state) => ({
      currentMapMode: reply.mapMode,
      paint: keep(state.paint, reply.paint),
      mapKey: keep(state.mapKey, reply.key ?? null),
      mapModeGradient: keep(state.mapModeGradient, reply.gradient ?? null),
      selectionState: keep(state.selectionState, reply.selection),
      selectionRevision: state.selectionRevision + (hasNewLand ? 1 : 0),
      // A new date or paint keeps the selected entity, so the panel keeps its place.
      userSelectionRevision: state.userSelectionRevision + (reply.isPick ? 1 : 0),
      selectionPress: hasNewLand ? reply.press : state.selectionPress,
      timelineMapDate: reply.date,
      // The requested date stays ahead of the map while it waits.
      timelineDate: this.wantedDate ?? reply.date,
    }));
    return true;
  }

  private handleSetTimelineDate(date: Eu5DateComponents): void {
    const timeline = this._state.timeline;
    // Ignore window shortcuts while this engine awaits replacement.
    if (this.destroyed || !timeline.available || this.isTimelapseRunning()) return;
    const clamped = clampDate(date, timeline.start, timeline.end);
    if (sameDate(clamped, this._state.timelineDate) && !this.timelineInFlight) return;
    this.updateState((state) => ({
      timelineDate: clamped,
      // Any move off the save date ends the rest that follows playback.
      timelinePlayback: state.timelinePlayback === "ended" ? "paused" : state.timelinePlayback,
    }));

    // Coalesce: while the worker renders one date, remember only the newest
    // request, so a drag never queues a frame per pointer event.
    this.wantedDate = clamped;
    if (!this.timelineInFlight) this.timelineRequest = this.sendWantedDates();
  }

  private async sendWantedDates(): Promise<void> {
    this.timelineInFlight = true;
    while (this.wantedDate) {
      const date: Eu5DateComponents = this.wantedDate;
      let reply: MapReply | null = null;
      try {
        reply = await this.gameInstance.setTimelineDate(date);
      } catch (error) {
        console.error("Failed to set timeline date:", error);
      }
      if (this.wantedDate && sameDate(this.wantedDate, date)) this.wantedDate = null;
      if (reply) this.adopt(reply);
    }
    this.timelineInFlight = false;
  }

  private handleStepTimeline(unit: TimelineStepUnit, direction: 1 | -1): void {
    this.handlePauseTimeline();
    const from = this._state.timelineDate;
    const to =
      unit === "day"
        ? addDays(from, direction)
        : unit === "month"
          ? addMonths(from, direction)
          : addYears(from, direction);
    this.handleSetTimelineDate(to);
  }

  private isTimelineRunning(): boolean {
    const playback = this._state.timelinePlayback;
    return playback === "playing" || playback === "rewinding";
  }

  private handlePlayTimeline(): void {
    const timeline = this._state.timeline;
    if (
      this.destroyed ||
      !timeline.available ||
      this.isTimelineRunning() ||
      this.isTimelapseRunning()
    ) {
      return;
    }

    // A play from the save date first glides the playhead back to the
    // campaign start, so the eye can follow the rewind before borders move.
    if (sameDate(this._state.timelineDate, timeline.end)) {
      this.updateState(() => ({ timelinePlayback: "rewinding" }));
      this.handleSetTimelineDate(timeline.start);
      this.rewindTimer = setTimeout(() => {
        this.rewindTimer = null;
        this.startPlaybackLoop(timeline.end);
      }, TIMELINE_REWIND_MS);
      return;
    }
    this.startPlaybackLoop(timeline.end);
  }

  private startPlaybackLoop(end: Eu5DateComponents): void {
    this.updateState(() => ({ timelinePlayback: "playing" }));

    // Wall-clock pacing: the requested date advances at the chosen rate even
    // when the worker cannot render every day, and the coalescing above lets
    // the map skip ahead to the newest date.
    let last = performance.now();
    let carry = 0;
    const frame = (now: number) => {
      carry += ((now - last) / 1000) * TIMELINE_DAYS_PER_SECOND;
      last = now;
      const days = Math.floor(carry);
      if (days >= 1) {
        carry -= days;
        const next = addDays(this._state.timelineDate, days);
        this.handleSetTimelineDate(next);
        if (sameDate(this._state.timelineDate, end)) {
          // Playback has run its course: rest at the save date and offer a
          // replay, rather than turning back into a plain Play.
          this.playbackFrame = null;
          this.updateState(() => ({ timelinePlayback: "ended" }));
          return;
        }
      }
      this.playbackFrame = requestAnimationFrame(frame);
    };
    this.playbackFrame = requestAnimationFrame(frame);
  }

  private handlePauseTimeline(): void {
    if (this.playbackFrame !== null) {
      cancelAnimationFrame(this.playbackFrame);
      this.playbackFrame = null;
    }
    if (this.rewindTimer !== null) {
      clearTimeout(this.rewindTimer);
      this.rewindTimer = null;
    }
    if (this.isTimelineRunning()) {
      this.updateState(() => ({ timelinePlayback: "paused" }));
    }
  }

  private isTimelapseRunning(): boolean {
    return this._state.timelapse.status !== "idle";
  }

  /** Stop a recording at the frame it is on; the loop reads the flag between frames. */
  private handleStopTimelapse(): void {
    if (!this.isTimelapseRunning()) return;
    this.timelapseStopped = true;
  }

  /**
   * Run the campaign past a video encoder, a frame at a time. Each frame
   * advances the border history by the same number of days.
   */
  private async handleRecordTimelapse(
    options: TimelapseOptions,
  ): Promise<TimelapseRecording | null> {
    const timeline = this._state.timeline;
    if (!timeline.available) {
      throw new Error("This save has no border history to record");
    }
    if (this.isTimelapseRunning()) {
      throw new Error("A timelapse recording is already running");
    }

    this.handlePauseTimeline();
    this.timelapseStopped = false;
    const resumeDate = this._state.timelineDate;

    // A date the player's last drag left in flight would otherwise answer in
    // the middle of the film, so it settles first.
    await this.timelineRequest;

    const plan = timelapsePlan({
      totalDays: daysBetween(timeline.start, timeline.end),
      options,
    });

    try {
      return await this.runRecording({
        options,
        steps: plan.frames,
        bytes: plan.bytes,
        step: async (frame) => {
          // The last frame lands exactly on the save date, whatever rounding
          // did to the frames before it.
          const date =
            frame === plan.frames - 1
              ? timeline.end
              : addDays(timeline.start, Math.round(frame * plan.daysPerFrame));
          const reply = await this.gameInstance.setTimelineDate(date);
          this.adopt(reply);
          return { date: reply.date, repeat: 1 };
        },
      });
    } finally {
      // Put the map back on the date the player left it on.
      this.handleSetTimelineDate(resumeDate);
    }
  }

  /**
   * Run the saved dates of a campaign past a video encoder, one still per
   * date. Each snapshot is painted into the overlay, as saved-date playback
   * paints it, and the film holds it for the time the plan gives that date.
   */
  private async handleRecordSavedDates(
    options: TimelapseOptions,
    { snapshots, present }: SavedDateRecording,
  ): Promise<TimelapseRecording | null> {
    if (snapshots.length === 0) {
      throw new Error("This campaign has no saved dates to record");
    }
    if (this.isTimelapseRunning()) {
      throw new Error("A timelapse recording is already running");
    }

    this.handlePauseTimeline();
    this.timelapseStopped = false;

    const plan = savedDatePlan({ dates: snapshots.length, options });
    // A date that holds for no frames is not in the film.
    const steps = snapshots
      .map((snapshot, i) => ({ ...snapshot, repeat: plan.holds[i] }))
      .filter((step) => step.repeat > 0);

    return this.runRecording({
      options,
      steps: steps.length,
      bytes: plan.bytes,
      step: async (index) => {
        const { id, date, repeat } = steps[index];
        if (!(await present(id))) {
          throw new Error("The map showed a different date during the export");
        }
        return { date, repeat };
      },
    });
  }

  /**
   * Run a recording, a step at a time. `step` puts the map on the step's
   * date and reports what the frame shows; the loop renders and encodes it.
   *
   * Each frame is rendered on a surface of the output's own size rather than
   * copied off the visible canvas, so the film does not inherit the size of
   * the player's window. The date is set and awaited per frame instead of
   * going through the coalescing path: a dropped date here is a dropped frame.
   *
   * This thread only relays: the game worker settles the date, the map worker
   * renders and encodes the frame.
   *
   * While the tab is visible the loop keeps to the film's own frame rate, so
   * the map on screen plays the film as it is written: every step is shown,
   * for as long as it will play, and the export takes as long as the film the
   * panel quoted. The wait is on a schedule, not on the display, so a slow
   * frame is not doubled by a missed refresh. With the tab hidden nobody is
   * watching, and the loop runs as fast as the encoder takes frames.
   */
  private async runRecording({
    options,
    steps,
    bytes,
    step,
  }: {
    options: TimelapseOptions;
    steps: number;
    /** The planned file size, for the log. */
    bytes: number;
    step: (index: number) => Promise<RecordingStep>;
  }): Promise<TimelapseRecording | null> {
    const quality = timelapseQuality(options.quality);
    const output = { width: quality.width, height: quality.height };

    this.updateState(() => ({
      timelapse: { status: "recording", frame: 0, frames: steps },
    }));

    const timing = new TimelapseTiming();
    const frameMs = 1000 / TIMELAPSE_FPS;
    try {
      // Framing is read before the first date is set, so the current view is
      // the one the player was looking at when they pressed record. The plate's
      // colors and fonts are read here, where the document is.
      await this.gameInstance.beginTimelapseRecording({
        framing: options.framing,
        output,
        colors: readDatePlateColors("--game-line-strong"),
        fonts: readDatePlateFonts(),
      });

      // When the frame on screen should give way to the next one.
      let due = performance.now();
      for (let index = 0; index < steps; index += 1) {
        if (this.timelapseStopped) return null;

        let t = performance.now();
        const { date, repeat } = await step(index);
        due += frameMs * repeat;
        t = timing.lap("date", t);
        const { renderMs, encodeMs } = await this.gameInstance.recordTimelapseFrame(date, repeat);
        timing.add("render", renderMs);
        timing.add("encode", encodeMs);
        timing.add("hop", performance.now() - t - renderMs - encodeMs);
        timing.frames += repeat;

        this.updateState(() => ({
          timelapse: { status: "recording", frame: index + 1, frames: steps },
        }));

        const now = performance.now();
        if (document.visibilityState !== "visible" || now >= due) {
          // Nobody watching, or a frame that ran long: the schedule restarts
          // here rather than racing, or stalling, to catch up.
          due = now;
        } else {
          await new Promise((resolve) => setTimeout(resolve, due - now));
          timing.lap("pace", now);
          timing.paced += 1;
        }
      }

      this.updateState((state) => ({
        timelapse: { ...state.timelapse, status: "encoding" },
      }));
      const finishStart = performance.now();
      const file = await this.gameInstance.finishTimelapseRecording();
      timing.lap("finish", finishStart);
      // The panel quoted an estimate; the gap between it and the file is what
      // tells us whether the estimate is honest.
      log(`timelapse file: ${formatInt(file.blob.size)} bytes, planned ${formatInt(bytes)}`);
      return file;
    } catch (error) {
      // A stop can interrupt a step, for example when the save closes. The
      // export is then stopped, not failed.
      if (this.timelapseStopped) return null;
      throw error;
    } finally {
      log(timing.summary());
      // A recording that was finished is already closed; a stopped or failed
      // one is discarded here.
      await this.gameInstance.endTimelapseRecording();
      this.updateState(() => ({ timelapse: TIMELAPSE_IDLE }));
    }
  }

  private async handleGenerateScreenshot(fullResolution: boolean): Promise<Blob> {
    if (this._state.isGeneratingScreenshot) {
      throw new Error("Screenshot generation already in progress");
    }

    this.updateState(() => ({ isGeneratingScreenshot: true }));

    try {
      const blob = await this.gameInstance.generateWorldScreenshot(fullResolution);
      return blob;
    } finally {
      this.updateState(() => ({ isGeneratingScreenshot: false }));
    }
  }
}

export type OpenedSave = {
  engine: Eu5UIEngine;
  saveDate: Eu5DateComponents;
  playthroughId: PlaythroughId | null;
  playthroughName: string;
  /** Use the server multiplayer rule for campaign grouping. */
  multiplayer: boolean;
  /** Human players in save order. Empty for observer games. */
  players: Eu5PlayerData[];
};

/**
 * Read a save in full. A file handle is read once into a `File`, so that
 * the save is parsed and later uploaded from one snapshot.
 */
export async function readSaveData(
  input: Eu5SaveInput,
  onDownload?: (progress: DownloadProgress) => void,
): Promise<Eu5SaveData> {
  const save: Eu5ParsedSave =
    input.kind === "handle" ? { kind: "file", file: await input.file.getFile() } : input;
  const data =
    save.kind === "file" ? save.file : await download(eu5SaveFileUrl(save.saveId), onDownload);
  return { save, data };
}

export async function openEngine(
  gameInstance: GameInstance,
  initialState?: Partial<AppState>,
): Promise<OpenedSave> {
  const [metadata, paletteGradients, timeline] = await Promise.all([
    gameInstance.getSaveMetadata(),
    gameInstance.getPaletteGradients(),
    gameInstance.getTimeline(),
  ]);

  const engine = new Eu5UIEngine(gameInstance, paletteGradients, timeline, initialState);
  return {
    engine,
    saveDate: metadata.date,
    playthroughId: toPlaythroughId(metadata.playthroughId),
    playthroughName: metadata.playthroughName,
    multiplayer: metadata.multiplayer,
    players: metadata.players,
  };
}
