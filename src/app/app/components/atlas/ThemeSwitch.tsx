import type React from "react";
import { RadioGroup } from "radix-ui";
import { cx } from "class-variance-authority";
import { Tooltip } from "@/components/Tooltip";
import { setColorSchemeChoice, useColorSchemeChoice } from "./colorScheme";
import type { ColorSchemeChoice } from "./colorScheme";
import { MenuLabel, MenuRadioGroup, MenuRadioItem } from "./Menu";

const CHOICES: { value: ColorSchemeChoice; label: string; icon: React.ReactNode }[] = [
  {
    value: "light",
    label: "Light",
    icon: (
      <>
        <circle cx="8" cy="8" r="2.6" />
        <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M3.4 12.6l1.3-1.3M11.3 4.7l1.3-1.3" />
      </>
    ),
  },
  {
    value: "system",
    label: "System",
    icon: (
      <>
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor" stroke="none" />
      </>
    ),
  },
  {
    value: "dark",
    label: "Dark",
    icon: <path d="M12.8 10.2A5.5 5.5 0 0 1 5.8 3.2a5.5 5.5 0 1 0 7 7Z" />,
  },
];

/**
 * An option of the switch. The checked one carries an ink rule under it and
 * an ink icon, the others are ink-2: ink fill stays the pressed tool's cue.
 */
const optionClass = cx(
  "inline-grid size-8 shrink-0 place-items-center text-ink-2 hover:bg-hover active:bg-press",
  "aria-checked:text-ink aria-checked:shadow-[inset_0_-2px_0_var(--ink)]",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink",
);

function isChoice(value: string): value is ColorSchemeChoice {
  return CHOICES.some((choice) => choice.value === value);
}

/**
 * The site's theme as one three-way switch: Light, System, Dark. It is one
 * stop for Tab, and the arrow keys choose as they move.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const choice = useColorSchemeChoice();
  return (
    <RadioGroup.Root
      aria-label="Theme"
      orientation="horizontal"
      value={choice}
      onValueChange={(next) => isChoice(next) && setColorSchemeChoice(next)}
      className={cx("flex [&>*+*]:border-l [&>*+*]:border-rule", className)}
    >
      {CHOICES.map((option) => (
        <Tooltip key={option.value}>
          <Tooltip.Trigger asChild>
            <RadioGroup.Item value={option.value} aria-label={option.label} className={optionClass}>
              <svg
                viewBox="0 0 16 16"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                aria-hidden
              >
                {option.icon}
              </svg>
            </RadioGroup.Item>
          </Tooltip.Trigger>
          <Tooltip.Content side="bottom" className="text-xs">
            {option.label}
          </Tooltip.Content>
        </Tooltip>
      ))}
    </RadioGroup.Root>
  );
}

/** The theme as menu radios, where the map tools collapse into a menu. */
export function ThemeMenuItems() {
  const choice = useColorSchemeChoice();
  return (
    <>
      <MenuLabel>Theme</MenuLabel>
      <MenuRadioGroup
        value={choice}
        onValueChange={(next) => isChoice(next) && setColorSchemeChoice(next)}
      >
        {CHOICES.map((option) => (
          <MenuRadioItem
            key={option.value}
            value={option.value}
            onSelect={(event) => event.preventDefault()}
          >
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </>
  );
}
