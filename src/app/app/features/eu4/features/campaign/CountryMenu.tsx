import PlayIcon from "@heroicons/react/20/solid/PlayIcon";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { Flag } from "@/features/eu4/components/avatars";
import { valueOf } from "./history";
import type { Focus } from "./history";
import { nameNear } from "./model";
import type { CampaignRow, CountryInfo } from "./model";
import { setFocus } from "./view";

/**
 * The followed country of every figure, whose wars the lane shows: the
 * chart's countries, each with its figure at the selected save or the year
 * of its last save.
 */
export function CountryMenu({
  campaignId,
  columns,
  selected,
  rows,
  followed,
  focus,
  names,
  format,
}: {
  campaignId: string;
  columns: readonly AnalysisSave[];
  selected: number;
  rows: readonly CampaignRow[];
  followed: string | null;
  focus: Focus;
  names: ReadonlyMap<string, CountryInfo>;
  format: (value: number) => string;
}) {
  const valueAt = (row: CampaignRow) => valueOf(row.cells[selected]);
  const ordered = [...rows].sort((a, b) => (valueAt(b) ?? -1) - (valueAt(a) ?? -1));
  const hint = (row: CampaignRow) => {
    const value = valueAt(row);
    if (value !== null) return format(value);
    if (!columns[selected]?.snapshot) return "";
    const last = row.cells.findLastIndex((x) => x);
    return last >= 0 && last < selected ? `until ${columns[last].date.year}` : "";
  };
  // The trigger shows the chosen item's flag and name.
  const flagged = (tag: string | undefined, name: string) => (
    <span className="flex items-center gap-2">
      {tag && (
        <Flag tag={tag} name={name}>
          <Flag.Image size="micro" />
        </Flag>
      )}
      {name}
    </span>
  );
  return (
    <Select
      value={followed ?? ""}
      onValueChange={(key: string) =>
        setFocus(campaignId, {
          subject: key,
          released: false,
          pins: focus.pins.filter((x) => x !== key),
        })
      }
    >
      <Select.Trigger asChild className="h-8 min-w-32 self-start">
        <Button aria-label="Country" className="gap-2 text-sm">
          <Select.Value placeholder="Follow a country" />
          <Select.Icon asChild>
            <PlayIcon className="h-3 w-3 rotate-90 self-center opacity-50" />
          </Select.Icon>
        </Button>
      </Select.Trigger>
      <Select.Content>
        {ordered.map((row) => (
          <Select.Item key={row.key} value={row.key} hint={hint(row)}>
            {flagged(
              (row.cells[selected] ?? row.cells.findLast((x) => x))?.tag,
              nameNear(row, selected, names),
            )}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
}
