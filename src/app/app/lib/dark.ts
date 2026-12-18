import { currentColorScheme } from "@/components/atlas/colorScheme";

/** True when the page is dark. */
export function isDarkMode() {
  return currentColorScheme() === "dark";
}
