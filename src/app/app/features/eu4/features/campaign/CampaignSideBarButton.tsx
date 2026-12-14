import { useDeferredValue } from "react";
import { cx } from "class-variance-authority";
import QuestionMarkCircleIcon from "@heroicons/react/24/outline/QuestionMarkCircleIcon";
import { Button } from "@/components/Button";
import { MenuFoldIcon } from "@/components/icons/MenuFoldIcon";
import { MenuUnfoldIcon } from "@/components/icons/MenuUnfoldIcon";
import { Sheet } from "@/components/Sheet";
import { VisualizationProvider } from "@/components/viz";
import { useIsCampaignAnalysisEnabled } from "@/features/campaign/analysis/useIsCampaignAnalysisEnabled";
import { SideBarButton } from "../../components/SideBarButton";
import type { SideBarButtonProps } from "../../components/SideBarButton";
import {
  SideBarContainerProvider,
  useSideBarContainerRef,
} from "../../components/SideBarContainer";
import { useCampaignFigure, useCampaignSheet, useEu4Actions } from "../../store";
import { useEu4Watch } from "../../campaignWatch";
import { CampaignHelp } from "./CampaignHelp";
import { CampaignHistory } from "./CampaignHistory";
import { ChartRow } from "./ChartRow";
import type { FigureId } from "./figures";
import { useEu4Campaign } from "./useEu4Campaign";
import { WatchFoot } from "./LiveStatus";
import { WatchStep } from "./NextStep";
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
  const figures = useIsCampaignAnalysisEnabled();
  // Inside the content, so a closed sheet does no campaign work.
  return (
    <Sheet.Content
      ref={sideBarContainerRef}
      side="right"
      onInteractOutside={(e) => e.preventDefault()}
      className="bg-white dark:bg-slate-900"
    >
      {figures ? <FiguresSheet /> : <WatchSheet />}
    </Sheet.Content>
  );
}

/** The sheet with the campaign's figures: 480 px until two known saves make a chart. */
function FiguresSheet() {
  const { expanded } = useCampaignSheet();
  const { setCampaignSheet } = useEu4Actions();
  // The figure on screen follows a switch once it has its answers; its tools and CSV follow it.
  const requested = useCampaignFigure();
  const figure = useDeferredValue(requested);
  const campaign = useEu4Campaign();
  // Known saves, read or not, so the width changes only when a save is added.
  const chart = campaign.saves.length >= 2;
  return (
    <SheetFrame
      className={!chart ? "w-[480px]" : expanded ? "w-screen" : "w-[800px]"}
      // Without a chart the sheet is the narrow watch panel, titled, which does not expand.
      tools={
        chart && (
          <>
            <Button
              shape="square"
              onClick={() => setCampaignSheet({ expanded: !expanded })}
              className="hidden md:flex"
            >
              {expanded ? (
                <MenuUnfoldIcon className="h-4 w-4" />
              ) : (
                <MenuFoldIcon className="h-4 w-4" />
              )}
              <span className="sr-only">{expanded ? "Fold" : "Expand"}</span>
            </Button>
            <ChartRow shown={figure} />
          </>
        )
      }
      help={<CampaignHelpSheet figure={figure} campaignId={campaign.playthroughId} />}
    >
      <CampaignHistory figure={figure} busy={figure !== requested} campaign={campaign} />
      {/* With a chart, the figure's foot holds the watch. */}
      {!chart && <WatchFoot />}
    </SheetFrame>
  );
}

/** Without the campaign's figures, the sheet only watches the open file. */
function WatchSheet() {
  return (
    <SheetFrame className="w-[480px]">
      <WatchStep />
      <WatchFoot />
    </SheetFrame>
  );
}

function SheetFrame({
  className,
  tools,
  help,
  children,
}: {
  className: string;
  /** The figure's tools, which take the title's place. */
  tools?: React.ReactNode;
  help?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cx(
        "flex h-full max-w-[100vw] flex-col pt-4 transition-[width] duration-200",
        className,
      )}
    >
      <Sheet.Header className="z-10 items-center gap-2 px-4 pb-3 shadow-md">
        <Sheet.Close />
        {tools}
        <Sheet.Title className={cx(tools ? "sr-only" : "grow")}>{CAMPAIGN_SHEET_NAME}</Sheet.Title>
        {help}
      </Sheet.Header>
      <Sheet.Body className="flex flex-1 flex-col px-4 pt-4">
        {/* No taller than the body, so a figure can fill it; a longer one scrolls the body. */}
        <div className="min-h-0 flex-1 basis-0">{children}</div>
      </Sheet.Body>
    </div>
  );
}

function CampaignHelpSheet({
  figure,
  campaignId,
}: {
  figure: FigureId;
  campaignId: string | null;
}) {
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
          <CampaignHelp figure={figure} campaignId={campaignId} />
        </Sheet.Body>
      </Sheet.Content>
    </Sheet>
  );
}
