import { CursorTooltip } from "@/components/CursorTooltip";
import type { CursorPosition } from "@/components/CursorTooltip";
import { figure } from "@/components/panel/forms";
import type { Figures } from "../figures";
import { MEASURES } from "../measures";
import { overlordOf } from "../panel/names";
import { useSave, useVic3 } from "../store/vic3Store";
import type { Vic3Hover, Vic3MapMode, Vic3Save } from "../types";

function figureAt(
  { country, state }: Vic3Hover,
  mode: Vic3MapMode,
  save: Vic3Save,
  figures: Figures,
): string {
  if (mode !== "political") {
    const value =
      mode === "standardOfLiving"
        ? save.states.standardOfLiving[state]
        : figures[mode].now[country];
    return Number.isNaN(value) ? "no record" : figure(value, MEASURES[mode].alone);
  }
  const { countries } = save;
  const overlord = overlordOf(save, country);
  return overlord === null
    ? ""
    : `${countries.subject[country] || "Subject"} of ${countries.name[overlord]}`;
}

export function Vic3CursorTooltip({ cursorRef }: { cursorRef: React.RefObject<CursorPosition> }) {
  const save = useSave();
  const hover = useVic3((state) => state.hover);
  const { mode, pick } = useVic3(({ view }) => view);
  return (
    <CursorTooltip cursorRef={cursorRef} visible={hover !== null}>
      {hover && <Content hover={hover} mode={mode} picked={pick?.country} save={save} />}
    </CursorTooltip>
  );
}

/** A figure stands behind the name of what it measures: the state, or the country that it is part of. */
function Content({
  hover,
  mode,
  picked,
  save: { states, countries },
  save,
}: {
  hover: Vic3Hover;
  mode: Vic3MapMode;
  picked: number | undefined;
  save: Vic3Save;
}) {
  const figures = useVic3(({ shown }) => shown.figures);
  const country = countries.name[hover.country];
  const isOfState = mode === "standardOfLiving";
  const isState = isOfState || hover.country === picked;
  const text = figureAt(hover, mode, save, figures);
  const value = text && <span className="font-game-num text-game-ink-500">{text}</span>;
  return (
    <div className="flex gap-2 rounded-control border border-game-line-strong bg-game-overlay px-2.5 py-1.5 font-game-ui text-xs text-game-ink-100 shadow-lg backdrop-blur-sm">
      <span className="font-medium">{isState ? states.name[hover.state] : country}</span>
      {isOfState && value}
      {isState && <span className="text-game-ink-500">{country}</span>}
      {!isOfState && value}
    </div>
  );
}
