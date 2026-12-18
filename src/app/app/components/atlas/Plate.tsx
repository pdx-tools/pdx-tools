import type React from "react";
import { cx } from "class-variance-authority";
import { PLATE_GEOMETRY, usePlateLayout } from "./plateLayout";

/**
 * A printed plate over the full-window canvas: paper margins, the neat line
 * in the game's identity color, the boxes that float over the plate, and the
 * bottom margin that holds the date and the rule. The canvas under it never
 * resizes; the camera frames into the clear area instead.
 */
export function Plate({
  children,
  margin,
}: {
  /** Floating boxes, positioned inside the plate. */
  children: React.ReactNode;
  /** The bottom margin's content: the date block and the rule. */
  margin: React.ReactNode;
}) {
  const layout = usePlateLayout();
  const geometry = PLATE_GEOMETRY[layout];
  const vars = {
    "--plate-m": `${geometry.margin}px`,
    "--plate-mb": `${geometry.bottom}px`,
    "--plate-gap": `${geometry.gap}px`,
    "--plate-inset": `${geometry.inset}px`,
  } as React.CSSProperties;

  return (
    <div
      data-plate-layout={layout}
      className="pointer-events-none absolute inset-0 font-game-ui text-ink"
      style={vars}
    >
      {/* Paper around the plate. It takes the pointer, so the map only moves
          from the plate itself. */}
      <div className="pointer-events-auto absolute inset-x-0 top-0 h-(--plate-m) bg-paper" />
      <div className="pointer-events-auto absolute top-0 bottom-0 left-0 w-(--plate-m) bg-paper" />
      <div className="pointer-events-auto absolute top-0 right-0 bottom-0 w-(--plate-m) bg-paper" />
      {/* The thin outer rule of a printed plate, then the neat line. */}
      {layout !== "phone" && (
        <div
          aria-hidden
          className="absolute inset-[calc(var(--plate-m)-5px)] bottom-[calc(var(--plate-mb)-5px)] border border-identity opacity-55"
        />
      )}
      <div
        aria-hidden
        className="absolute inset-(--plate-m) bottom-(--plate-mb) z-40 border-2 border-identity"
      />
      <div className="absolute inset-(--plate-m) bottom-(--plate-mb)">{children}</div>
      <div className="pointer-events-auto absolute inset-x-0 bottom-0 h-(--plate-mb) bg-paper px-(--plate-m)">
        {margin}
      </div>
    </div>
  );
}

/**
 * A framed box on the plate: paper over the map, an ink frame and the
 * atlas's double rule inside it. No shadow and no radius: a printed inset.
 * The box positions itself (relative or absolute) for the inner rule.
 */
export const framed = cx(
  "border-[1.5px] border-ink bg-paper-2",
  "before:pointer-events-none before:absolute before:inset-[3px] before:border before:border-rule before:content-['']",
);
