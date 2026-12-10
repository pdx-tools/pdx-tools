import { useState } from "react";
import type { ReactNode } from "react";
import PencilSquareIcon from "@heroicons/react/16/solid/PencilSquareIcon";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { AdjustmentInput } from "./AdjustmentInput";

export type Adjustment = {
  /** A fraction, where -0.1 is -10%, or undefined without an adjustment */
  value: number | undefined;
  onChange: (value: number | undefined) => void;
};

export function AdjustmentLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sky-800 dark:text-sky-300">
      <PencilSquareIcon className="h-3.5 w-3.5 shrink-0" />
      {children}
    </span>
  );
}

/** Edits the user's adjustment, as a row of a breakdown */
export function AdjustmentRow({ value, onChange }: Adjustment) {
  // Only the buttons change whether the input shows, as it can be empty while
  // the user types. Either button hands its focus to what replaces it.
  const [editing, setEditing] = useState(value !== undefined);
  const [pressed, setPressed] = useState(false);
  const edit = (editing: boolean) => {
    setEditing(editing);
    setPressed(true);
  };

  if (!editing) {
    return (
      <tr>
        <td colSpan={2} className="py-1">
          <button
            type="button"
            autoFocus={pressed}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm py-0.5 text-sky-700 hover:underline focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-sky-400"
            onClick={() => edit(true)}
          >
            <PencilSquareIcon className="h-3.5 w-3.5" />
            Add adjustment
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <th scope="row" className="py-0.5 pr-6 text-left font-normal">
        <AdjustmentLabel>Your adjustment</AdjustmentLabel>
      </th>
      <td className="py-0.5 text-right whitespace-nowrap">
        <span className="inline-flex items-center gap-1">
          <AdjustmentInput
            aria-label="Your adjustment, percent"
            autoFocus={pressed}
            className="w-14"
            value={value}
            onChange={onChange}
          />
          %
          <button
            type="button"
            aria-label="Remove adjustment"
            className="cursor-pointer rounded p-1 opacity-60 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-sky-600"
            onClick={() => {
              edit(false);
              onChange(undefined);
            }}
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </span>
      </td>
    </tr>
  );
}
