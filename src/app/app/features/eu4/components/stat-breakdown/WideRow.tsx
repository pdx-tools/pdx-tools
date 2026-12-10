import type { ReactNode } from "react";
import { cx } from "class-variance-authority";

/** A row whose value is too wide for the column of values, which would squeeze every name */
export function WideRow({
  name,
  value,
  scope = "row",
  className,
}: {
  name: ReactNode;
  value: ReactNode;
  scope?: "row" | "rowgroup";
  className?: string;
}) {
  return (
    <tr>
      <th
        scope={scope}
        colSpan={2}
        className={cx(
          "pb-0.5 text-left",
          scope === "rowgroup" ? "pt-2 font-medium" : "pt-0.5 font-normal",
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span>{name}</span>{" "}
          <span className="ml-auto whitespace-nowrap tabular-nums">{value}</span>
        </div>
      </th>
    </tr>
  );
}
