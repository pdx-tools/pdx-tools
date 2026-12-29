import { useState } from "react";
import { cx } from "class-variance-authority";
import { Tooltip } from "@/components/Tooltip";
import { focusRing } from "@/components/game/focusRing";

/** The "?" of a word that this tool made up. Its text opens on hover, focus and a press. */
export function Help({ of, children }: { of: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={`About ${of}`}
          // Radix closes a tooltip on a press; here a finger has no other way to it.
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.preventDefault();
            setOpen(true);
          }}
          className={cx(
            "relative ml-1.5 inline-grid size-[18px] shrink-0 place-items-center rounded-full border border-edge align-middle font-game-ui text-[13px] leading-none font-normal text-ink-2",
            "after:absolute after:-inset-2 hover:text-ink pointer-coarse:after:-inset-3",
            focusRing,
          )}
        >
          <span aria-hidden>?</span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Content side="bottom" className="max-w-72 text-[13px] leading-[18px]">
        {children}
      </Tooltip.Content>
    </Tooltip>
  );
}
