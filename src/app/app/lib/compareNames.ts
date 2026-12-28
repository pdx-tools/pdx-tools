const collator = new Intl.Collator(undefined, { sensitivity: "base" });

/** Orders names as a reader would, so Ā, Đ and Ō sort with A, D and O */
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}
