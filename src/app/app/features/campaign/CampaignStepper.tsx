import { useEffect, useEffectEvent, useState } from "react";
import { cx } from "class-variance-authority";
import ChevronLeftIcon from "@heroicons/react/16/solid/ChevronLeftIcon";
import ChevronRightIcon from "@heroicons/react/16/solid/ChevronRightIcon";
import { GameButton, Kbd, focusRing } from "@/components/game";
import { Popover } from "@/components/Popover";
import { sectionLabel } from "@/components/game/SectionTitle";
import { Tooltip } from "@/components/Tooltip";
import { isTypingTarget } from "@/features/timeline/controller";
import { formatLongDate } from "@/features/timeline/date";
import { toast } from "@/lib/toast";
import { useCampaign } from "./CampaignProvider";
import { useCampaignListAction } from "./CampaignListAction";
import { SaveList } from "./SaveList";
import { openCampaignSave } from "./openSave";
import type { CampaignNav } from "./useCampaignNav";
import { openFailureText, saveSourceText } from "./saveText";
import type { CampaignSave } from "./types";

type Direction = "previous" | "next";

/** `[` and `]` step to the previous and the next save of the campaign. */
function useCampaignKeys(step: (direction: Direction) => void) {
  const onStep = useEffectEvent(step);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === "[") onStep("previous");
      else if (event.key === "]") onStep("next");
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

function stepLabel(direction: Direction, save: CampaignSave | null): string {
  if (save === null) return direction === "previous" ? "No earlier save" : "No later save";
  const which = direction === "previous" ? "Previous save" : "Next save";
  return `${which}, ${formatLongDate(save.date)}, ${saveSourceText(save).toLowerCase()}`;
}

/** Describe pending reads and files from other campaigns. */
function campaignNotes(nav: CampaignNav): string[] {
  const notes: string[] = [];
  if (nav.pending > 0) {
    notes.push(`Reading ${nav.pending === 1 ? "1 file" : `${nav.pending} files`}`);
  }
  if (nav.otherCampaign > 0) {
    notes.push(
      nav.otherCampaign === 1
        ? "1 save is from another campaign"
        : `${nav.otherCampaign} saves are from another campaign`,
    );
  }
  if (nav.truncated) {
    notes.push("Shows the latest 200 uploads");
  }
  return notes;
}

/**
 * Compact campaign navigation with access to the save list. The long label
 * ("Save 3 of 8") suits a control line with room for it.
 */
export function CampaignStepper({
  long = false,
  buttonClass,
  listRef,
}: {
  long?: boolean;
  /** Added to each button, such as the size a finger needs. */
  buttonClass?: string;
  /** The "Save N of M" button, which opens the save list. */
  listRef?: React.Ref<HTMLButtonElement>;
}) {
  const nav = useCampaign();
  if (nav === null || nav.saves.length < 2) return null;
  return (
    <CampaignStepperContent nav={nav} long={long} buttonClass={buttonClass} listRef={listRef} />
  );
}

function CampaignStepperContent({
  nav,
  long,
  buttonClass,
  listRef,
}: {
  nav: CampaignNav;
  long: boolean;
  buttonClass?: string;
  listRef?: React.Ref<HTMLButtonElement>;
}) {
  const step = async (direction: Direction) => {
    const save = direction === "previous" ? nav.previous : nav.next;
    if (save === null) return;
    const result = await openCampaignSave(nav, save);
    // openCampaignSave reports load failures itself.
    if (result.kind === "failed" && result.failure.kind !== "load") {
      toast.error(`Could not open the save of ${formatLongDate(save.date)}`, {
        description: openFailureText(result.failure),
      });
    }
  };
  useCampaignKeys(step);

  return (
    <div role="group" aria-label="Campaign saves" className="flex items-center">
      {(["previous", "next"] as const).map((direction) => {
        const save = direction === "previous" ? nav.previous : nav.next;
        const button = (
          <GameButton
            variant="icon"
            className={buttonClass}
            aria-label={stepLabel(direction, save)}
            disabled={save === null || nav.opening !== null}
            onClick={() => void step(direction)}
          >
            {direction === "previous" ? (
              <ChevronLeftIcon aria-hidden className="size-4" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-4" />
            )}
          </GameButton>
        );

        return (
          <span key={direction} className={direction === "next" ? "order-last" : undefined}>
            <Tooltip>
              <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
              <Tooltip.Content
                side="top"
                className="flex items-center gap-2 font-game-ui text-xs tabular-nums"
              >
                {save ? formatLongDate(save.date) : stepLabel(direction, save)}
                {save && <Kbd>{direction === "previous" ? "[" : "]"}</Kbd>}
              </Tooltip.Content>
            </Tooltip>
          </span>
        );
      })}
      <CampaignListButton
        nav={nav}
        buttonRef={listRef}
        className={cx("px-1 text-game-small text-game-ink-300", buttonClass)}
      >
        {long
          ? `Save ${nav.openIndex + 1} of ${nav.saves.length}`
          : `${nav.openIndex + 1}/${nav.saves.length}`}
      </CampaignListButton>
    </div>
  );
}

function CampaignListButton({
  nav,
  buttonRef,
  className,
  children,
}: {
  nav: CampaignNav;
  buttonRef?: React.Ref<HTMLButtonElement>;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const action = useCampaignListAction();
  const notes = campaignNotes(nav);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          ref={buttonRef}
          type="button"
          aria-label={`Save ${nav.openIndex + 1} of ${nav.saves.length}, show all saves`}
          className={cx(
            "rounded-control font-game-num whitespace-nowrap tabular-nums transition-colors hover:bg-game-panel-hover hover:text-game-ink-100",
            focusRing,
            className,
          )}
        >
          {children}
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="top"
        sideOffset={10}
        collisionPadding={16}
        className="w-72 max-w-[calc(100vw-32px)] rounded-panel border border-game-line-strong bg-game-panel-2 font-game-ui shadow-xl"
      >
        <p className={cx("px-3 pt-3", sectionLabel)}>Campaign</p>
        <SaveList nav={nav} saves={nav.saves} onOpen={() => setOpen(false)} />
        {notes.length > 0 && (
          <ul className="flex flex-col gap-0.5 border-t border-game-line px-3 py-2 text-game-small leading-[1.4] text-game-ink-500">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {action && (
          <div className="border-t border-game-line px-3 py-2">
            <GameButton
              variant="ghost"
              className="w-full"
              onClick={() => {
                setOpen(false);
                action.run();
              }}
            >
              {action.label}
            </GameButton>
          </div>
        )}
      </Popover.Content>
    </Popover>
  );
}
