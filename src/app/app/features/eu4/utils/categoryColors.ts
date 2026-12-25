/**
 * Seven hues and a gray for the rest, where every pair, not only neighbors in
 * a stack, stays apart for protanopia, deuteranopia and tritanopia, and
 * passes 3:1 against the sheet. Dark mode holds two of them a step darker.
 */
const light = {
  blue: "#205aec",
  orange: "#f9570e",
  purple: "#983ab7",
  green: "#19a154",
  brown: "#ab4607",
  pink: "#d274a6",
  violet: "#9181fc",
  gray: "#636972",
};

export type CategoryColor = keyof typeof light;

const dark: typeof light = { ...light, pink: "#cf71a3", violet: "#8a7af4" };

/** Colors that tell categories apart in a chart, for the sheet's theme. */
export const categoryColors = (isDark: boolean) => (isDark ? dark : light);
