import { createContext, useContext } from "react";
import { useStore } from "zustand";
import { check } from "@/lib/isPresent";
import type { CountryTag } from "../types/models";
import type { Eu4State, Eu4Store } from "./eu4Store";

// Flags show outside a save too, such as on the home page. Import only types
// from the store here, so those pages do not load it.

export const Eu4SaveContext = createContext<Eu4Store | null>(null);

export function useEu4Context() {
  return check(useContext(Eu4SaveContext), "Missing Eu4 Save Context");
}

export function useInEu4Analysis() {
  return useContext(Eu4SaveContext) != undefined;
}

export const useEu4Store = <T>(selector: (state: Eu4State) => T): T =>
  useStore(useEu4Context(), selector);
export const useEu4Actions = () => useEu4Store((x) => x.actions);
export const useColonialOverlord = (tag: CountryTag) =>
  useEu4Store((x) => x.save.meta.colonialSubjects).get(tag);
