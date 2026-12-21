import { createContext, useContext, useState } from "react";
import { useCampaignNav } from "./useCampaignNav";
import type { CampaignAdapter, CampaignNav } from "./useCampaignNav";
import { publishCampaignTimeline } from "./campaignTimeline";
import type { PublishedCampaignTimeline } from "./campaignTimeline";
import type { SaveParents } from "./lines";
import type { OpenSave } from "./types";

const CampaignContext = createContext<CampaignNav | null>(null);
const CampaignTimelineContext = createContext<CampaignNav | null>(null);
const EMPTY_SAVES: CampaignNav["saves"] = [];

type CampaignProviderProps = {
  open: OpenSave | null;
  adapter: CampaignAdapter;
  /** A load failure releases the pending step. */
  loadError?: unknown;
  /** Null while unknown. A game without lines has none. */
  parents?: SaveParents | null;
  children: React.ReactNode;
};

/** Keep campaign controls available across save changes without replacing the page. */
export function CampaignProvider({
  open,
  adapter,
  loadError,
  parents = null,
  children,
}: CampaignProviderProps) {
  const nav = useCampaignNav(open, adapter, loadError, parents);
  const key = open && JSON.stringify([open.game, open.playthroughId]);
  const [published, setPublished] = useState<PublishedCampaignTimeline>({
    key: null,
    saves: EMPTY_SAVES,
    lines: null,
  });
  const timeline = publishCampaignTimeline(
    published,
    key,
    nav ?? { saves: EMPTY_SAVES, lines: null, pending: 0 },
  );
  if (timeline !== published) setPublished(timeline);
  return (
    <CampaignContext.Provider value={nav}>
      <CampaignTimelineContext.Provider
        value={
          nav && {
            ...nav,
            saves: timeline.saves,
            lines: timeline.lines,
            line: timeline.lines?.open ?? timeline.saves,
          }
        }
      >
        {children}
      </CampaignTimelineContext.Provider>
    </CampaignContext.Provider>
  );
}

/**
 * Whether a campaign has controls: with several saves, while files are read,
 * and for a local EU4 save, which the browser keeps.
 */
const hasControls = ({ game, saves, pending }: CampaignNav) =>
  saves.length > 1 || pending > 0 || (game === "eu4" && saves[0]?.source.kind === "local");

/** Hide campaign controls until there is something to go to, or to come back to. */
export function useCampaign(): CampaignNav | null {
  const nav = useContext(CampaignContext);
  return nav && hasControls(nav) ? nav : null;
}

/** Campaign navigation, also when the open save is the only save of its campaign. */
export function useCampaignNavigation(): CampaignNav | null {
  return useContext(CampaignContext);
}

/** Timeline dates stay stable until the newly selected files have been identified. */
export function useCampaignTimeline(): CampaignNav | null {
  const nav = useContext(CampaignTimelineContext);
  return nav && hasControls(nav) ? nav : null;
}
