import { useEffect } from "react";
import type { ReactNode } from "react";
import { PanelHostContext } from "./host";
import type { PanelHost } from "./host";
import { PathProvider } from "./nav";
import { followSet } from "./set";

/** The panels of one game: their path, and the way of what they light and narrow to its map */
export function PanelProvider({ host, children }: { host: PanelHost; children: ReactNode }) {
  const { commands } = host;
  useEffect(() => followSet(commands), [commands]);
  return (
    <PanelHostContext value={host}>
      <PathProvider>{children}</PathProvider>
    </PanelHostContext>
  );
}
