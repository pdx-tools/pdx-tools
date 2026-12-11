import type { ComponentProps } from "react";
import { cx } from "class-variance-authority";
import { Input } from "@/components/Input";

const LIMIT = 999;

/**
 * A percentage that adds to a modifier, or a whole cost. Each edit applies, so
 * closing what holds the input loses nothing.
 */
export function AdjustmentInput({
  percent = true,
  value,
  onChange,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "value" | "onChange"> & {
  percent?: boolean;
  /** A fraction if a percentage, where -0.1 is -10%, or undefined without a number */
  value: number | undefined;
  onChange: (value: number | undefined) => void;
}) {
  const min = percent ? -LIMIT : 0;
  return (
    <Input
      {...props}
      // Phones have no minus sign on the keyboard of a numeric text input
      type="number"
      step={percent ? "any" : 1}
      min={min}
      max={LIMIT}
      className={cx(
        "[appearance:textfield] px-1.5 py-0.5 text-right tabular-nums [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
      defaultValue={value === undefined ? "" : percent ? Math.round(value * 10000) / 100 : value}
      onChange={(e) => {
        const input = e.currentTarget;
        const typed = input.valueAsNumber;
        if (Number.isNaN(typed)) {
          onChange(undefined);
          return;
        }
        const limited = Math.max(min, Math.min(LIMIT, typed));
        const amount = percent ? limited : Math.trunc(limited);
        if (amount !== typed) {
          input.value = String(amount);
        }
        onChange(percent ? amount / 100 : amount);
      }}
      // What isn't a number, like a lone minus sign, counts for nothing
      onBlur={(e) => {
        if (Number.isNaN(e.currentTarget.valueAsNumber)) {
          e.currentTarget.value = "";
        }
      }}
      // Scrolling over a focused input must not change it
      onWheel={(e) => e.currentTarget.blur()}
    />
  );
}
