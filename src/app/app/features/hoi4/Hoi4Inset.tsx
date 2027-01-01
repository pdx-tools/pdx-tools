import { useCallback } from "react";
import { Inset } from "@/components/atlas/Inset";
import { usePanelNav } from "@/components/panel/nav";
import { setActions, useSet } from "@/components/panel/set";
import { PanelBody } from "@/features/engine/PanelBody";
import { CountryPanel } from "./pages/Country";
import { ScriptValuesPanel } from "./pages/ScriptValues";
import { WarPanel } from "./pages/War";
import { WorldPanel } from "./pages/World";
import { useHoi4, useHoi4Store } from "./store/hoi4Store";

/** The plate's docked panel. It takes the whole plate where the save has no map. */
export function Hoi4Inset() {
  const store = useHoi4Store();
  const open = useHoi4((state) => state.insetOpen);
  const picks = useHoi4((state) => state.picks);
  const hasMap = useHoi4((state) => state.summary.hasMap);
  const { path, popTo } = usePanelNav();
  const setSheetHeight = useCallback(
    (sheet: number) =>
      store.setState(({ plateCover }) => ({ plateCover: { ...plateCover, sheet } })),
    [store],
  );
  const levels = ["World", ...path.map(({ name }) => name)];
  const isOpen = open || !hasMap;
  return (
    <Inset
      open={isOpen}
      onOpenChange={(insetOpen) => store.setState({ insetOpen })}
      picks={picks}
      label={levels[path.length]}
      title={path.length === 0 ? "World" : undefined}
      path={levels.slice(0, -1).map((label, i) => ({ label, onOpen: () => popTo(i) }))}
      onBack={path.length > 0 ? () => popTo(path.length - 1) : undefined}
      onEscape={() => setActions.clear()}
      onSheetHeight={setSheetHeight}
      fills={!hasMap}
    >
      {isOpen && (
        <PanelBody>
          <OpenPage />
        </PanelBody>
      )}
    </Inset>
  );
}

function OpenPage() {
  const subject = usePanelNav().path.at(-1)?.subject;
  // Nothing here narrows, but the light goes out with its page.
  useSet(null, `${subject?.kind} ${subject?.row}`);
  switch (subject?.kind) {
    case "war":
      return <WarPanel row={subject.row} />;
    case "country":
      return <CountryPanel row={subject.row} />;
    case "script":
      return <ScriptValuesPanel row={subject.row} />;
    default:
      return <WorldPanel />;
  }
}
