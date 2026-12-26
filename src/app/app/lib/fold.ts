/** Letters that Unicode does not take apart into a base and a mark */
const BASE: Record<string, string> = {
  ł: "l",
  đ: "d",
  ø: "o",
  ı: "i",
  ħ: "h",
  ß: "ss",
  æ: "ae",
  œ: "oe",
};

/** Text to find in, without accents and apostrophes: "lodz" finds Łódź, and "xian" Xī'ān. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\p{M}'‘’]/gu, "")
    .toLowerCase()
    .replace(/[łđøıħßæœ]/g, (c) => BASE[c]);
}
