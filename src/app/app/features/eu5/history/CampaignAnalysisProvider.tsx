import { useIsCampaignAnalysisEnabled } from "@/features/eu5/history/useIsCampaignAnalysisEnabled";
import { MapHistoryProvider } from "./MapHistory";

/**
 * Campaign history only for users that have the feature. Its module is
 * small and loads with the plate: a lazy load would mount the plate twice,
 * once while it loads and again when it has, and lose what the first did.
 */
export function CampaignAnalysisProvider({ children }: { children: React.ReactNode }) {
  const enabled = useIsCampaignAnalysisEnabled();
  if (!enabled) return children;
  return <MapHistoryProvider>{children}</MapHistoryProvider>;
}
