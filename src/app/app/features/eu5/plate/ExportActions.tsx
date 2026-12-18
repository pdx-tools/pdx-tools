import { useMapHistory } from "../history/context";
import { LoadingIcon } from "@/components/icons/LoadingIcon";
import { MenuAction, MenuGroup } from "@/components/atlas/SaveMenu";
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

/**
 * The save menu's exports: the actions that write a file to disk. Every
 * screenshot draws the whole map; full resolution draws it at its native size.
 */
export function ExportActions({ melt }: { melt: Melt }) {
  return (
    <MenuGroup label="Export">
      <ScreenshotActions />
      <MeltAction melt={melt} />
    </MenuGroup>
  );
}

function ScreenshotActions() {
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
      downloadData(blob, `${playthroughName}-${formatIsoDate(mapDate)}-${mapMode}.png`);
      toast.success("Screenshot downloaded", { duration: 2000 });
    },
    errorTitle: "Screenshot error",
  });

  const busy = isLoading || isGeneratingScreenshot;
  return (
    <>
      <MenuAction
        disabled={busy}
        meta={busy ? <LoadingIcon className="size-4" /> : undefined}
        onClick={() => run(false)}
      >
        Screenshot
      </MenuAction>
      <MenuAction disabled={busy} onClick={() => run(true)}>
        Screenshot at full resolution
      </MenuAction>
    </>
  );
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
