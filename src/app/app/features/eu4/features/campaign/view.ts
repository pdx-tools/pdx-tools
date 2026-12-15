import { useMemo } from "react";
import { create } from "zustand";
import { useEu4Countries } from "@/features/eu4/store";
import type { CountryInfo } from "./model";
import { NO_FOCUS } from "./history";
import type { Focus } from "./history";

/**
 * What the Campaign sheet keeps for a campaign while saves open and close
 * and the reader moves between figures: the selected save, the subject and
 * pins, and the zoom.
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
   * The days in view, or null for the whole campaign, a scale fitted to them,
   * and the war whose window they are. A view that reached the latest save
   * keeps that save's day in `latest`, so it moves along with newer saves.
   */
  zoom: {
    campaignId: string;
    view: [number, number] | null;
    fitted: boolean;
    war?: string;
    latest?: number;
  } | null;
}>()(() => ({
  selected: null,
  lastOpen: null,
  focus: null,
  zoom: null,
}));

export function selectSave(campaignId: string, saveKey: string) {
  useCampaignView.setState({ selected: { campaignId, saveKey } });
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

export function setZoom(
  campaignId: string,
  view: [number, number] | null,
  fitted: boolean,
  war?: string,
  latest?: number,
) {
  useCampaignView.setState({ zoom: { campaignId, view, fitted, war, latest } });
}

/** The open save's countries by tag, for their names and colors. */
export function useCountryNames(): ReadonlyMap<string, CountryInfo> {
  const countries = useEu4Countries();
  return useMemo(() => new Map(countries.map((x) => [x.tag, x])), [countries]);
}
