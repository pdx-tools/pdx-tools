import type { CampaignSave } from "./types";
import type { CampaignNav } from "./useCampaignNav";

export type PublishedCampaignTimeline = { key: string | null } & Pick<
  CampaignNav,
  "saves" | "lines"
>;

/** Publish a new set of dates together, without delaying navigation or analysis. */
export function publishCampaignTimeline(
  previous: PublishedCampaignTimeline,
  key: string | null,
  { saves, lines, pending }: Pick<CampaignNav, "saves" | "lines" | "pending">,
): PublishedCampaignTimeline {
  if (pending === 0) {
    const same = previous.key === key && previous.saves === saves && previous.lines === lines;
    return same ? previous : { key, saves, lines };
  }
  if (previous.key !== key) return { key, saves: saves.filter((save) => save.isOpen), lines: null };

  const openKey = saves.find((save) => save.isOpen)?.key;
  const isCurrent = (save: CampaignSave) => save.isOpen === (save.key === openKey);
  if (previous.saves.every(isCurrent)) return previous;
  const mark = (save: CampaignSave) =>
    isCurrent(save) ? save : { ...save, isOpen: save.key === openKey };
  return {
    key,
    saves: previous.saves.map(mark),
    lines: previous.lines && {
      ...previous.lines,
      open: previous.lines.open.map(mark),
      others: previous.lines.others.map((x) => ({ ...x, saves: x.saves.map(mark) })),
    },
  };
}
