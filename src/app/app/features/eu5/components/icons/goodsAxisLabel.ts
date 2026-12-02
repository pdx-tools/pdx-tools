import { useSyncExternalStore } from "react";
import {
  GOODS_CELL_SIZE_32,
  GOODS_ICON_SIZE,
  goodsAtlasUrl32,
  goodsDimensions32,
  goodsIconIndex,
} from "./goods";

/** The room left of a chart's grid for the good labels. */
export const GOODS_AXIS_MARGIN = 124;
const ICON_GAP = 6;
const LABEL_GAP = 8;

let atlas: HTMLImageElement | null = null;
let loadStarted = false;
const listeners = new Set<() => void>();
const icons = new Map<string, HTMLCanvasElement>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loadStarted) {
    loadStarted = true;
    const image = new Image();
    image.addEventListener("load", () => {
      atlas = image;
      for (const notify of listeners) notify();
    });
    // Try again on the next chart that wants the icons.
    image.addEventListener("error", () => {
      loadStarted = false;
    });
    image.src = goodsAtlasUrl32;
  }
  return () => {
    listeners.delete(listener);
  };
}

/** The goods icon atlas, once it has loaded. */
export function useGoodsAtlas(): HTMLImageElement | null {
  return useSyncExternalStore(
    subscribe,
    () => atlas,
    () => null,
  );
}

// A chart's rich text takes a whole image, so cut each icon out of the atlas.
function goodIcon(image: HTMLImageElement, key: string): HTMLCanvasElement {
  const cached = icons.get(key);
  if (cached) return cached;

  const { row, col } = goodsDimensions32.coordinates(goodsIconIndex(key));
  const canvas = document.createElement("canvas");
  canvas.width = GOODS_CELL_SIZE_32;
  canvas.height = GOODS_CELL_SIZE_32;
  canvas
    .getContext("2d")
    ?.drawImage(
      image,
      col * GOODS_CELL_SIZE_32,
      row * GOODS_CELL_SIZE_32,
      GOODS_CELL_SIZE_32,
      GOODS_CELL_SIZE_32,
      0,
      0,
      GOODS_CELL_SIZE_32,
      GOODS_CELL_SIZE_32,
    );
  icons.set(key, canvas);
  return canvas;
}

/**
 * Category axis labels that put each good's icon before its name, left
 * aligned like a table column in the `GOODS_AXIS_MARGIN` left of the grid.
 * `keys` follow the axis order. The icon space is held while the atlas loads,
 * so the labels do not move.
 */
export function goodsAxisLabel(image: HTMLImageElement | null, keys: readonly string[]) {
  const rich: Record<string, object> = {
    name: { padding: [0, 0, 0, ICON_GAP] },
  };
  keys.forEach((key, i) => {
    const icon = image ? goodIcon(image, key) : undefined;
    rich[`g${i}`] = {
      width: GOODS_ICON_SIZE,
      height: GOODS_ICON_SIZE,
      ...(icon ? { backgroundColor: { image: icon } } : {}),
    };
  });

  return {
    align: "left" as const,
    margin: GOODS_AXIS_MARGIN,
    width: GOODS_AXIS_MARGIN - LABEL_GAP,
    overflow: "truncate" as const,
    formatter: (value: string, index: number) => `{g${index}|}{name|${value}}`,
    rich,
  };
}
