import { useSyncExternalStore } from "react";

/**
 * The site's one theme owner. `data-theme` on `<html>` holds the scheme the
 * page shows, and every surface reads it: Tailwind's `dark:` variant, the
 * atlas tokens, the charts and the map. The reader's choice is kept in
 * `localStorage` under `pdx-theme`; without one the page follows the system,
 * also when the system changes.
 */
export type ColorScheme = "light" | "dark";
export type ColorSchemeChoice = ColorScheme | "system";

const STORAGE_KEY = "pdx-theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * Show the stored choice, or the system's scheme without one. It is the
 * pre-paint script's body too, so it refers to nothing outside itself.
 */
function showScheme(key: string, darkQuery: string) {
  let scheme: string | null = null;
  try {
    scheme = localStorage.getItem(key);
  } catch {
    // Without storage the page follows the system.
  }
  if (scheme !== "light" && scheme !== "dark") {
    scheme = matchMedia(darkQuery).matches ? "dark" : "light";
  }
  document.documentElement.dataset.theme = scheme;
}

/**
 * Sets `data-theme` before the first paint, so no page flashes the other
 * scheme. It runs inline in the document head, ahead of the stylesheets.
 */
export const colorSchemeScript = `(${showScheme})(${JSON.stringify(STORAGE_KEY)},${JSON.stringify(DARK_QUERY)})`;

function readChoice(): ColorSchemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

const listeners = new Set<() => void>();

function show() {
  showScheme(STORAGE_KEY, DARK_QUERY);
  listeners.forEach((listener) => listener());
}

/** Store the reader's choice and show it. "system" forgets the choice. */
export function setColorSchemeChoice(next: ColorSchemeChoice) {
  try {
    if (next === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Without storage the choice lasts until the page reloads.
  }
  if (next === "system") show();
  else {
    document.documentElement.dataset.theme = next;
    listeners.forEach((listener) => listener());
  }
}

// Every page follows a change of the system while the reader has no choice,
// and a choice made in another tab, whether or not anything on it subscribes.
if (typeof window !== "undefined") {
  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (readChoice() === "system") show();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) show();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The scheme the page shows now, for code that reads it outside a render. */
export function currentColorScheme(): ColorScheme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/**
 * The page's paper, sea and ink as packed `0xRRGGBB`: the atlas tokens of the
 * scheme it shows, for a map printed on the page.
 */
export type MapTheme = { paper: number; sea: number; ink: number };

/** The map's colors now, read from the tokens on `<html>`. */
export function mapTheme(): MapTheme {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => parseInt(style.getPropertyValue(`--${name}`).trim().slice(1), 16);
  return { paper: token("paper"), sea: token("sea"), ink: token("ink") };
}

/** The scheme the page shows. Renders that depend on it are client-only. */
export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribe, currentColorScheme, () => "dark");
}

/** The reader's choice: a scheme, or the system's. */
export function useColorSchemeChoice(): ColorSchemeChoice {
  return useSyncExternalStore(subscribe, readChoice, () => "system");
}
