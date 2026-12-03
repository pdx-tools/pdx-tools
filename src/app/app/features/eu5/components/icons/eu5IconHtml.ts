import { escapeEChartsHtml } from "@/components/viz/EChart";
import { GOODS_ICON_SIZE, goodsAtlasUrl32, goodsDimensions32, goodsIconIndex } from "./goods";

function goodsIconHtml(id: string): string {
  const { row, col } = goodsDimensions32.coordinates(goodsIconIndex(id));
  const size = GOODS_ICON_SIZE;
  const x = col * size;
  const y = row * size;
  const totalW = goodsDimensions32.cols * size;
  const totalH = goodsDimensions32.rows * size;
  return `<span style="display:inline-block;width:${size}px;height:${size}px;background-image:url(${goodsAtlasUrl32});background-position:-${x}px -${y}px;background-size:${totalW}px ${totalH}px;vertical-align:middle"></span>`;
}

/** A good's icon and bold name, for a chart tooltip. */
export function goodNameHtml(good: { key: string; name: string }): string {
  return `<span style="display:inline-flex;align-items:center;gap:6px;vertical-align:middle">${goodsIconHtml(good.key)}<strong>${escapeEChartsHtml(good.name)}</strong></span>`;
}
