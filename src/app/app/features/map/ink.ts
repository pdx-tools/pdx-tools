type Rgb = readonly [number, number, number];

/** The relative luminance of WCAG */
function luminance(color: Rgb): number {
  const [r, g, b] = color.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const mix = (from: Rgb, to: number, share: number): Rgb => [
  from[0] + (to - from[0]) * share,
  from[1] + (to - from[1]) * share,
  from[2] + (to - from[2]) * share,
];

const css = ([r, g, b]: Rgb, alpha = 1) =>
  `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;

/**
 * The ink of a name on land of this color: the color of the land itself, only
 * as much darker or paler as reads well, so that the name belongs to the land.
 *
 * @param size The size of the letters in CSS pixels. Large letters read with less contrast.
 * @param isFound Whether the reader looks for this one name, so that it stands out from the rest
 */
export function inkOn(land: Rgb, size: number, isFound = false): { letters: string; halo: string } {
  const large = Math.min(1, Math.max(0, (size - 14) / 12));
  const target = isFound ? 9 : 5 - large;
  const ground = luminance(land);
  const reads = (letters: Rgb) => contrast(luminance(letters), ground) >= target;
  let letters: Rgb = mix(land, ground > 0.18 ? 0 : 255, 1);
  // The way that changes the land's color the least
  for (let share = 0.05; share < 1; share += 0.05) {
    const found = [mix(land, 0, share), mix(land, 255, share)].find(reads);
    if (found) {
      letters = found;
      break;
    }
  }
  // The halo only wipes borders and stripes from behind the letters.
  return { letters: css(letters), halo: css(land, 0.6) };
}

/** The mean color of land, from the color of each location by color id */
export function meanColor(colors: Uint32Array, land: Uint16Array): Rgb {
  let [r, g, b] = [0, 0, 0];
  for (const id of land) {
    const color = colors[id];
    r += (color >> 16) & 0xff;
    g += (color >> 8) & 0xff;
    b += color & 0xff;
  }
  const count = Math.max(1, land.length);
  return [r / count, g / count, b / count];
}
