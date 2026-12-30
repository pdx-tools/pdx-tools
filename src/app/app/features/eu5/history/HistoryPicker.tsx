import { useState } from "react";
import type { ReactNode } from "react";
import CheckIcon from "@heroicons/react/16/solid/CheckIcon";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { Command } from "@/components/Command";
import { Popover } from "@/components/Popover";

export interface PickerItem {
  id: number;
  name: string;
  /** Extra text matched by cmdk search, such as a country tag */
  keywords?: string[];
  emblem?: ReactNode;
}

/**
 * Searchable multi-select picker built on the shared `Command` (cmdk) and
 * `Popover` primitives, styled in the EU5 panel's paper/ink theme.
 */
export function HistoryPicker({
  label,
  trigger,
  searchPlaceholder,
  emptyText = "No matches",
  items,
  selected,
  limit,
  onChange,
}: {
  label: string;
  trigger: string;
  searchPlaceholder: string;
  emptyText?: string;
  items: readonly PickerItem[];
  selected: readonly number[];
  limit: number;
  onChange: (next: number[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const selectedSet = new Set(selected);
  const atLimit = selected.length >= limit;

  const toggle = (id: number) => {
    if (selectedSet.has(id)) {
      onChange(selected.filter((item) => item !== id));
    } else if (!atLimit) {
      onChange([...selected, id]);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={atlasTextButton}
          aria-label={label}
          disabled={items.length === 0}
        >
          {trigger}
        </button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        aria-label={label}
        onEscapeKeyDown={(event) => event.stopPropagation()}
        className="w-64 overflow-hidden border-[1.5px] border-ink bg-paper-2 text-ink shadow-md"
      >
        <Command className="bg-paper-2 text-ink">
          <Command.Input
            placeholder={searchPlaceholder}
            className="h-9 bg-paper-2 text-[13px] text-ink placeholder:text-ink-2"
          />
          <Command.List className="max-h-60 p-1">
            <Command.Empty className="py-4 text-center text-[13px] text-ink-2">
              {emptyText}
            </Command.Empty>
            <Command.Group>
              {items.map((item) => {
                const checked = selectedSet.has(item.id);
                const disabled = !checked && atLimit;
                return (
                  <Command.Item
                    key={item.id}
                    value={`${item.name} ${item.keywords?.join(" ") ?? ""} ${item.id}`}
                    disabled={disabled}
                    onSelect={() => toggle(item.id)}
                    className={cx(
                      "flex items-center gap-2 rounded-none px-2 py-1.5 text-[13px] text-ink",
                      "aria-selected:bg-hover aria-selected:text-ink",
                      disabled && "opacity-40",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
                      {item.emblem}
                      <span className="truncate">{item.name}</span>
                    </span>
                    {checked && <CheckIcon aria-hidden className="size-3.5 shrink-0 text-ink" />}
                  </Command.Item>
                );
              })}
            </Command.Group>
          </Command.List>
          <div className="flex items-center justify-between border-t border-rule px-2.5 py-1.5 text-[12px] text-ink-2">
            <span>
              {selected.length} of {limit}
            </span>
            <div className="flex items-center gap-2">
              {selected.length > 0 && (
                <button type="button" className={atlasTextButton} onClick={() => onChange([])}>
                  Reset
                </button>
              )}
              <button type="button" className={atlasTextButton} onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </Command>
      </Popover.Content>
    </Popover>
  );
}
