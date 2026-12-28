import { RadioGroup } from "radix-ui";
import { cx } from "class-variance-authority";
import { setColorSchemeChoice, useColorSchemeChoice } from "./colorScheme";
import type { ColorSchemeChoice } from "./colorScheme";

const CHOICES: { value: ColorSchemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
  { value: "dark", label: "Dark" },
];

/**
 * An option of the switch. The checked one carries an ink rule under it, the
 * others are ink-2: ink fill stays the pressed tool's cue.
 */
const optionClass = cx(
  "inline-grid h-8 shrink-0 place-items-center px-2.5 text-[13px] text-ink-2 hover:bg-hover active:bg-press pointer-coarse:h-11",
  "aria-checked:text-ink aria-checked:shadow-[inset_0_-2px_0_var(--ink)]",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink",
);

function isChoice(value: string): value is ColorSchemeChoice {
  return CHOICES.some((choice) => choice.value === value);
}

/**
 * The theme as one three-way switch: Light, System, Dark. It is one stop for
 * Tab, and the arrow keys choose as they move.
 */
export function ThemeSwitch() {
  const choice = useColorSchemeChoice();
  return (
    <RadioGroup.Root
      aria-label="Theme"
      orientation="horizontal"
      value={choice}
      onValueChange={(next) => isChoice(next) && setColorSchemeChoice(next)}
      className="flex border border-edge [&>*+*]:border-l [&>*+*]:border-rule"
    >
      {CHOICES.map(({ value, label }) => (
        <RadioGroup.Item key={value} value={value} className={optionClass}>
          {label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
