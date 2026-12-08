import { useState } from "react";

/**
 * The data to draw: the last that came while the query asks again, such as
 * for more countries, so the chart does not blank in between.
 */
export function useHeld<T>(value: T, answered: boolean, figure: string): T {
  const [last, setLast] = useState<{ figure: string; value: T } | null>(null);
  if (answered && (last?.value !== value || last.figure !== figure)) setLast({ figure, value });
  // Only the same figure's last value stands in; another figure's would mislabel it.
  return answered || last?.figure !== figure ? value : last.value;
}
