import type { DependencyList } from "react";
import { useSaveRead } from "@/hooks/useSaveRead";
import { useEu5Engine } from "./store";
import type { AppEngine } from "./ui-engine";

/** {@link useSaveRead} from the engine of the open save */
export const useEu5Trigger = <T>(fetch: (engine: AppEngine) => Promise<T>, deps: DependencyList) =>
  useSaveRead(useEu5Engine(), fetch, deps);
