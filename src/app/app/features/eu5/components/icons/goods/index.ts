import { spriteDimension } from "@/components/Sprite";
import data from "@/images/eu5/goods/goods.json";
import url32 from "@/images/eu5/goods/goods_x32.webp";
import url128 from "@/images/eu5/goods/goods_x128.webp";

export const goodsAtlasData: Record<string, number> = data;
export const goodsAtlasUrl32: string = url32;
export const goodsAtlasUrl128: string = url128;
export const GOODS_CELL_SIZE_32 = 32;
export const GOODS_CELL_SIZE_128 = 128;

export const goodsDimensions32 = spriteDimension({
  data,
  spriteCell: { width: GOODS_CELL_SIZE_32, height: GOODS_CELL_SIZE_32 },
});

export const goodsDimensions128 = spriteDimension({
  data,
  spriteCell: { width: GOODS_CELL_SIZE_128, height: GOODS_CELL_SIZE_128 },
});

const warnedMissing = new Set<string>();

/** The size of a small goods icon, beside a name. */
export const GOODS_ICON_SIZE = GOODS_CELL_SIZE_32 / 2;

/** A good's place in the atlas, or the default icon's for a good the atlas lacks. */
export function goodsIconIndex(key: string): number {
  const index = goodsAtlasData[key];
  if (index !== undefined) return index;
  if (process.env.NODE_ENV !== "production" && !warnedMissing.has(key)) {
    warnedMissing.add(key);
    console.warn(`[Eu5Icon] Missing icon: family="goods" id="${key}"`);
  }
  return goodsAtlasData["_default"] ?? 0;
}
