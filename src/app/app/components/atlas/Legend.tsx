import { useCallback, useState } from "react";
import { cx } from "class-variance-authority";
import { Popover } from "@/components/Popover";
import { atlasLineButton } from "./buttons";
import { Chevron, menuPanel } from "./Menu";

/** What one color of the map says, or one kind of land in several colors */
export type KeyEntry = {
  label: string;
  colors: readonly string[];
  /** Stripes over the first color, as on occupied land */
  stripes?: string | null;
  /** A line inside the edge, as on the land of a subject */
  band?: string;
};

function fill({ colors, stripes }: KeyEntry) {
  if (stripes)
    return `repeating-linear-gradient(135deg, ${colors[0]} 0 2.5px, ${stripes} 2.5px 5px)`;
  const part = 100 / colors.length;
  const stops = colors.map((color, i) => `${color} ${i * part}% ${(i + 1) * part}%`);
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

type Key = {
  entries: readonly KeyEntry[];
  /** What else the map needs to say, such as that it is not that of the save */
  note?: string | null;
};

/**
 * The legend of a map mode with separate colors, each a swatch with its name. Where the
 * top line has no height for all rows, a button opens the full list.
 */
export function KeyLegend(key: Key) {
  const [isCut, setIsCut] = useState(false);
  // The list has its full height in a box that cuts it, so it changes size with the room and with its words.
  const listRef = useCallback((list: HTMLUListElement) => {
    const box = list.parentElement!;
    const observer = new ResizeObserver(() => setIsCut(list.offsetHeight > box.clientHeight));
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  return (
    <div data-key-legend className="flex min-w-0 items-center gap-1">
      <div
        className={cx(
          "max-h-8 min-w-0 overflow-hidden pointer-coarse:max-h-12",
          // On the plate it has the height that it needs.
          "in-data-[plate-layout=phone]:max-h-none! pointer-coarse:@max-[960px]/top:max-h-none!",
        )}
      >
        <ul
          ref={listRef}
          aria-label="Legend"
          className="flex flex-wrap items-center gap-x-3 text-xs leading-4"
        >
          <KeyItems {...key} />
        </ul>
      </div>
      {isCut && (
        <Popover>
          <Popover.Trigger aria-label="All of the legend" className={atlasLineButton}>
            All
            <Chevron />
          </Popover.Trigger>
          <Popover.Content
            align="end"
            collisionPadding={8}
            aria-label="Legend"
            className={cx(
              menuPanel,
              "max-h-(--radix-popover-content-available-height) overflow-y-auto px-3 py-2",
            )}
          >
            <ul className="flex flex-col gap-1.5 text-[13px] leading-4">
              <KeyItems {...key} />
            </ul>
          </Popover.Content>
        </Popover>
      )}
    </div>
  );
}

/** A color of the map and what it says */
export function KeyItem(entry: KeyEntry) {
  const { label, colors, band } = entry;
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className={cx(
          "h-3 shrink-0 border border-ink-2",
          colors.length > 1 ? "w-[22px]" : band ? "w-4.5" : "w-3",
        )}
        style={{ background: fill(entry), boxShadow: band && `inset 0 0 0 2px ${band}` }}
      />
      {label}
    </span>
  );
}

function KeyItems({ entries, note }: Key) {
  return (
    <>
      {entries.map((entry) => (
        <li key={entry.label}>
          <KeyItem {...entry} />
        </li>
      ))}
      {note && <li className="text-ink-2">{note}</li>}
    </>
  );
}

/** Stands where the legend was on a plate whose map files do not match the save */
export const NoMapLegend = ({ version }: { version: string | null }) => (
  <p role="status" className="text-[13px] text-ink-2">
    {version ? `No map for ${version}` : "No map"}
  </p>
);
