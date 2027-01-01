/** The panel in the corner of a picture of the map: what it shows, when, and the scale of its colors */
export function drawScreenshotCaption({
  title,
  date,
  note,
  mode,
  scale,
  fullResolution,
}: {
  title: string;
  date: string;
  /** Whose map it is, where that is not the save's */
  note: string | null;
  mode: string;
  scale: { colors: readonly string[]; labels: readonly [string, string, string] } | null;
  /** A picture of half the size has a caption of half the size. */
  fullResolution: boolean;
}): ImageBitmap {
  const unit = fullResolution ? 2 : 1;
  const padding = 24 * unit;
  const width = 480 * unit;
  /** The place of the scale */
  const below = note ? 28 : 0;
  const height = ((scale ? 152 : 104) + below) * unit;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Failed to create a canvas for the caption");
  const font = (weight: number, px: number) => {
    ctx.font = `${weight} ${px * unit}px "Sofia Sans", ui-sans-serif, sans-serif`;
  };

  ctx.fillStyle = "#fcfcfa";
  ctx.fillRect(0, 0, width, height);
  ctx.lineWidth = 4 * unit;
  ctx.strokeStyle = "#1b1f24";
  ctx.strokeRect(0, 0, width, height);
  ctx.fillStyle = "#1b1f24";
  font(600, 26);
  ctx.fillText(title, padding, 44 * unit, width - 2 * padding);
  font(400, 20);
  ctx.fillText(`${mode}, ${date}`, padding, 76 * unit, width - 2 * padding);
  if (note) ctx.fillText(note, padding, 104 * unit, width - 2 * padding);

  if (scale) {
    const right = width - padding;
    const ramp = ctx.createLinearGradient(padding, 0, right, 0);
    const last = scale.colors.length - 1;
    scale.colors.forEach((color, i) => ramp.addColorStop(i / last, color));
    ctx.fillStyle = ramp;
    ctx.fillRect(padding, (94 + below) * unit, right - padding, 12 * unit);
    ctx.fillStyle = "#1b1f24";
    font(400, 16);
    for (const [i, align] of (["left", "center", "right"] as const).entries()) {
      ctx.textAlign = align;
      ctx.fillText(scale.labels[i], padding + ((right - padding) * i) / 2, (128 + below) * unit);
    }
  }
  return canvas.transferToImageBitmap();
}
