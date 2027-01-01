/** Relative luminance of "#rrggbb", from 0 for black to 1 for white */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

/**
 * A game color too close to the ground gets an edge a step darker (or
 * lighter on the dark ground); the fill is never changed. The default
 * thresholds are for lines; a mark that stands alone, such as a war's bar,
 * asks for 3:1.
 */
export function edgeFor(
  hex: string,
  dark: boolean,
  ground: string,
  least = dark ? 2.2 : 2.05,
): string | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const a = luminance(hex);
  const b = luminance(ground);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  if (ratio >= least) return null;
  const n = parseInt(hex.slice(1), 16);
  const toward = dark ? 255 : 0;
  const f = dark ? 0.45 : 0.3;
  const m = (c: number) =>
    Math.round(c + (toward - c) * f)
      .toString(16)
      .padStart(2, "0");
  return `#${m(n >> 16)}${m((n >> 8) & 255)}${m(n & 255)}`;
}
