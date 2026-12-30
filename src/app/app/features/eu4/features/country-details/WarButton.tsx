import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import ChevronRightIcon from "@heroicons/react/24/outline/ChevronRightIcon";
import { useCountryWar, useEu4Actions, useSelectedTag } from "../../store";

/** A war in the country drawer, which opens its report over the drawer */
export function WarButton({
  war,
  className,
  children,
}: {
  war: string;
  className?: string;
  children: ReactNode;
}) {
  const open = useCountryWar()?.name === war;
  const tag = useSelectedTag();
  const { setCountryWar } = useEu4Actions();
  return (
    <button
      type="button"
      aria-current={open || undefined}
      onClick={() => setCountryWar({ name: war, tag })}
      className={cx(
        "flex items-center rounded-md px-2 text-left hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-600 dark:hover:bg-slate-700/50",
        open && "bg-gray-100 dark:bg-slate-700/50",
        className,
      )}
    >
      {children}
      <ChevronRightIcon
        aria-hidden
        className="size-[1em] shrink-0 text-gray-500 dark:text-slate-400"
      />
    </button>
  );
}
