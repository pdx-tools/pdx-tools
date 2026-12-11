import React, { forwardRef, useState } from "react";
import type { ComponentPropsWithoutRef, ComponentRef } from "react";
import { Input } from "@/components/Input";
import { keyboardTrigger } from "@/lib/keyboardTrigger";

type InputEvent = React.SyntheticEvent<ComponentRef<typeof Input>>;
type InputNumberEvent = InputEvent & { value: number | undefined };
export const InputNumber = forwardRef<
  ComponentRef<typeof Input>,
  Omit<ComponentPropsWithoutRef<typeof Input>, "value" | "onChange"> & {
    /** Undefined when the input is empty */
    value: number | undefined;
    onChange: (e: InputNumberEvent) => void;
  }
>(function InputNumber({ value, onChange, ...props }, ref) {
  const [backing, setBacking] = useState<number | string | undefined>(value);

  // When value changes, update the backing store
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setBacking(value);
    setPrevValue(value);
  }

  const changeCb = (e: InputEvent) => {
    const text = e.currentTarget.value;
    const result = text === "" ? undefined : Number(text);
    if (Number.isNaN(result)) {
      return;
    }

    onChange({
      value: result,
      ...e,
    });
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
