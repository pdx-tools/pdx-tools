import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { focusRing } from "@/components/game/focusRing";
import { formatInt } from "@/lib/format";
import { useEu5Engine } from "../store";
import { landOf, marketsByCenter, useScope, useTables } from "../tables";
import type { Scope, Tables } from "../tables";
import { Cross } from "./icons";
import { CountryName, LocationName, MarketName } from "./names";
import { scopeName } from "./scope";

/** So many parts of a filter stand in the line. The others wait behind a count. */
const FIRST = 4;

/** A part of the filter: its name, and the way to take it out */
interface Part {
  key: number;
  name: string;
  label: ReactNode;
  kind: "countries" | "markets" | "locations";
}

/**
 * What a panel covers, under its name: the world, or each part of the filter
 * with a way to take it out. `counts` follow.
 */
export function ScopeLine({ counts = [] }: { counts?: readonly (string | false)[] }) {
  const scope = useScope();
  const said = counts.filter(Boolean).join(" \u00b7 ");
  if (!scope || scope.kind === "world")
    return [scope && scopeName(scope), said].filter(Boolean).join(" \u00b7 ");
  return (
    <span className="flex flex-wrap items-center gap-x-1 gap-y-1">
      {scope.kind === "players" ? (
        <PlayersPart />
      ) : scope.kind === "countries" ? (
        <CountryParts scope={scope} />
      ) : (
        <LandParts scope={scope} />
      )}
      {said && <span className="ml-1">{said}</span>}
    </span>
  );
}

function PlayersPart() {
  const { commands } = useEu5Engine();
  return (
    <Chip name="Players" onRemove={() => void commands.clearSelection()}>
      Players
    </Chip>
  );
}

function CountryParts({ scope }: { scope: Scope }) {
  const tables = useTables("countries", "locations");
  const parts = useMemo(() => {
    if (!tables) return [];
    const { people } = landOf(tables, scope);
    return Array.from(scope.countries)
      .sort((a, b) => people[b] - people[a])
      .map((row): Part => {
        const country = tables.countries.refs[row];
        return {
          key: country.country.key,
          name: country.country.name,
          label: <CountryName country={country} row={row} size="xs" />,
          kind: "countries",
        };
      });
  }, [tables, scope]);
  return <Parts parts={parts} />;
}

/** Whole markets under their names in every map mode, or else single locations */
function LandParts({ scope }: { scope: Scope }) {
  const tables = useTables("locations", "trade");
  const parts = useMemo(() => tables && landParts(tables, scope), [tables, scope]);
  return parts ? <Parts parts={parts} /> : null;
}

function landParts(tables: Pick<Tables, "locations" | "trade">, { mask }: Scope): Part[] {
  const { locations } = tables;
  const inside = Array.from(mask.keys()).filter((row) => mask[row] === 1);
  const markets = wholeMarkets(locations.market, mask);
  const refs = marketsByCenter(tables);
  const isWhole = inside.every((row) => markets.has(locations.market[row]));
  const size = (row: number) => locations.people[row];
  return isWhole
    ? [...markets].map((row) => ({
        key: refs[row].market.key,
        name: refs[row].market.name,
        label: <MarketName market={refs[row]} row={row} />,
        kind: "markets",
      }))
    : inside
        .sort((a, b) => size(b) - size(a))
        .map((row) => ({
          key: locations.location[row],
          name: locations.names[row],
          label: <LocationName name={locations.names[row]} row={row} />,
          kind: "locations",
        }));
}

/** The markets of which no location is outside of the mask */
export function wholeMarkets(marketOf: ArrayLike<number>, mask: ArrayLike<number>): Set<number> {
  const markets = new Set<number>();
  for (let row = 0; row < mask.length; row++) if (mask[row]) markets.add(marketOf[row]);
  for (let row = 0; row < mask.length; row++) if (!mask[row]) markets.delete(marketOf[row]);
  return markets;
}

function Parts({ parts }: { parts: readonly Part[] }) {
  const { commands } = useEu5Engine();
  const [open, setOpen] = useState(false);
  // One more takes no more room than its count.
  const isLong = parts.length > FIRST + 1;
  const shown = open || !isLong ? parts : parts.slice(0, FIRST);
  return (
    <>
      <span
        role="list"
        aria-label="Filter"
        className={open ? "flex max-h-40 flex-wrap gap-1 overflow-y-auto" : "contents"}
      >
        {shown.map(({ key, name, label, kind }) => (
          <Chip
            key={key}
            name={name}
            onRemove={() => void commands.changeSelection("remove", kind, [key])}
          >
            {label}
          </Chip>
        ))}
      </span>
      {isLong && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={atlasTextButton}
        >
          {open ? "Show fewer" : `+${formatInt(parts.length - FIRST)} more`}
        </button>
      )}
      {parts.length > 1 && (
        <button
          type="button"
          onClick={() => void commands.clearSelection()}
          className={atlasTextButton}
        >
          Clear
        </button>
      )}
    </>
  );
}

function Chip({
  name,
  children,
  onRemove,
}: {
  name: string;
  children: ReactNode;
  onRemove: () => void;
}) {
  return (
    <span
      role="listitem"
      className="inline-flex h-6 max-w-44 items-center gap-1.5 border border-rule pl-1.5 text-ink pointer-coarse:h-9"
    >
      {children}
      <button
        type="button"
        data-remove
        aria-label={`Remove ${name} from the filter`}
        onClick={(event) => {
          passFocus(event.currentTarget);
          onRemove();
        }}
        className={cx(
          "grid h-full w-5 shrink-0 place-items-center text-ink-2 hover:bg-hover hover:text-ink pointer-coarse:w-9",
          focusRing,
        )}
      >
        <Cross />
      </button>
    </span>
  );
}

/** As a chip goes with its button, the focus goes on to the next one, or to the one before. */
function passFocus(button: HTMLElement) {
  const all = [
    ...(button.closest("[role=list]")?.querySelectorAll<HTMLElement>("[data-remove]") ?? []),
  ];
  const at = all.indexOf(button);
  (all[at + 1] ?? all[at - 1])?.focus();
}
