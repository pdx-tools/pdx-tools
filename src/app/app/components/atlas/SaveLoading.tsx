import { useEffect, useState } from "react";
import { cx } from "class-variance-authority";
import { sectionLabel } from "@/components/game/SectionTitle";
import { SavePreviewUnderlay } from "@/components/SavePreviewUnderlay";
import type { LoadProgress } from "@/features/engine/gameSession";
import styles from "./SaveLoading.module.css";

const STAGE_DISCLOSURE_MS = 2500;

export const LOADING_DISSOLVE_MS = 220;

type SaveLoadingProps = {
  loading: LoadProgress | null;
  filename: string;
  done: boolean;
  /** Set for a shared save: its preview image tints the wait. */
  preview?: string;
};

export function SaveLoading({ loading, filename, done, preview }: SaveLoadingProps) {
  const [visible, setVisible] = useState(!done);

  if (!done && !visible) setVisible(true);

  // Keep a visible loader until its fade ends.
  useEffect(() => {
    if (!visible || !done) return;
    const timer = setTimeout(() => setVisible(false), LOADING_DISSOLVE_MS);
    return () => clearTimeout(timer);
  }, [visible, done]);

  return visible ? (
    <LoadingContent loading={loading} filename={filename} done={done} preview={preview} />
  ) : null;
}

function LoadingContent({ loading, filename, done, preview }: SaveLoadingProps) {
  const { percent, stage } = useLatchedLoading(loading);
  const slow = useSlowParse(done);

  return (
    <div
      className={cx(
        "absolute inset-0 z-40 flex items-center justify-center bg-game-page px-6 font-game-ui",
        "transition-opacity ease-out motion-reduce:transition-none",
        done ? "pointer-events-none opacity-0" : "opacity-100",
      )}
      style={{ transitionDuration: `${LOADING_DISSOLVE_MS}ms` }}
      aria-hidden={done || undefined}
    >
      {preview ? (
        <SavePreviewUnderlay
          src={preview}
          groundClassName="text-game-page"
          // The preview has a pale sea in both themes, which grays a dark page.
          imageClassName="dark:brightness-50"
        />
      ) : null}

      <div className="relative w-full max-w-[520px] pb-[8vh]">
        <div className="flex items-baseline justify-between gap-4">
          <p className="min-w-0 truncate text-[17px] leading-tight font-medium text-game-ink-100">
            {filename}
          </p>
          <p className="shrink-0 font-game-num text-[13px] text-game-ink-300 tabular-nums">
            {Math.round(percent)}%
          </p>
        </div>

        {/* Reserve space to avoid reflow. */}
        <p
          role="status"
          aria-live="polite"
          className={cx(
            "mt-3 h-3.5",
            sectionLabel,
            "transition-opacity duration-300 ease-out motion-reduce:transition-none",
            slow ? "opacity-100" : "opacity-0",
          )}
        >
          {slow ? stage : ""}
        </p>

        <div
          role="progressbar"
          aria-label="Parsing save file"
          aria-valuenow={Math.round(percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-1.5 h-1 w-full overflow-hidden rounded-[1px] bg-game-track"
        >
          <div
            className="h-full rounded-[1px] bg-game-accent-300 transition-[width] duration-200 ease-out motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </div>

        <p className="mt-3 text-[12px] leading-[1.4] text-game-ink-500">
          {preview
            ? "Downloading, then parsing in your browser."
            : "Parsing locally in your browser."}
        </p>
      </div>
    </div>
  );
}

/** Show progress while keeping the current map and panels visible. */
export function StepProgress() {
  return (
    <div
      role="progressbar"
      aria-label="Opening save"
      className={cx("pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5", styles.step)}
    >
      <div className={cx("h-full w-full bg-game-accent-300", styles.stepBar)} />
    </div>
  );
}

/** Preserve the final progress value during fade-out. */
function useLatchedLoading(loading: LoadProgress | null) {
  const next = loading
    ? {
        percent: Math.max(0, Math.min(100, loading.percent)),
        stage: loading.stage,
      }
    : null;
  const [latched, setLatched] = useState(next ?? { percent: 0, stage: "" });

  if (next && (next.percent !== latched.percent || next.stage !== latched.stage)) {
    setLatched(next);
  }

  return next ?? latched;
}

function useSlowParse(done: boolean) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (done) return;
    const timer = setTimeout(() => setSlow(true), STAGE_DISCLOSURE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  return slow;
}
