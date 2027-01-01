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
 */
export function inkOn(land: Rgb, size: number): { letters: string; halo: string } {
  const large = Math.min(1, Math.max(0, (size - 14) / 12));
  const target = 5 - large;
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

/**
 * The ink of a name on land of pale and dark colors, where no ink of the land's own
 * color reads on all of it: pale letters with a dark edge.
 */
export const ON_MIXED_LAND = { letters: "rgb(255, 255, 255)", halo: "rgb(16, 20, 26)" };

/** The land under a name */
export interface Ground {
  mean: Rgb;
  /** It has both dark and pale land. */
  isMixed: boolean;
}

/** The standard deviation of brightness, of 255, from which land is mixed */
const MIXED = 35;

/** The ground of land, from the color of each location by color id */
export function groundOf(colors: Uint32Array, land: Uint16Array): Ground {
  let [r, g, b, light, squares] = [0, 0, 0, 0, 0];
  for (const id of land) {
    const color = colors[id];
    const [red, green, blue] = [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    r += red;
    g += green;
    b += blue;
    const brightness = 0.299 * red + 0.587 * green + 0.114 * blue;
    light += brightness;
    squares += brightness * brightness;
  }
  const count = Math.max(1, land.length);
  const variance = squares / count - (light / count) ** 2;
  return { mean: [r / count, g / count, b / count], isMixed: variance > MIXED ** 2 };
}
