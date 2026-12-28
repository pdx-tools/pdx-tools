import { useCallback, useRef } from "react";
import { touchInRow, touchOnLine } from "@/components/atlas/buttons";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { AddSavesButton } from "./AddSaves";
import type { AddSaves } from "./AddSaves";
import { useCampaign } from "./CampaignProvider";
import { CampaignStepper } from "./CampaignStepper";

/** The stepper slot of a date rule: the stepper of a campaign, or "+ Add saves" with one save */
export function CampaignSlot({
  saves,
  canAdd = true,
  hasStatus = false,
}: {
  saves: AddSaves;
  /** False where the line has no room for the words */
  canAdd?: boolean;
  /** A status after the slot takes the room of the stepper's long form. */
  hasStatus?: boolean;
}) {
  const phone = usePlateLayout() === "phone";
  const isCampaign = (useCampaign()?.saves.length ?? 0) > 1;

  // The stepper takes the place of a pressed "+ Add saves", and the focus
  // that fell to the page with the button goes on to it.
  const addPressed = useRef(false);
  const stepperList = useCallback((list: HTMLButtonElement | null) => {
    if (!list || !addPressed.current) return;
    addPressed.current = false;
    if (document.activeElement === document.body) list.focus();
  }, []);

  if (isCampaign)
    return (
      <CampaignStepper
        long={!phone && !hasStatus}
        buttonClass={phone ? touchInRow : touchOnLine}
        listRef={stepperList}
      />
    );
  return canAdd && <AddSavesButton saves={saves} onPress={() => (addPressed.current = true)} />;
}

/** The status of a date rule while the dates of added saves are read */
export function PendingDates() {
  const pending = useCampaign()?.pending ?? 0;
  if (pending === 0) return null;
  return (
    <span role="status" className="ml-2 truncate text-xs text-ink-2">
      Reading {pending} dates…
    </span>
  );
}
