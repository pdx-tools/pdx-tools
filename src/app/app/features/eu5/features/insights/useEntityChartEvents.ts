import type * as echarts from "echarts/core";
import type { ChartEvents } from "@/components/viz";
import { entityProfileEntry, usePanelNav } from "../profiles/PanelNavContext";
import { useEu5Engine } from "../../store";
import { useJumpToEntity } from "../../useJumpToEntity";
import { useEu5MapHoverSource } from "../../useEu5MapHoverTarget";
import { useFrameSelection } from "../../useFrameSelection";

type EntityChartTarget = {
  id: number;
  anchorLocationIdx: number;
  label: string;
};

type GetTarget = (params: echarts.ECElementEvent) => EntityChartTarget | null | undefined;

/**
 * The events of a chart of countries or markets, for its `onEvents`. A click
 * on a country selects it, as the map does, and frames its land: Shift, Ctrl
 * or Cmd adds it, and Alt removes it. A click on a market opens its profile.
 * Hovering one lights it on the map.
 */
export function useEu5EntityChartEvents(
  opts:
    | { kind: "country"; getTarget: GetTarget }
    | {
        kind: "market";
        backLabel: string;
        getTarget: GetTarget;
        /** False for a chart whose hover the view lights on the map */
        mapHover?: boolean;
      },
): ChartEvents {
  const nav = usePanelNav();
  const engine = useEu5Engine();
  const jumpToEntity = useJumpToEntity();
  const hoverSource = useEu5MapHoverSource();
  const frameSelection = useFrameSelection();

  const click = (params: echarts.ECElementEvent) => {
    const target = opts.getTarget(params);
    if (target == null) return;
    const ev = params.event?.event as MouseEvent | undefined;
    const kind = opts.kind === "country" ? "countries" : "markets";

    if (ev?.altKey) {
      void engine.commands.changeSelection("remove", kind, [target.id]);
      return;
    }

    if (opts.kind === "country") {
      if (ev?.shiftKey || ev?.ctrlKey || ev?.metaKey) {
        void engine.commands.changeSelection("add", kind, [target.id]);
      } else {
        void engine.commands.changeSelection("replace", kind, [target.id]).then(() => {
          // A country with no land on the timeline date leaves the selection as it was.
          const profile = engine.getState().selectionState?.activeProfile;
          if (profile?.kind === "country" && profile.country.key === target.id) {
            return frameSelection();
          }
          jumpToEntity(target.anchorLocationIdx);
        });
      }
      return;
    }

    nav.pushMany([entityProfileEntry(opts.kind, target.id, target.label)], opts.backLabel);
    jumpToEntity(target.anchorLocationIdx);
  };

  const mouseover = (params: echarts.ECElementEvent) => {
    const target = opts.getTarget(params);
    if (target == null) {
      hoverSource.clear();
      return;
    }

    hoverSource.highlightTarget(
      opts.kind === "country"
        ? { kind: "country", countryIdx: target.id }
        : { kind: "market", marketId: target.id },
    );
  };

  if (opts.kind === "market" && opts.mapHover === false) return { click };
  return { click, mouseover, mouseout: () => hoverSource.clear() };
}
