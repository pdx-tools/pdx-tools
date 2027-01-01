import type { CSSProperties } from "react";
import { cx } from "class-variance-authority";
import type { KeyCountry, MapKey } from "@/wasm/wasm_eu5";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { CountryFlag } from "../../panel";
import { GAME_START } from "../../tables";
import { Leave, PaintName, paintName, paintWords } from "./PaintName";

/** The width of the first step, which has words under it, in those of a year's */
const FIRST = 1.35;

/** When land came and when it went, over one line of years, and the way back */
export function LandLegend({
  country,
  atStart,
  steps,
  hasLost,
}: Extract<MapKey, { kind: "land" }>) {
  const isPhone = usePlateLayout() === "phone";
  return (
    <div
      className={cx(
        "items-center",
        isPhone ? "grid grid-cols-[minmax(0,1fr)_auto] gap-x-1 pb-1" : "flex gap-x-3",
      )}
    >
      <Subject {...country} />
      <div
        className={cx(
          "@container/key",
          isPhone ? "order-last col-span-2" : "w-(--key) @max-[1430px]/top:w-34",
        )}
        style={{ "--key": `${60 + (steps.length + FIRST) * 34}px` } as CSSProperties}
      >
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-px">
          <Band label="Acquired" first={atStart} colors={steps.map(({ gained }) => gained)} />
          {hasLost && <Band label="Lost" colors={steps.map(({ lost }) => lost)} />}
          <div className="col-start-2 flex font-game-num text-[11px] leading-3 text-ink-2 tabular-nums">
            <span className="w-0 font-game-ui whitespace-nowrap" style={{ flexGrow: FIRST }}>
              {/* The next label is the first year of the record. */}
              {steps[0].year === GAME_START ? "At start" : "Before"}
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
      <Leave label="Back to the political map" />
    </div>
  );
}

/** A country that is gone has no page to lead to. */
function Subject(of: KeyCountry) {
  if (of.kind === "former")
    return (
      <span className={paintName}>
        <CountryFlag country={of.country} />
        <span className={paintWords}>{of.country.name}</span>
      </span>
    );
  const subject = { kind: "country", row: of.row } as const;
  const { name } = of.country.country;
  return (
    <PaintName
      page={{ subject, name, land: subject }}
      state={{ tab: "territory" }}
      country={of.country}
    >
      {name}
    </PaintName>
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
