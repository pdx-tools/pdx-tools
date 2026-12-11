import type { ReactNode } from "react";
import PencilSquareIcon from "@heroicons/react/16/solid/PencilSquareIcon";

export function AdjustmentLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sky-800 dark:text-sky-300">
      <PencilSquareIcon className="h-3.5 w-3.5 shrink-0" />
      {children}
    </span>
  );
}
