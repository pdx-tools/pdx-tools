import React, { useRef } from "react";
import type { RefObject } from "react";

interface SideBarContainerContext {
  containerRef: RefObject<HTMLDivElement | null>;
  /** The side bar that this one opened over */
  parent: SideBarContainerContext | undefined;
  /** Fold the side bar back from covering the map, done once it has */
  fold?: () => Promise<void>;
}

const SideBarContainerContext = React.createContext<SideBarContainerContext | undefined>(undefined);

interface SideBarContainerProviderProps {
  children: React.ReactNode;
  /** The side bar's element, when it already has a ref */
  containerRef?: RefObject<HTMLDivElement | null>;
  fold?: () => Promise<void>;
}

export const SideBarContainerProvider = ({
  children,
  containerRef: given,
  fold,
}: SideBarContainerProviderProps) => {
  const own = useRef<HTMLDivElement>(null);
  const parent = React.useContext(SideBarContainerContext);
  return (
    <SideBarContainerContext.Provider value={{ containerRef: given ?? own, parent, fold }}>
      {children}
    </SideBarContainerContext.Provider>
  );
};

/** How much of the map's right side the side bar and those under it cover */
export function coveredWidth(container: SideBarContainerContext | undefined): number {
  if (!container) return 0;
  const width = container.containerRef.current?.getBoundingClientRect().width ?? 0;
  return Math.max(width, coveredWidth(container.parent));
}

export function useSideBarContainer() {
  const data = React.useContext(SideBarContainerContext);
  if (data === undefined) {
    throw new Error("side bar container is undefined");
  }

  return data;
}

export function useSideBarContainerRef() {
  return useSideBarContainer().containerRef;
}
