import { flushSync } from "react-dom";
import { cx } from "class-variance-authority";
import type { CountryRef } from "@/wasm/wasm_eu5";
import { atlasGlyphButton } from "@/components/atlas/buttons";
import { focusRing } from "@/components/game/focusRing";
import { Cross } from "@/components/panel/icons";
import { nameLine } from "@/components/panel/names";
import { useOpenPage, usePanelNav } from "@/components/panel/nav";
import type { Page } from "@/components/panel/nav";
import { dequal } from "@/lib/dequal";
import { CountryFlag } from "../../panel";
import { useJumpToEntity } from "../../useJumpToEntity";
import { useEu5Context, useEu5Engine, useEu5MapMode, useEu5Timelapse } from "../../store";

export const paintName = "flex min-w-0 shrink-0 items-center gap-1.5 text-[13px] leading-4";
export const paintWords = "max-w-32 truncate @max-[1060px]/top:max-w-24 @max-[1000px]/top:max-w-12";

/** What the map paints, by name. It leads to its page, and only opens the inset if that shows already. */
export function PaintName({
  page,
  state,
  country,
  children,
}: {
  page: Page;
  state?: Record<string, unknown>;
  /** The country that it is, to go to its land. A closed inset has no table to look it up in. */
  country?: CountryRef;
  children: string;
}) {
  const store = useEu5Context();
  const openPage = useOpenPage();
  const jumpTo = useJumpToEntity();
  const { path, picked } = usePanelNav();
  const opened = path.at(-1);
  const isShown = opened
    ? dequal(opened.subject, page.subject)
    : picked?.kind === "country" && picked.key === country?.country.key;
  return (
    <button
      type="button"
      onClick={() => {
        if (!isShown) openPage(page, state);
        // First, so that the camera knows what the inset or the sheet covers.
        flushSync(() => store.getState().showPick());
        if (country) jumpTo(country.anchorLocationIdx);
      }}
      className={cx(
        paintName,
        "relative max-w-full justify-self-start pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[13px]",
        focusRing,
      )}
    >
      {country && <CountryFlag country={country} />}
      <span className={cx(paintWords, "pb-px", nameLine)}>{children}</span>
    </button>
  );
}

/** Takes the subject off the map again, for the map mode that it is over. */
export function Leave({ label }: { label: string }) {
  const { trigger } = useEu5Engine();
  const mode = useEu5MapMode();
  const isLocked = useEu5Timelapse().status !== "idle";
  return (
    <button
      type="button"
      disabled={isLocked}
      aria-label={label}
      title={label}
      onClick={() => void trigger.paint({ kind: "mode", mode })}
      // A finger's target reaches past the glyph, over the key under it.
      className={cx(
        atlasGlyphButton,
        "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
      )}
    >
      <Cross />
    </button>
  );
}
