import CameraIcon from "@heroicons/react/24/outline/CameraIcon";
import { useMapHistory } from "../history/context";
import { modeFileName } from "./modeConfig";
import { LoadingIcon } from "@/components/icons/LoadingIcon";
import { atlasLineButton } from "@/components/atlas/buttons";
import { MenuAction, MenuGroup } from "@/components/atlas/SaveMenu";
import { topLineWords } from "@/components/atlas/TopLine";
import { useTriggeredAction } from "@/hooks/useTriggeredAction";
import { downloadData } from "@/lib/downloadData";
import { formatIsoDate } from "@/features/timeline/date";
import { toast } from "@/lib/toast";
import {
  useEu5Engine,
  useEu5MapMode,
  useEu5IsGeneratingScreenshot,
  useSaveFilename,
  useEu5TimelineMapDate,
  useEu5PlaythroughName,
} from "../store";

/** The save menu's exports: the files that are asked for now and then. */
export function ExportActions({ melt }: { melt: Melt }) {
  const { busy, take } = useScreenshot();
  return (
    <MenuGroup label="Export">
      <MenuAction disabled={busy} onClick={() => take(true)}>
        Screenshot at full resolution
      </MenuAction>
      <MeltAction melt={melt} />
    </MenuGroup>
  );
}

/** One press writes a picture of the whole map to disk. */
export function ScreenshotButton() {
  const { busy, take } = useScreenshot();
  return (
    <button type="button" className={atlasLineButton} disabled={busy} onClick={() => take(false)}>
      {busy ? <LoadingIcon className="size-4" /> : <CameraIcon className="size-4" />}
      <span className={topLineWords}>Screenshot</span>
    </button>
  );
}

/**
 * Draw the whole map as a picture and download it; full resolution draws it
 * at its native size. The one that a press gives offers the other.
 */
function useScreenshot() {
  const engine = useEu5Engine();
  const mapMode = useEu5MapMode();
  const isGeneratingScreenshot = useEu5IsGeneratingScreenshot();
  // The screenshot is the map as it stands, which on a scrubbed timeline is
  // a past date; the file is named for what it shows, not for the save.
  const liveDate = useEu5TimelineMapDate();
  const mapDate = useMapHistory()?.preview?.shown?.date ?? liveDate;
  const playthroughName = useEu5PlaythroughName();

  const { isLoading, run } = useTriggeredAction({
    action: async (fullResolution: boolean) => {
      const blob = await engine.trigger.generateScreenshot(fullResolution);
      downloadData(
        blob,
        `${playthroughName}-${formatIsoDate(mapDate)}-${modeFileName(mapMode)}.png`,
      );
      toast.success("Screenshot downloaded", {
        action: fullResolution
          ? undefined
          : { label: "Get full resolution", onClick: () => void run(true) },
      });
    },
    errorTitle: "Screenshot error",
  });

  return { busy: isLoading || isGeneratingScreenshot, take: run };
}

type Melt = ReturnType<typeof useMelt>;

/** Melt the save and download it. */
export function useMelt() {
  const engine = useEu5Engine();
  const saveFilename = useSaveFilename();
  return useTriggeredAction({
    action: async () => {
      const meltedData = await engine.queries.melt();
      const baseName = saveFilename.substring(0, saveFilename.lastIndexOf(".")) || saveFilename;
      downloadData(meltedData, `${baseName}_melted.eu5`);
      toast.success("Save file melted and downloaded", { duration: 2000 });
    },
    errorTitle: "Melt error",
  });
}

function MeltAction({ melt: { isLoading, run } }: { melt: Melt }) {
  const unavailable = !!useMapHistory()?.preview;
  return (
    <MenuAction
      disabled={isLoading || unavailable}
      title={unavailable ? "Available when the selected save has loaded" : undefined}
      meta={isLoading ? <LoadingIcon className="size-4" /> : undefined}
      onClick={() => run()}
    >
      Melt to plaintext
    </MenuAction>
  );
}
