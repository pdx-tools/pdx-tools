import { useState } from "react";

/**
 * The data to draw: the last that came while the query asks again, such as
 * for more countries, so the chart does not blank in between. A held value
 * carries what it is of, such as its mana types, so nothing labels it as the
 * value asked for.
 */
export function useHeld<T>(value: T, answered: boolean): T {
  const [last, setLast] = useState<T | null>(null);
  if (answered && last !== value) setLast(value);
  return answered || last === null ? value : last;
}
