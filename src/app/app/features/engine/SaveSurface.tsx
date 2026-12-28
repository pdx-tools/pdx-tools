import { useEffect } from "react";
import type { ReactNode, RefObject } from "react";
import type { CursorPosition } from "@/components/CursorTooltip";
import { GameThemeProvider } from "@/components/GameThemeProvider";
import { useChosenColorScheme } from "@/components/atlas/colorScheme";
import { SaveError } from "@/components/atlas/SaveError";
import { SaveLoading, StepProgress } from "@/components/atlas/SaveLoading";
import { useCursorPosition } from "@/hooks/useCursorPosition";
import { useCanvasCourierSurface } from "@/lib/canvas_courier";
import type { CanvasCourierHost } from "@/lib/canvas_courier";
import { developerLog } from "@/lib/log";
import { useToastSurface } from "@/lib/toast";
import type { SessionSnapshot } from "./gameSession";

export interface Surface {
  host: CanvasCourierHost;
  cursorRef: RefObject<CursorPosition>;
  /** The next save of the campaign loads, and this save no longer takes input. */
  busy: boolean;
}

/** The ground of a plate: the canvas of the map, and over it the save, its loading or its error */
export function SaveSurface<Input, Store>({
  load,
  game,
  filename,
  preview,
  children,
}: {
  load: SessionSnapshot<Input, Store> & { host: CanvasCourierHost | null };
  /** "EU5", in the words of an error */
  game: string;
  filename: string;
  /** A picture of the save for while it loads */
  preview?: string;
  children: (store: Store, surface: Surface) => ReactNode;
}) {
  useChosenColorScheme();
  const { host } = load;
  const { surfaceRef, focus } = useCanvasCourierSurface(host);
  const cursorRef = useCursorPosition(surfaceRef);
  const error = load.status === "error" ? load.error : null;
  const stepping = load.status === "success" && load.stepping;

  useEffect(() => {
    focus();
  }, [focus]);

  useEffect(() => {
    useToastSurface.setState("plate");
    return () => useToastSurface.setState("page");
  }, []);

  useEffect(() => {
    if (error !== null) {
      developerLog(`${game} surface error: ${error}`);
    }
  }, [game, error]);

  return (
    <GameThemeProvider theme="atlas">
      <div className="absolute inset-0 bg-paper" />

      <div className="absolute inset-0 overflow-hidden" ref={surfaceRef} />

      {load.status === "success" && host !== null
        ? children(load.data, { host, cursorRef, busy: stepping })
        : null}

      {stepping ? <StepProgress /> : null}

      <SaveLoading
        loading={load.status === "pending" ? load.progress : null}
        filename={filename}
        done={load.status !== "pending"}
        preview={preview}
      />

      {error !== null ? <SaveError error={error} game={game} /> : null}
    </GameThemeProvider>
  );
}
