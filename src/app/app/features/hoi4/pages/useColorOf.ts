import { useCallback } from "react";
import { useColorScheme } from "@/components/atlas/colorScheme";
import type { ThemeColor } from "@/wasm/wasm_hoi4";

/** The color of a country or a side on the page as it is now, light or dark */
export function useColorOf() {
  const scheme = useColorScheme();
  return useCallback((color: ThemeColor) => color[scheme], [scheme]);
}
