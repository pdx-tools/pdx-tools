import React, { useRef } from "react";
import type { RefObject } from "react";

interface SideBarContainerContext {
  containerRef: RefObject<HTMLDivElement | null>;
}

const SideBarContainerContext = React.createContext<SideBarContainerContext | undefined>(undefined);

interface SideBarContainerProviderProps {
  children: React.ReactNode;
}

export const SideBarContainerProvider = ({ children }: SideBarContainerProviderProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  return (
    <SideBarContainerContext.Provider value={{ containerRef }}>
      {children}
    </SideBarContainerContext.Provider>
  );
};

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
