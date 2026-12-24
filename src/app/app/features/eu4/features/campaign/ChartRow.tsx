import TableCellsIcon from "@heroicons/react/24/outline/TableCellsIcon";
import PlayIcon from "@heroicons/react/20/solid/PlayIcon";
import { Button } from "@/components/Button";
import { IconButton } from "@/components/IconButton";
import { Select } from "@/components/Select";
import { useVisualization } from "@/components/viz";
import { downloadData } from "@/lib/downloadData";
import { toast } from "@/lib/toast";
import { CountryFilterButton } from "@/features/eu4/components/CountryFilterButton";
import { ToggleGroup } from "@/components/ToggleGroup";
import {
  useCampaignFigure,
  useCampaignSheet,
  useEu4Actions,
  useSaveFilenameWith,
} from "@/features/eu4/store";
import { campaignFigures, csvSuffix, familyHint, familyOf, families } from "./figures";
import type { FamilyId, FigureId } from "./figures";

/**
 * The chart's tools in the sheet's header: the figure, its countries and CSV.
 * The CSV is of the figure on screen, which follows a switch once it draws.
 */
export function ChartRow({
  shown,
  empty,
}: {
  shown: FigureId;
  /** The figure on screen has nothing for a CSV yet. */
  empty: boolean;
}) {
  const { family } = useCampaignSheet();
  const figure = useCampaignFigure();
  const { setCampaignSheet } = useEu4Actions();
  const viz = useVisualization();
  const filename = useSaveFilenameWith(csvSuffix(shown));
  const figureShown = campaignFigures[shown];
  // The world total has no countries; Provinces lists the filter's in its country menu.
  const filtered = figureShown.kind !== "world";
  const csvLabel =
    figureShown.kind !== "provinces" && figureShown.kind !== "land"
      ? "Download every figure as CSV"
      : figureShown.view !== "distribution"
        ? "Download these provinces as CSV"
        : "Download this distribution as CSV";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={family} onValueChange={(x: FamilyId) => setCampaignSheet({ family: x })}>
        <Select.Trigger asChild className="h-10 w-60">
          <Button aria-label="Figure">
            <Select.Value />
            <Select.Icon asChild>
              <PlayIcon className="h-3 w-3 rotate-90 self-center opacity-50" />
            </Select.Icon>
          </Button>
        </Select.Trigger>
        <Select.Content>
          {families.map((x) => (
            <Select.Item key={x.id} value={x.id} hint={familyHint(x)}>
              {x.title}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
      <FigureOptions family={family} figure={figure} />
      {filtered && <CountryFilterButton />}
      <IconButton
        shape="square"
        icon={<TableCellsIcon className="h-4 w-4" />}
        tooltip={csvLabel}
        aria-label={csvLabel}
        disabled={empty}
        onClick={async () => {
          try {
            const csvData = await viz.getCsvData();
            downloadData(new Blob([csvData], { type: "text/csv" }), filename);
          } catch (error) {
            toast.error("Could not make the CSV", {
              description: error instanceof Error ? error.message : String(error),
            });
          }
        }}
      />
    </div>
  );
}

/** The figures of a family as a segment, absent when it has one. */
function FigureOptions({ family, figure }: { family: FamilyId; figure: FigureId }) {
  const { setCampaignSheet } = useEu4Actions();
  const figures = useCampaignSheet().figures;
  const options = familyOf(family).figures;
  if (options.length < 2) return null;
  return (
    <ToggleGroup
      type="single"
      aria-label={`${familyOf(family).title} figure`}
      className="inline-flex rounded-md bg-gray-100 p-1 dark:bg-slate-800"
      value={figure}
      onValueChange={(x: FigureId | "") => {
        if (x) setCampaignSheet({ figures: { ...figures, [family]: x } });
      }}
    >
      {options.map((x) => (
        <ToggleGroup.Item key={x} value={x} variant="segment">
          {campaignFigures[x].option}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup>
  );
}
