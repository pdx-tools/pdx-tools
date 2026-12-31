import { useScreenshot } from "@/components/atlas/ExportActions";
import { formatIsoDate } from "@/lib/gameDate";
import { useMapHistory } from "../history/context";
import {
  useEu5Engine,
  useEu5IsGeneratingScreenshot,
  useEu5MapMode,
  useEu5PlaythroughName,
  useEu5TimelineMapDate,
} from "../store";
import { modeFileName } from "./modeConfig";

export function useEu5Screenshot() {
  const { trigger } = useEu5Engine();
  const playthrough = useEu5PlaythroughName();
  const mode = useEu5MapMode();
  const liveDate = useEu5TimelineMapDate();
  // The map can be on a past date, and a preview is of another save.
  const date = useMapHistory()?.preview?.shown?.date ?? liveDate;
  return useScreenshot({
    draw: trigger.generateScreenshot,
    isDrawing: useEu5IsGeneratingScreenshot(),
    fileName: `${playthrough}-${formatIsoDate(date)}-${modeFileName(mode)}`,
  });
}
