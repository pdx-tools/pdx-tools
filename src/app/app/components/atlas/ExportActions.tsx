import type { ReactNode } from "react";
import CameraIcon from "@heroicons/react/24/outline/CameraIcon";
import { LoadingIcon } from "@/components/icons/LoadingIcon";
import { useTriggeredAction } from "@/hooks/useTriggeredAction";
import { downloadData } from "@/lib/downloadData";
import { toast } from "@/lib/toast";
import { atlasLineButton } from "./buttons";
import { MenuAction, MenuGroup } from "./SaveMenu";
import { topLineWords } from "./TopLine";

/** The save menu's exports: the files that are asked for now and then. */
export function ExportActions({
  screenshot,
  children,
  melt,
}: {
  /** Null on a plate without a map */
  screenshot: Screenshot | null;
  /** What only this game exports */
  children?: ReactNode;
  /** Null for a save that is plain text already */
  melt: (Melt & { unavailable?: string | false }) | null;
}) {
  return (
    <MenuGroup label="Export">
      {screenshot && (
        <MenuAction disabled={screenshot.busy} onClick={() => screenshot.take(true)}>
          Screenshot at full resolution
        </MenuAction>
      )}
      {children}
      {melt && (
        <MenuAction
          disabled={melt.isLoading || !!melt.unavailable}
          title={melt.unavailable || undefined}
          meta={melt.isLoading ? <LoadingIcon className="size-4" /> : undefined}
          onClick={() => melt.run()}
        >
          Melt to plaintext
        </MenuAction>
      )}
    </MenuGroup>
  );
}

/** One press writes a picture of the whole map to disk. */
export function ScreenshotButton({ screenshot: { busy, take } }: { screenshot: Screenshot }) {
  return (
    <button type="button" className={atlasLineButton} disabled={busy} onClick={() => take(false)}>
      {busy ? <LoadingIcon className="size-4" /> : <CameraIcon className="size-4" />}
      <span className={topLineWords}>Screenshot</span>
    </button>
  );
}

type Screenshot = ReturnType<typeof useScreenshot>;

/**
 * Draw the whole map as a picture and download it; full resolution draws it
 * at its native size. The one that a press gives offers the other.
 */
export function useScreenshot({
  draw,
  isDrawing = false,
  fileName,
}: {
  draw: (fullResolution: boolean) => Promise<Blob>;
  /** A picture that something else asked for is in the making. */
  isDrawing?: boolean;
  /** What the map shows, without an extension: the playthrough, the date on the map, the mode */
  fileName: string;
}) {
  const { isLoading, run } = useTriggeredAction({
    action: async (fullResolution: boolean) => {
      const blob = await draw(fullResolution);
      downloadData(blob, `${fileName}.png`);
      toast.success("Screenshot downloaded", {
        action: fullResolution
          ? undefined
          : { label: "Get full resolution", onClick: () => void run(true) },
      });
    },
    errorTitle: "Screenshot error",
  });

  return { busy: isLoading || isDrawing, take: run };
}

type Melt = ReturnType<typeof useMelt>;

/** Melt the save and download it under its name, which keeps its extension. */
export function useMelt({
  melt,
  filename,
}: {
  melt: () => Promise<Blob | Uint8Array<ArrayBuffer>>;
  filename: string;
}) {
  return useTriggeredAction({
    action: async () => {
      const melted = await melt();
      const dot = filename.lastIndexOf(".");
      const [name, extension] =
        dot > 0 ? [filename.slice(0, dot), filename.slice(dot)] : [filename, ""];
      downloadData(melted, `${name}_melted${extension}`);
      toast.success("Save file melted and downloaded", { duration: 2000 });
    },
    errorTitle: "Melt error",
  });
}
