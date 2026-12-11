import { useState } from "react";
import type { MouseEventHandler, ReactNode } from "react";
import PencilSquareIcon from "@heroicons/react/16/solid/PencilSquareIcon";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { AdjustmentInput } from "./AdjustmentInput";
import { WideRow } from "./WideRow";

type Edit = {
  /** Undefined without an adjustment */
  value: number | undefined;
  onChange: (value: number | undefined) => void;
};

export type Adjustment = Edit & {
  /**
   * `add` a fraction to the modifiers, where -0.1 is -10%, or `replace` the
   * total with a cost
   */
  effect: "add" | "replace";
  /** When given, the user can adjust all provinces of the country instead */
  countryWide?: Edit & { country: string };
};

export function AdjustmentLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sky-800 dark:text-sky-300">
      <PencilSquareIcon className="h-3.5 w-3.5 shrink-0" />
      {children}
    </span>
  );
}

export function RemoveButton({
  label,
  onClick,
}: {
  label: string;
  onClick: MouseEventHandler<HTMLElement>;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className="cursor-pointer rounded p-1 opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-sky-600"
      onClick={onClick}
    >
      <XMarkIcon className="h-4 w-4" />
    </button>
  );
}

function AdjustmentField({
  name,
  removeLabel,
  percent,
  autoFocus,
  value,
  onChange,
  onRemove,
}: Edit & {
  name: string;
  removeLabel: string;
  percent: boolean;
  autoFocus?: boolean;
  onRemove: () => void;
}) {
  return (
    <WideRow
      name={<AdjustmentLabel>{name}</AdjustmentLabel>}
      value={
        <span className="inline-flex items-center gap-1">
          <AdjustmentInput
            percent={percent}
            aria-label={percent ? `${name}, percent` : name}
            autoFocus={autoFocus}
            className="w-14"
            value={value}
            onChange={onChange}
          />
          {percent ? "%" : null}
          <RemoveButton
            label={removeLabel}
            onClick={() => {
              onRemove();
              onChange(undefined);
            }}
          />
        </span>
      }
    />
  );
}

const labels = {
  add: { start: "Add adjustment", name: "Your adjustment", remove: "Remove adjustment" },
  replace: { start: "Use your own cost", name: "Your cost", remove: "Use the calculated cost" },
};

/** The user's adjustments, as rows of a breakdown */
export function AdjustmentRow({
  effect,
  countryWide,
  editable,
  ...own
}: Adjustment & { editable: boolean }) {
  const { start, name, remove } = labels[effect];
  const percent = effect === "add";
  // Only the user hides a field, as it can be empty while the user types
  const [shown, setShown] = useState({
    own: own.value !== undefined,
    country: countryWide?.value !== undefined,
  });
  // Each press of a button hands its focus to the own field, or what adds it
  const [presses, setPresses] = useState(0);
  const press = (change: Partial<typeof shown>) => {
    setShown({ ...shown, ...change });
    setPresses(presses + 1);
  };

  if (!editable) {
    return <WideRow name={<AdjustmentLabel>{name}</AdjustmentLabel>} value={own.value} />;
  }

  return (
    <>
      {countryWide && shown.country ? (
        <AdjustmentField
          {...countryWide}
          name="Country-wide adjustment"
          removeLabel="Remove country-wide adjustment"
          percent={percent}
          onRemove={() => press({ country: false })}
        />
      ) : null}
      {shown.own ? (
        <AdjustmentField
          key={presses}
          {...own}
          name={name}
          removeLabel={remove}
          percent={percent}
          autoFocus={presses > 0}
          onRemove={() => press({ own: false })}
        />
      ) : null}
      {/* Not when both are adjusted, as one would replace the other */}
      {countryWide && shown.own !== shown.country ? (
        <tr>
          <td colSpan={2}>
            <label className="ml-5 inline-flex cursor-pointer items-center gap-2 py-0.5 pointer-coarse:py-2">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-sky-600"
                checked={shown.country}
                onChange={() => {
                  const [from, to] = shown.own ? [own, countryWide] : [countryWide, own];
                  to.onChange(from.value);
                  from.onChange(undefined);
                  setShown({ own: shown.country, country: shown.own });
                  setPresses(0);
                }}
              />
              All provinces of {countryWide.country}
            </label>
          </td>
        </tr>
      ) : null}
      {!shown.own ? (
        <tr key={presses}>
          <td colSpan={2} className="py-1">
            <button
              type="button"
              autoFocus={presses > 0}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm py-0.5 text-sky-700 hover:underline focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-sky-400"
              onClick={() => press({ own: true })}
            >
              <PencilSquareIcon className="h-3.5 w-3.5" />
              {start}
            </button>
          </td>
        </tr>
      ) : null}
    </>
  );
}
