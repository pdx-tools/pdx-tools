import { useState } from "react";
import type { ReactNode } from "react";
import PencilSquareIcon from "@heroicons/react/16/solid/PencilSquareIcon";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { AdjustmentInput } from "./AdjustmentInput";
import { AdjustmentLabel } from "./AdjustmentLabel";
import { WideRow } from "./WideRow";
import { formatPercent } from "./StatLedger";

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

function EditButton({
  autoFocus,
  onClick,
  children,
}: {
  autoFocus?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm py-0.5 text-sky-700 hover:underline focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-sky-400"
      onClick={onClick}
    >
      <PencilSquareIcon className="h-3.5 w-3.5" />
      {children}
    </button>
  );
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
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

const labels = {
  add: { start: "Add adjustment", name: "Your adjustment", remove: "Remove adjustment" },
  replace: { start: "Use your own cost", name: "Your cost", remove: "Use the calculated cost" },
};

/** The user's adjustment, and that of the country, as rows of a breakdown */
export function AdjustmentRow({
  effect,
  countryWide,
  editable,
  ...own
}: Adjustment & { editable: boolean }) {
  const { start, name, remove } = labels[effect];
  const percent = effect === "add";
  // Only the user changes what the input edits, as it can be empty while the
  // user types
  const [editing, setEditing] = useState(own.value === undefined ? undefined : "own");
  // Each press hands its focus to what replaces the button
  const [presses, setPresses] = useState(0);
  const edit = (editing?: "own" | "country") => {
    setEditing(editing);
    setPresses(presses + 1);
  };

  if (!editable) {
    return <WideRow name={<AdjustmentLabel>{name}</AdjustmentLabel>} value={own.value} />;
  }

  const ofCountry = editing === "country" && countryWide !== undefined;
  const edited = ofCountry ? countryWide : own;
  const other = ofCountry ? own : countryWide;
  const editedName = ofCountry && own.value !== undefined ? "Country-wide adjustment" : name;

  return (
    <>
      {!ofCountry && countryWide?.value !== undefined ? (
        <WideRow
          name={<EditButton onClick={() => edit("country")}>Country-wide adjustment</EditButton>}
          value={formatPercent(countryWide.value)}
        />
      ) : null}
      {editing ? (
        <WideRow
          name={<AdjustmentLabel>{editedName}</AdjustmentLabel>}
          value={
            <span className="inline-flex items-center gap-1">
              <AdjustmentInput
                key={presses}
                percent={percent}
                aria-label={percent ? `${editedName}, percent` : editedName}
                autoFocus={presses > 0}
                className="w-14"
                value={edited.value}
                onChange={edited.onChange}
              />
              {percent ? "%" : null}
              <RemoveButton
                label={remove}
                onClick={() => {
                  edit(ofCountry && own.value !== undefined ? "own" : undefined);
                  edited.onChange(undefined);
                }}
              />
            </span>
          }
        />
      ) : null}
      {/* Not when both are adjusted, as one would replace the other */}
      {editing && countryWide && other && other.value === undefined ? (
        <tr>
          <td colSpan={2}>
            <label className="ml-5 inline-flex cursor-pointer items-center gap-2 py-0.5 pointer-coarse:py-2">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-sky-600"
                checked={ofCountry}
                onChange={() => {
                  other.onChange(edited.value);
                  edited.onChange(undefined);
                  setEditing(ofCountry ? "own" : "country");
                }}
              />
              All provinces of {countryWide.country}
            </label>
          </td>
        </tr>
      ) : null}
      {ofCountry && own.value !== undefined ? (
        <WideRow
          name={<EditButton onClick={() => edit("own")}>{name}</EditButton>}
          value={formatPercent(own.value)}
        />
      ) : null}
      {!editing ? (
        <tr>
          <td colSpan={2} className="py-1">
            <EditButton autoFocus={presses > 0} onClick={() => edit("own")}>
              {start}
            </EditButton>
          </td>
        </tr>
      ) : null}
    </>
  );
}
