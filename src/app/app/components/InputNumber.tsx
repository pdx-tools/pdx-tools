import React, { forwardRef, useState } from "react";
import type { ComponentPropsWithoutRef, ComponentRef } from "react";
import { Input } from "@/components/Input";
import { keyboardTrigger } from "@/lib/keyboardTrigger";

type InputEvent = React.SyntheticEvent<ComponentRef<typeof Input>>;
export const InputNumber = forwardRef<
  ComponentRef<typeof Input>,
  Omit<ComponentPropsWithoutRef<typeof Input>, "value" | "onChange" | "max"> & {
    /** A whole number, or undefined when the input is empty */
    value: number | undefined;
    onChange: (value: number | undefined) => void;
    max: number;
  }
>(function InputNumber({ value, onChange, max, ...props }, ref) {
  const [backing, setBacking] = useState<number | string | undefined>(value);

  // When value changes, update the backing store
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setBacking(value);
    setPrevValue(value);
  }

  const changeCb = (e: InputEvent) => {
    const text = e.currentTarget.value.trim();
    const typed = text === "" ? undefined : Number(text);
    if (typed !== undefined && !(Number.isInteger(typed) && typed >= 0 && typed <= max)) {
      setBacking(value);
      return;
    }

    setBacking(typed);
    onChange(typed);
  };

  return (
    <Input
      ref={ref}
      {...props}
      inputMode="numeric"
      type="text"
      value={backing ?? ""}
      onKeyDown={keyboardTrigger(changeCb, "Enter")}
      onBlur={changeCb}
      onChange={(e) => setBacking(e.currentTarget.value)}
    />
  );
});
