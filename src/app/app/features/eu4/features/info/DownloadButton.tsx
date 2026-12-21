import { emitEvent } from "@/lib/events";
import { downloadData } from "@/lib/downloadData";
import { getEu4Worker } from "../../worker";
import { useEu4Meta, useSaveFilename } from "../../store";
import { useOpenLocalSave } from "../upload/hooks";
import { createCompressionWorker } from "@/features/compress";
import { Button } from "@/components/Button";
import { Tooltip } from "@/components/Tooltip";
import { LoadingIcon } from "@/components/icons/LoadingIcon";
import { useTriggeredAction } from "@/hooks/useTriggeredAction";

export const DownloadButton = () => {
  const filename = useSaveFilename();
  const { displayed_country_name: country, date } = useEu4Meta();
  const local = useOpenLocalSave();
  const { isLoading: loading, run: download } = useTriggeredAction({
    action: async () => {
      if (local !== null) {
        // A name of its own: the game reuses those of its autosaves.
        emitEvent({ kind: "Save downloaded", game: "eu4" });
        downloadData(local.file, `${country} ${date}.eu4`);
        return;
      }
      const raw = await getEu4Worker().getRawData();
      const compression = createCompressionWorker();
      const data = await compression.download(raw).finally(() => compression.release());
      emitEvent({ kind: "Save downloaded", game: "eu4" });
      downloadData(data, filename);
    },
    errorTitle: "Download error",
  });

  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <Button className="flex gap-2" onClick={download}>
          {loading ? <LoadingIcon className="h-4 w-4 text-gray-800" /> : null} <span>Download</span>
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>Download the EU4 save</Tooltip.Content>
    </Tooltip>
  );
};
