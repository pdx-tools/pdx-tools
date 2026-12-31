import type { CSSProperties } from "react";
import { cx } from "class-variance-authority";
import { atlasGlyphButton } from "@/components/atlas/buttons";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import type { LandMap } from "../../features/country/landMap";
import { Cross } from "@/components/panel/icons";
import { useEu5Timelapse } from "../../store";

/** The width of the first step, which has words under it, in those of a year's */
const FIRST = 1.35;

/** When land came and when it went, over one line of years, and the way back */
export function LandLegend({ land }: { land: LandMap }) {
  const isPhone = usePlateLayout() === "phone";
  const isLocked = useEu5Timelapse().status !== "idle";
  const { atStart, steps, hasLost, leave } = land;
  return (
    <div className={cx("flex items-center", isPhone ? "gap-x-1 py-1" : "gap-x-3")}>
      <div
        className={cx(
          "@container/key",
          isPhone ? "grow" : "w-(--key) @max-[1060px]/top:w-42 @max-[1060px]/top:grow",
        )}
        style={{ "--key": `${60 + (steps.length + FIRST) * 34}px` } as CSSProperties}
      >
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-px">
          <Band label="Acquired" first={atStart.color} colors={steps.map(({ gained }) => gained)} />
          {hasLost && <Band label="Lost" colors={steps.map(({ lost }) => lost)} />}
          <div className="col-start-2 flex font-game-num text-[11px] leading-3 text-ink-2 tabular-nums">
            <span className="w-0 font-game-ui whitespace-nowrap" style={{ flexGrow: FIRST }}>
              {atStart.label}
            </span>
            {steps.map(({ year }, i) => (
              // A key of many steps in a narrow place has room for every second year, or third.
              <span
                key={year}
                className={cx(
                  "w-0 grow",
                  steps.length > 3 && [
                    i % 2 === 0 && "@min-[200px]/key:@max-[240px]/key:invisible",
                    i % 3 !== 2 && "@max-[200px]/key:invisible",
                  ],
                )}
              >
                {year}
              </span>
            ))}
          </div>
        </div>
      </div>
      <button
        type="button"
        disabled={isLocked}
        aria-label="Back to the political map"
        title="Back to the political map"
        onClick={leave}
        className={atlasGlyphButton}
      >
        <Cross />
      </button>
    </div>
  );
}

/** `first` is the color of the start, which only land that the country has can have. */
function Band({ label, first, colors }: { label: string; first?: string; colors: string[] }) {
  return (
    <>
      <span className="text-[11px] leading-[11px]">{label}</span>
      <div aria-hidden className="flex h-2 gap-px">
        <span
          // On dark paper only an edge shows it.
          className={cx("w-0", first && "outline -outline-offset-1 outline-ink-2")}
          style={{ flexGrow: FIRST, background: first }}
        />
        {colors.map((color) => (
          <span key={color} className="w-0 grow" style={{ background: color }} />
        ))}
      </div>
    </>
  );
}
