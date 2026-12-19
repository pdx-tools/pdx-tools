import { useMemo } from "react";
import { create } from "zustand";
import { useEu4Countries } from "@/features/eu4/store";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { UPLOAD_BUDGET } from "@/features/eu4/analysis/campaignSaves";
import type { CountryInfo } from "./model";
import { NO_FOCUS } from "./history";
import type { Focus } from "./history";

/**
 * What the Campaign sheet keeps for a campaign while saves open and close
 * and the reader moves between figures: the selected save, the subject and
 * pins, the zoom, and how many uploads to read.
 */
export const useCampaignView = create<{
  /** The key of the selected campaign save. */
  selected: { campaignId: string; saveKey: string } | null;
  /**
   * The open save and its day when the chart last showed, to follow a step to
   * another save or a watched write back in time.
   */
  lastOpen: { campaignId: string; saveKey: string; day: number } | null;
  /** The subject and pins, by lineage key. */
  focus: { campaignId: string; focus: Focus } | null;
  /**
   * The days in view, or null for the whole campaign. A view that reached the
   * latest save keeps that save's day in `latest`, so it moves along with
   * newer saves.
   */
  zoom: {
    campaignId: string;
    view: [number, number] | null;
    latest?: number;
  } | null;
  /** How many of the campaign's uploads to read, once the reader asked for more. */
  budget: { campaignId: string; uploads: number } | null;
}>()(() => ({
  selected: null,
  lastOpen: null,
  focus: null,
  zoom: null,
  budget: null,
}));

export function selectSave(campaignId: string, saveKey: string) {
  useCampaignView.setState({ selected: { campaignId, saveKey } });
}

/** The selected save's column: the reader's choice, else the open save, else the latest. */
export function useSelectedColumn(campaignId: string | null, columns: readonly AnalysisSave[]) {
  const selectedKey = useCampaignView((state) =>
    state.selected?.campaignId === campaignId ? state.selected.saveKey : null,
  );
  const chosen = columns.findIndex((x) => x.save.key === selectedKey);
  if (chosen >= 0) return chosen;
  const open = columns.findIndex((x) => x.save.isOpen);
  return open >= 0 ? open : columns.length - 1;
}

export function useFocus(campaignId: string | null): Focus {
  return useCampaignView((state) =>
    state.focus && state.focus.campaignId === campaignId ? state.focus.focus : NO_FOCUS,
  );
}

export function setFocus(campaignId: string, focus: Focus) {
  useCampaignView.setState({ focus: { campaignId, focus } });
}

export function useZoom(campaignId: string | null) {
  return useCampaignView((state) =>
    state.zoom && state.zoom.campaignId === campaignId ? state.zoom : null,
  );
}

export function setZoom(campaignId: string, view: [number, number] | null, latest?: number) {
  useCampaignView.setState({ zoom: { campaignId, view, latest } });
}

export function useUploadBudget(campaignId: string | null) {
  return useCampaignView((state) =>
    state.budget?.campaignId === campaignId ? state.budget.uploads : UPLOAD_BUDGET,
  );
}

export function setUploadBudget(campaignId: string, uploads: number) {
  useCampaignView.setState({ budget: { campaignId, uploads } });
}

/** The open save's countries by tag, for their names and colors. */
export function useCountryNames(): ReadonlyMap<string, CountryInfo> {
  const countries = useEu4Countries();
  return useMemo(() => new Map(countries.map((x) => [x.tag, x])), [countries]);
}
