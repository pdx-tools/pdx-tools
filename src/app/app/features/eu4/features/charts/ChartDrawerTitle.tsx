import { useVisualization } from "@/components/viz";
import { Button } from "@/components/Button";
import type { VizModules } from "../../types/visualizations";
import { downloadData } from "@/lib/downloadData";
import { useSaveFilenameWith } from "../../store";
import { IconButton } from "@/components/IconButton";
import { Select } from "@/components/Select";
import { Sheet } from "@/components/Sheet";
import { Help } from "./Help";
import { CountryFilterButton } from "../../components/CountryFilterButton";
import QuestionMarkCircleIcon from "@heroicons/react/24/outline/QuestionMarkCircleIcon";
import TableCellsIcon from "@heroicons/react/24/outline/TableCellsIcon";
import { MenuUnfoldIcon } from "@/components/icons/MenuUnfoldIcon";
import { MenuFoldIcon } from "@/components/icons/MenuFoldIcon";
import PlayIcon from "@heroicons/react/20/solid/PlayIcon";
import { emitEvent } from "@/lib/events";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Where a visualization puts controls of its own, at the end of the sheet's header */
export const VizHeaderSlot = createContext<HTMLElement | null>(null);

/** Controls of a visualization, shown in the sheet's header */
export function VizHeader({ children }: { children: ReactNode }) {
  const slot = useContext(VizHeaderSlot);
  return slot ? createPortal(children, slot) : null;
}

interface ChartDrawerTitleProps {
  selectedViz: VizModules;
  setSelectedViz: (arg: VizModules) => void;
  expanded: boolean;
  setExpanded: (arg: boolean) => void;
  /** Receives the element where VizHeader puts its controls */
  slotRef: (slot: HTMLElement | null) => void;
}

export const ChartDrawerTitle = ({
  selectedViz,
  setSelectedViz,
  expanded,
  setExpanded,
  slotRef,
}: ChartDrawerTitleProps) => {
  const viz = useVisualization();
  const filename = useSaveFilenameWith(`-${selectedViz}.csv`);

  return (
    <div className="flex w-full flex-col gap-2 md:flex-row md:items-center">
      <div className="flex min-w-0 items-center gap-2">
        <Sheet.Close />
        <Button shape="square" onClick={() => setExpanded(!expanded)} className="hidden md:flex">
          {expanded ? <MenuUnfoldIcon className="h-4 w-4" /> : <MenuFoldIcon className="h-4 w-4" />}
          <span className="sr-only">{expanded ? "Fold" : "Expand"}</span>
        </Button>

        <Select
          value={selectedViz}
          onValueChange={(e: VizModules) => {
            // Analytics keeps the overview's old name until its events are settled
            emitEvent({
              kind: "World details selection",
              section: e === "overview" ? "health" : e,
            });
            setSelectedViz(e);
          }}
        >
          <Select.Trigger asChild className="h-10 w-60">
            <Button>
              <Select.Value />
              <Select.Icon asChild>
                <PlayIcon className="h-3 w-3 rotate-90 self-center opacity-50" />
              </Select.Icon>
            </Button>
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="overview">Overview</Select.Item>
            <Select.Group>
              <Select.Label>Charts</Select.Label>
              <Select.Item value="monthly-income">Monthly Income</Select.Item>
              <Select.Item value="nation-size">Nation Size</Select.Item>
              <Select.Item value="score">Score</Select.Item>
              <Select.Item value="inflation">Inflation</Select.Item>
              <Select.Item value="dev-efficiency">Dev Efficiency</Select.Item>
              <Select.Item value="mana-expenditure">Mana Expenditure</Select.Item>
              <Select.Item value="mana-by-category">Mana by Category</Select.Item>
              <Select.Item value="province-dev-density">Development Distribution</Select.Item>
            </Select.Group>

            <Select.Group>
              <Select.Label>Trees</Select.Label>
              <Select.Item value="geographical-development">Geographical Development</Select.Item>
              <Select.Item value="owned-development-states">Owned Development States</Select.Item>
            </Select.Group>

            <Select.Group>
              <Select.Label>Tables</Select.Label>
              <Select.Item value="casualties">Casualties</Select.Item>
              <Select.Item value="wars">Wars and Battles</Select.Item>
              <Select.Item value="income-table">Last Month's Income</Select.Item>
              <Select.Item value="expense-table">Last Month's Expenses</Select.Item>
              <Select.Item value="total-expense-table">Accumulated Expenses</Select.Item>
              <Select.Item value="provinces">Provinces</Select.Item>
            </Select.Group>
            <Select.Group>
              <Select.Label>Other</Select.Label>
              <Select.Item value="idea-group">Idea Groups Picked</Select.Item>
            </Select.Group>
          </Select.Content>
        </Select>
        <CountryFilterButton />
        <IconButton
          shape="square"
          icon={<TableCellsIcon className="h-4 w-4" />}
          tooltip="Download data as csv"
          onClick={async () => {
            const csvData = await viz.getCsvData();
            downloadData(new Blob([csvData], { type: "text/csv" }), filename);
          }}
        />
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
              <Help module={selectedViz} />
            </Sheet.Body>
          </Sheet.Content>
        </Sheet>
      </div>
      <div ref={slotRef} className="flex items-center gap-2 empty:hidden md:ml-auto" />
    </div>
  );
};
