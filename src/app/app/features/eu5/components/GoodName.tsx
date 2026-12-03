import { cx } from "class-variance-authority";
import { Eu5Icon } from "./icons/Eu5Icon";

/** A good's name after its icon, as a flag sits before a country's name. */
export function GoodName({
  good,
  className,
}: {
  good: { key: string; name: string };
  className?: string;
}) {
  return (
    <span
      className={cx("inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle", className)}
    >
      <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
      <span className="min-w-0 truncate">{good.name}</span>
    </span>
  );
}
