import { useDeferredValue } from "react";
import { cx } from "class-variance-authority";
import QuestionMarkCircleIcon from "@heroicons/react/24/outline/QuestionMarkCircleIcon";
import { Button } from "@/components/Button";
import { MenuFoldIcon } from "@/components/icons/MenuFoldIcon";
import { MenuUnfoldIcon } from "@/components/icons/MenuUnfoldIcon";
import { Sheet } from "@/components/Sheet";
import { VisualizationProvider } from "@/components/viz";
import { SideBarButton } from "../../components/SideBarButton";
import type { SideBarButtonProps } from "../../components/SideBarButton";
import {
  SideBarContainerProvider,
  useSideBarContainerRef,
} from "../../components/SideBarContainer";
import { useCampaignFigure, useCampaignSheet, useCampaignWar, useEu4Actions } from "../../store";
import { WarReportSheet } from "../charts/BattleView";
import { useEu4Watch } from "../../campaignWatch";
import { CampaignHelp } from "./CampaignHelp";
import { CampaignHistory } from "./CampaignHistory";
import { ChartRow } from "./ChartRow";
import { campaignFigures } from "./figures";
import type { FigureId } from "./figures";
import { useEu4Campaign } from "./useEu4Campaign";
import { CAMPAIGN_SHEET_NAME } from "./name";

/** The sidebar entry of the campaign sheet. Its icon has a dot while a file is watched. */
export const CampaignSideBarButton = ({ children, ...props }: SideBarButtonProps) => {
  const { open } = useCampaignSheet();
  const { setCampaignSheet } = useEu4Actions();
  const watching = useEu4Watch((state) => state.watching);
  return (
    <Sheet modal={false} open={open} onOpenChange={(open) => setCampaignSheet({ open })}>
      <Sheet.Trigger asChild>
        <SideBarButton
          {...props}
          className={cx(props.className, "relative")}
          aria-label={
            watching ? `${CAMPAIGN_SHEET_NAME}, watching ${watching.name}` : CAMPAIGN_SHEET_NAME
          }
        >
          {children}
          <span
            aria-hidden
            className={cx(
              "absolute top-1.5 right-2.5 size-2 rounded-full bg-sky-400",
              !watching && "hidden",
            )}
          />
        </SideBarButton>
      </Sheet.Trigger>

      <VisualizationProvider>
        <SideBarContainerProvider>
          <CampaignSheetContent />
        </SideBarContainerProvider>
      </VisualizationProvider>
    </Sheet>
  );
};

function CampaignSheetContent() {
  const sideBarContainerRef = useSideBarContainerRef();
  // Inside the content, so a closed sheet does no campaign work.
  return (
    <Sheet.Content
      ref={sideBarContainerRef}
      side="right"
      onInteractOutside={(e) => e.preventDefault()}
      className="bg-white dark:bg-slate-900"
    >
      <FiguresSheet />
    </Sheet.Content>
  );
}

/** The sheet with the campaign's figures. */
function FiguresSheet() {
  const { expanded } = useCampaignSheet();
  const { setCampaignSheet, setCampaignWar } = useEu4Actions();
  const war = useCampaignWar();
  // The figure on screen follows a switch once it has its answers; its tools and CSV follow it.
  const requested = useCampaignFigure();
  const figure = useDeferredValue(requested);
  const campaign = useEu4Campaign();
  return (
    <div
      className={cx(
        "flex h-full max-w-[100vw] flex-col pt-4 transition-[width] duration-200",
        expanded ? "w-screen" : "w-[800px]",
      )}
    >
      <Sheet.Header className="z-10 items-center gap-2 px-4 pb-3 shadow-md">
        <Sheet.Close />
        <Button
          shape="square"
          onClick={() => setCampaignSheet({ expanded: !expanded })}
          className="hidden md:flex"
        >
          {expanded ? <MenuUnfoldIcon className="h-4 w-4" /> : <MenuFoldIcon className="h-4 w-4" />}
          <span className="sr-only">{expanded ? "Fold" : "Expand"}</span>
        </Button>
        <ChartRow
          shown={figure}
          // Distribution's CSV is of the selected save, the other figures' of every read one.
          empty={
            campaignFigures[figure].kind === "distribution"
              ? !!campaign.waiting
              : !campaign.selection
          }
        />
        <Sheet.Title className="sr-only">{CAMPAIGN_SHEET_NAME}</Sheet.Title>
        <CampaignHelpSheet figure={figure} />
      </Sheet.Header>
      <Sheet.Body data-sheet-body className="flex flex-1 flex-col px-4 pt-4">
        {/* No taller than the body, so a figure can fill it; a longer one scrolls the body. */}
        <div className="min-h-0 flex-1 basis-0">
          <CampaignHistory figure={figure} busy={figure !== requested} campaign={campaign} />
        </div>
      </Sheet.Body>
      {/* Outside the figure, so a switch of figure leaves the report open */}
      <WarReportSheet
        war={war?.name ?? null}
        from={war?.tag}
        onClose={() => setCampaignWar(null)}
      />
    </div>
  );
}

function CampaignHelpSheet({ figure }: { figure: FigureId }) {
  return (
    <Sheet modal={true}>
      <Sheet.Trigger asChild>
        <Button shape="square">
          <QuestionMarkCircleIcon className="h-4 w-4" />
          <span className="sr-only">Help</span>
        </Button>
      </Sheet.Trigger>
      <Sheet.Content side="right" className="w-96 bg-white dark:bg-slate-900">
        <Sheet.Header className="z-10 items-center p-4 shadow-md">
          <Sheet.Close />
          <Sheet.Title>Help</Sheet.Title>
        </Sheet.Header>
        <Sheet.Body className="flex flex-col gap-2 px-4 pt-6">
          <CampaignHelp figure={figure} />
        </Sheet.Body>
      </Sheet.Content>
    </Sheet>
  );
}
