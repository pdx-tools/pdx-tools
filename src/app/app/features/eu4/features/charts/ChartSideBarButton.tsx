import { useChartDrawer, useEu4Actions } from "../../store";
import { SideBarButton } from "../../components/SideBarButton";
import type { SideBarButtonProps } from "../../components/SideBarButton";
import { VisualizationProvider } from "@/components/viz";
import {
  SideBarContainerProvider,
  useSideBarContainerRef,
} from "../../components/SideBarContainer";
import { Sheet } from "@/components/Sheet";
import type { VizModules } from "../../types/visualizations";
import { cx } from "class-variance-authority";
import { VizRenderer } from "./VizRenderer";
import { ChartDrawerTitle, VizHeaderSlot } from "./ChartDrawerTitle";
import { useState } from "react";

export const ChartSideBarButton = ({ children, ...props }: SideBarButtonProps) => {
  const { open } = useChartDrawer();
  const { setCharts } = useEu4Actions();
  return (
    <Sheet modal={false} open={open} onOpenChange={(open) => setCharts({ open })}>
      <Sheet.Trigger asChild>
        <SideBarButton {...props}>{children}</SideBarButton>
      </Sheet.Trigger>

      <VisualizationProvider>
        <SideBarContainerProvider>
          <ChartContent />
        </SideBarContainerProvider>
      </VisualizationProvider>
    </Sheet>
  );
};

export const ChartContent = () => {
  const { viz: selectedViz, expanded } = useChartDrawer();
  const { setCharts } = useEu4Actions();
  const setSelectedViz = (viz: VizModules) => setCharts({ viz });
  const setExpanded = (expanded: boolean) => setCharts({ expanded });
  const sideBarContainerRef = useSideBarContainerRef();
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  return (
    <Sheet.Content
      ref={sideBarContainerRef}
      side="right"
      onInteractOutside={(e) => e.preventDefault()}
      className={cx(
        "flex flex-col bg-white pt-4 transition-[width] duration-200 dark:bg-slate-900",
        expanded ? "w-full" : "w-[800px] max-w-full",
      )}
    >
      <Sheet.Header className="z-10 items-center px-4 pb-4 shadow-md">
        <ChartDrawerTitle
          selectedViz={selectedViz}
          setSelectedViz={setSelectedViz}
          expanded={expanded}
          setExpanded={setExpanded}
          slotRef={setHeaderSlot}
        />
      </Sheet.Header>
      <Sheet.Body className="flex flex-1 flex-col px-4">
        {/* Padding on the body would hold sticky headers off its top */}
        <div className="flex-1 basis-0 pt-6">
          <VizHeaderSlot.Provider value={headerSlot}>
            <VizRenderer module={selectedViz} />
          </VizHeaderSlot.Provider>
        </div>
      </Sheet.Body>
    </Sheet.Content>
  );
};
