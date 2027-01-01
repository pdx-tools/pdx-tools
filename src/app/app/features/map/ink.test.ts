import { describe, expect, it } from "vitest";
import { groundOf, inkOn } from "./ink";

const rgb = (css: string) =>
  css
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number);

function contrast(a: number[], b: number[]): number {
  const [x, y] = [a, b].map((color) => {
    const [r, g, bl] = color.map((c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  });
  return Math.max(x, y) / Math.min(x, y);
}

describe("inkOn", () => {
  it("reads on every color of land", () => {
    const steps = [0, 51, 102, 153, 204, 255];
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const small = rgb(inkOn([r, g, b], 12).letters);
          const large = rgb(inkOn([r, g, b], 28).letters);
          // No ink has more contrast than this with the worst gray.
          expect(contrast(small, [r, g, b]), `small on ${r},${g},${b}`).toBeGreaterThan(4.5);
          expect(contrast(large, [r, g, b]), `large on ${r},${g},${b}`).toBeGreaterThan(3.9);
        }
      }
    }
  });

  it("keeps the hue of the land", () => {
    const [r, g, b] = rgb(inkOn([240, 150, 20], 20).letters);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
});

it("tells land of one brightness from land of dark and pale colors", () => {
  const colors = new Uint32Array([0x000000, 0xff0000, 0x0000ff, 0x0c1c52, 0xb9dcff]);
  expect(groundOf(colors, new Uint16Array([1, 1, 2, 2]))).toEqual({
    mean: [127.5, 0, 127.5],
    isMixed: false,
  });
  expect(groundOf(colors, new Uint16Array([3, 4])).isMixed).toBe(true);
});
