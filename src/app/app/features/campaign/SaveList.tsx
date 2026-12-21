import { useLayoutEffect, useRef } from "react";
import ArrowUpTrayIcon from "@heroicons/react/16/solid/ArrowUpTrayIcon";
import { cx } from "class-variance-authority";
import { focusRingInset } from "@/components/game/focusRing";
import { formatLongDate } from "@/features/timeline/date";
import { InThisBrowser } from "./InThisBrowser";
import { openCampaignSave } from "./openSave";
import type { CampaignNav } from "./useCampaignNav";
import { otherCampaignText, saveProblemText } from "./saveText";
import type { CampaignSave } from "./types";

/**
 * Select a campaign save and report successful navigation. A rule divides the
 * lines. The arrow keys move between rows.
 */
export function SaveList({
  nav,
  lines,
  onOpen,
}: {
  nav: CampaignNav;
  lines: readonly (readonly CampaignSave[])[];
  onOpen: () => void;
}) {
  // Keep the initial scroll position stable as file metadata arrives.
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    listRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "center" });
  }, []);

  const moveFocus = (event: React.KeyboardEvent) => {
    const rows = [...event.currentTarget.querySelectorAll("button")];
    const at = rows.findIndex((row) => row === document.activeElement);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    rows[to]?.focus();
  };

  const saves = lines.flat();
  const tabStop = saves.find((save) => save.isOpen) ?? saves[0];
  return (
    <>
      <div ref={listRef} onKeyDown={moveFocus} className="max-h-72 overflow-y-auto">
        {lines.map((line) => {
          const dates = line.map((save) => formatLongDate(save.date));
          return (
            <ul key={line[0].key} className="border-game-line py-1 not-first:border-t">
              {line.map((save, i) => (
                <SaveRow
                  key={save.key}
                  nav={nav}
                  save={save}
                  date={dates[i]}
                  sharesDate={dates[i] === dates[i - 1] || dates[i] === dates[i + 1]}
                  tabIndex={save === tabStop ? 0 : -1}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          );
        })}
      </div>
      {saves.some((save) => save.source.kind === "local" && save.source.kept) && (
        <p className="border-t border-game-line px-3 py-2 text-xs text-game-ink-300">
          <InThisBrowser />
        </p>
      )}
    </>
  );
}

function SaveRow({
  nav,
  save,
  date,
  sharesDate,
  tabIndex,
  onOpen,
}: {
  nav: CampaignNav;
  save: CampaignSave;
  date: string;
  sharesDate: boolean;
  tabIndex: number;
  onOpen: () => void;
}) {
  const { source } = save;
  const uploader = source.kind === "upload" ? source.userName : source.upload?.userName;
  const uploaded = source.kind === "upload" || source.upload !== null;
  const uploadedText = uploader ? `Uploaded by ${uploader}` : "Uploaded";
  return (
    <li>
      <button
        type="button"
        aria-current={save.isOpen || undefined}
        aria-busy={nav.opening === save.key || undefined}
        tabIndex={tabIndex}
        className={cx(
          "w-full px-3 py-1.5 text-left text-game-ink-100 transition-colors aria-busy:motion-safe:animate-pulse pointer-coarse:py-2.5",
          save.isOpen ? "bg-game-accent-soft" : "hover:bg-game-panel-hover",
          focusRingInset,
        )}
        onClick={async () => {
          // Keep the list open when navigation fails.
          if (save.isOpen || (await openCampaignSave(nav, save)).kind === "navigated") onOpen();
        }}
      >
        <span className="flex items-center gap-3 text-[13px] leading-5">
          <span className="shrink-0 font-game-num tabular-nums">{date}</span>
          <span className="ml-auto flex min-w-0 items-center gap-2 text-game-small text-game-ink-300">
            {sharesDate && <span className="truncate">{save.name}</span>}
            {source.kind === "local" && source.kept === false && (
              <span className="shrink-0">Not kept</span>
            )}
            {uploaded && (
              <span title={uploadedText} className="shrink-0">
                <ArrowUpTrayIcon aria-hidden className="size-3.5" />
                <span className="sr-only">{uploadedText}</span>
              </span>
            )}
          </span>
        </span>
        {save.problem !== null && (
          <span className="mt-1 block text-game-small leading-[1.4] text-game-warn">
            {saveProblemText(save.problem)}
          </span>
        )}
        {save.membership === "different" && (
          <span className="mt-1 block text-game-small leading-[1.4] text-game-warn">
            {otherCampaignText}
          </span>
        )}
      </button>
    </li>
  );
}
