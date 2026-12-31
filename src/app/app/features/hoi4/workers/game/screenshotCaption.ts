import { formatPlateDate } from "@/lib/gameDate";
import type { GameDate, LegendEntry } from "@/wasm/wasm_hoi4";

/** The key of a picture of the whole map: what it shows, when, and what its colors say */
export function drawScreenshotCaption(
  { title, date, note, legend }: CaptionText & { legend: readonly LegendEntry[] },
  fullResolution: boolean,
): ImageBitmap {
  const line = fullResolution ? 48 : 24;
  const pad = line;
  const font = (weight: number) => `${weight} ${line * 0.7}px ui-sans-serif, system-ui, sans-serif`;
  const heading = `${title}, ${formatPlateDate(date)}`;

  const measure = new OffscreenCanvas(1, 1).getContext("2d")!;
  measure.font = font(700);
  let width = measure.measureText(heading).width;
  measure.font = font(400);
  if (note) width = Math.max(width, measure.measureText(note).width);
  for (const { label } of legend)
    width = Math.max(width, measure.measureText(label).width + line * 1.6);

  const canvas = new OffscreenCanvas(
    Math.ceil(width + 2 * pad),
    Math.ceil((legend.length + (note ? 2.3 : 1.3)) * line + 2 * pad),
  );
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fcfcf9";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#14171b";
  ctx.font = font(700);
  ctx.fillText(heading, pad, pad + line / 2);
  ctx.font = font(400);
  legend.forEach(({ label, colors, stripes }, i) => {
    const y = pad + (i + 1.3) * line;
    const size = line * 0.7;
    const top = y + (line - size) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, top, size * 1.5, size);
    ctx.clip();
    colors.forEach((color, j) => {
      ctx.fillStyle = color;
      ctx.fillRect(pad + (j * size * 1.5) / colors.length, top, size * 1.5, size);
    });
    if (stripes) {
      ctx.strokeStyle = stripes;
      ctx.lineWidth = size / 6;
      for (let x = -size; x < size * 1.5; x += size / 2.2) {
        ctx.beginPath();
        ctx.moveTo(pad + x, top + size);
        ctx.lineTo(pad + x + size, top);
        ctx.stroke();
      }
    }
    ctx.restore();
    ctx.fillStyle = "#14171b";
    ctx.fillText(label, pad + line * 1.6, y + line / 2);
  });
  if (note) ctx.fillText(note, pad, pad + (legend.length + 1.8) * line);
  return canvas.transferToImageBitmap();
}

export interface CaptionText {
  title: string;
  date: GameDate;
  /** Whose map it is, where that is not the save's */
  note: string | null;
}
