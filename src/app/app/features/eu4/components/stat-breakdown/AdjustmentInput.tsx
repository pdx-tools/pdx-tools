import type { ComponentProps } from "react";
import { cx } from "class-variance-authority";
import { Input } from "@/components/Input";

const LIMIT = 999;

/**
 * A percentage that adds to a modifier. Each edit applies, so closing what
 * holds the input loses nothing.
 */
export function AdjustmentInput({
  value,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "value" | "onChange"> & {
  /** A fraction, where -0.1 is -10%, or undefined without a number */
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <Input
      {...props}
      // Phones have no minus sign on the keyboard of a numeric text input
      type="number"
      step="any"
      min={-LIMIT}
      max={LIMIT}
      className={cx(
        "[appearance:textfield] px-1.5 py-0.5 text-right tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
      defaultValue={value === undefined ? "" : Math.round(value * 10000) / 100}
      onChange={(e) => {
        const input = e.currentTarget;
        const typed = input.valueAsNumber;
        if (Number.isNaN(typed)) {
          onChange(undefined);
          return;
        }
        const percent = Math.max(-LIMIT, Math.min(LIMIT, typed));
        if (percent !== typed) {
          input.value = String(percent);
        }
        onChange(percent / 100);
      }}
      // Scrolling over a focused input must not change it
      onWheel={(e) => e.currentTarget.blur()}
    />
  );
}
