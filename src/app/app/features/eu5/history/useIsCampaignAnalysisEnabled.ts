import { useIsDeveloper } from "@/features/account";

/** Access to EU5 campaign analysis; each campaign still requires an explicit Analyze campaign action. */
export function useIsCampaignAnalysisEnabled() {
  return useIsDeveloper();
}
