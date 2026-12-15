import { Flag } from "@/features/eu4/components/avatars";
import { Tooltip } from "@/components/Tooltip";
import type { LocalizedTag } from "@/wasm/wasm_eu4";

const year = (date: string) => date.split("-")[0];

/** `1499–1503`, or `1683–now` for an ongoing war */
export const warYears = (start: string, end: string | undefined) =>
  `${year(start)}–${end ? year(end) : "now"}`;

/** The side's leader, with how many others fought on the side */
export function WarSideLeader({
  side,
}: {
  side: { original: LocalizedTag; members: { country: LocalizedTag }[] };
}) {
  const others = side.members.filter((x) => x.country.tag !== side.original.tag);
  return (
    <div className="flex items-center gap-1">
      <Flag tag={side.original.tag} name={side.original.name}>
        <Flag.Tooltip asChild showName>
          <Flag.DrawerTrigger className="gap-x-2 pr-1">
            <Flag.Image size="xs" />
            <Flag.CountryName className="block max-w-32 truncate" />
          </Flag.DrawerTrigger>
        </Flag.Tooltip>
      </Flag>
      {others.length > 0 && (
        <Tooltip>
          <Tooltip.Trigger asChild>
            <span className="text-gray-500 dark:text-gray-400">+{others.length}</span>
          </Tooltip.Trigger>
          <Tooltip.Content>
            <ul>
              {others.map((x) => (
                <li key={x.country.tag}>{x.country.name}</li>
              ))}
            </ul>
          </Tooltip.Content>
        </Tooltip>
      )}
    </div>
  );
}
