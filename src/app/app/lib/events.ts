import type { DetectedDataType } from "@/features/engine";
import { log } from "./log";
import { withPostHog } from "./posthogClient";

export type Event =
  | {
      kind: "Save parsed";
      game: DetectedDataType;
      source: "local" | "remote" | "watched";
      /** The save was opened by stepping through a campaign. */
      step?: boolean;
      /** The save is a copy that this browser kept before the page loaded. */
      kept?: boolean;
    }
  | {
      kind: "Save melted" | "Save downloaded";
      game: DetectedDataType;
    }
  | {
      kind:
        | "$pageview"
        | "Timelapse playing"
        | "Login click"
        | "Register click"
        | "Save watching"
        | "Campaign sheet opened";
    }
  | {
      kind: "Screenshot taken" | "Timelapse recording";
      view: string;
    }
  | {
      kind: "Map mode switch";
      mode: string;
    }
  | {
      kind: "Country details tab change" | "World details selection";
      section: string;
    }
  | {
      kind: "Budget interval switched";
      interval: string;
    }
  | {
      kind: "Whats new clicked";
      source: "button" | "banner";
      latestRelease?: string;
    }
  | {
      kind: "Stale asset error";
    };

export function emitEvent({ kind, ...props }: Event) {
  log("Event", { kind, ...props });

  // PostHog can start after the event, so record the page and time now.
  const timestamp = new Date();
  const page = {
    $current_url: globalThis.location?.href,
    $pathname: globalThis.location?.pathname,
  };
  withPostHog((posthog) => posthog.capture(kind, { ...props, ...page }, { timestamp }));
}
