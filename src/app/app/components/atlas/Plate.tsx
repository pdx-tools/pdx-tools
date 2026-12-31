import "./fonts.css";
import type React from "react";
import { PLATE_GEOMETRY, usePlateLayout } from "./plateLayout";

/**
 * A printed plate over the full-window canvas. The top margin says what the
 * sheet is and holds its controls, the bottom margin says when, and the neat
 * line in the game's identity color frames the plate between them, which
 * holds only the map and the inset. The canvas under it never resizes; the
 * camera frames into the clear area instead.
 */
export function Plate({
  top,
  children,
  bottom,
}: {
  /** The top margin's content: the name and the controls. */
  top: React.ReactNode;
  /** What lies on the plate, positioned inside the neat line. */
  children: React.ReactNode;
  /** The bottom margin's content: the date block and the rule. */
  bottom: React.ReactNode;
}) {
  const layout = usePlateLayout();
  const geometry = PLATE_GEOMETRY[layout];
  const vars = {
    "--plate-mt": `${geometry.top}px`,
    "--plate-m": `${geometry.margin}px`,
    "--plate-mb": `${geometry.bottom}px`,
  } as React.CSSProperties;
  const plate = "absolute inset-x-(--plate-m) top-(--plate-mt) bottom-(--plate-mb)";

  return (
    <div
      data-plate-layout={layout}
      className="pointer-events-none absolute inset-0 font-game-ui text-ink"
      style={vars}
    >
      {/* Paper around the plate. It takes the pointer, so the map only moves
          from the plate itself. */}
      <div className="pointer-events-auto absolute inset-x-0 top-0 h-(--plate-mt) bg-paper">
        {top}
      </div>
      <div className="pointer-events-auto absolute top-(--plate-mt) bottom-0 left-0 w-(--plate-m) bg-paper" />
      <div className="pointer-events-auto absolute top-(--plate-mt) right-0 bottom-0 w-(--plate-m) bg-paper" />
      {/* The thin outer rule of a printed plate, then the neat line. */}
      {layout !== "phone" && (
        <div
          aria-hidden
          className="absolute inset-x-[calc(var(--plate-m)-5px)] top-[calc(var(--plate-mt)-5px)] bottom-[calc(var(--plate-mb)-5px)] border border-identity opacity-55"
        />
      )}
      <div aria-hidden className={`${plate} z-40 border-2 border-identity`} />
      <div className={plate}>{children}</div>
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 h-(--plate-mb) bg-paper px-(--plate-m)">
        {bottom}
      </div>
    </div>
  );
}
