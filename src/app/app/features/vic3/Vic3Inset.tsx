import { useCallback } from "react";
import { Inset } from "@/components/atlas/Inset";
import { setActions } from "@/components/panel/set";
import { PanelBody } from "@/features/engine/PanelBody";
import { MODE_LABELS } from "./measures";
import { CountryPanel } from "./panel/CountryPanel";
import { WorldPanel } from "./panel/WorldPanel";
import { useEngine, useSave, useVic3 } from "./store/vic3Store";

/** The docked panel: the world, or the picked country */
export function Vic3Inset() {
  const { hasMap, countries } = useSave();
  const engine = useEngine();
  const country = useVic3(({ view }) => view.pick?.country ?? null);
  const mode = useVic3(({ view }) => view.mode);
  const open = useVic3((state) => state.insetOpen);
  const picks = useVic3((state) => state.insetPicks);
  const setSheetHeight = useCallback((px: number) => engine.setPlateCover("sheet", px), [engine]);
  const isWorld = country === null;
  const toWorld = () => engine.toWorld();
  return (
    <Inset
      open={open}
      onOpenChange={engine.setInsetOpen}
      picks={picks}
      label={`${isWorld ? "World" : countries.name[country]} · ${MODE_LABELS[mode]}`}
      title={isWorld ? "World" : undefined}
      path={isWorld ? [] : [{ label: "World", onOpen: toWorld }]}
      onBack={isWorld ? undefined : toWorld}
      onEscape={() => setActions.clear()}
      onSheetHeight={setSheetHeight}
      fills={!hasMap}
    >
      {(open || !hasMap) && (
        <PanelBody>{isWorld ? <WorldPanel /> : <CountryPanel row={country} />}</PanelBody>
      )}
    </Inset>
  );
}
