import { useMemo, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { useInsetWidth } from "@/components/atlas/insetWidth";
import { focusRing } from "@/components/game/focusRing";
import { ErrorCatcher } from "@/features/errors";
import { formatInt } from "@/lib/format";
import type { FilterSubjectData, UiCountryId } from "@/wasm/wasm_eu5";
import { useEu5Engine } from "../store";
import { landOf, marketsByCenter, NONE, useScope, useTables } from "../tables";
import type { Scope, Tables } from "../tables";
import { Cross } from "./icons";
import { CountryName, LocationName, MarketName } from "./names";
import { usePanelNav } from "./nav";

/** A part of the filter: its name, and the way to take it out */
interface Part {
  key: number;
  subject: FilterSubjectData;
  name: string;
  label: ReactNode;
}

interface Filter {
  kind: "countries" | "markets" | "locations";
  /** The largest first */
  parts: Part[];
}

/** The countries of the filter, or whole markets under their names in every map mode, or else single locations */
function useFilter(): Filter | undefined {
  const scope = useScope();
  const tables = useTables("countries", "locations", "trade");
  return useMemo(() => tables && scope && filterOf(tables, scope), [tables, scope]);
}

function filterOf(tables: Pick<Tables, "countries" | "locations" | "trade">, scope: Scope): Filter {
  const { countries, locations } = tables;
  if (scope.kind === "countries") {
    const { people } = landOf(tables, scope);
    const rows = Array.from(scope.countries).sort((a, b) => people[b] - people[a]);
    return {
      kind: "countries",
      parts: rows.map((row) => ({
        key: countries.refs[row].country.key,
        subject: { kind: "country", id: countries.id[row] as UiCountryId },
        name: countries.refs[row].country.name,
        label: <CountryName country={countries.refs[row]} row={row} size="xs" />,
      })),
    };
  }
  const { mask } = scope;
  const inside = Array.from(mask.keys()).filter((row) => mask[row] === 1);
  const markets = wholeMarkets(locations.market, mask);
  const refs = marketsByCenter(tables);
  if (markets.size > 0 && inside.every((row) => markets.has(locations.market[row])))
    return {
      kind: "markets",
      parts: [...markets].map((row) => ({
        key: refs[row].market.key,
        subject: { kind: "market", id: refs[row].market.key },
        name: refs[row].market.name,
        label: <MarketName market={refs[row]} row={row} />,
      })),
    };
  return {
    kind: "locations",
    parts: inside
      .sort((a, b) => locations.people[b] - locations.people[a])
      .map((row) => ({
        key: locations.location[row],
        subject: { kind: "location", idx: locations.location[row] },
        name: locations.names[row],
        label: <LocationName name={locations.names[row]} row={row} />,
      })),
  };
}

/** The markets of which no location is outside of the mask */
function wholeMarkets(marketOf: ArrayLike<number>, mask: ArrayLike<number>): Set<number> {
  const markets = new Set<number>();
  for (let row = 0; row < mask.length; row++) if (mask[row]) markets.add(marketOf[row]);
  for (let row = 0; row < mask.length; row++) if (!mask[row]) markets.delete(marketOf[row]);
  markets.delete(NONE);
  return markets;
}

/** What a panel covers, in the inset's head: the world, or each part of the filter with a way to take it out */
export function FilterLine() {
  const scope = useScope();
  const { commands } = useEu5Engine();
  switch (scope?.kind) {
    case undefined:
      return null;
    case "world":
      return "World";
    case "players":
      return (
        <span role="list" aria-label="Filter">
          <Item name="Players" onRemove={() => void commands.clearSelection()}>
            Players
          </Item>
        </span>
      );
    default:
      return <Parts />;
  }
}

const KINDS = { countries: null, markets: "Markets", locations: "Locations" };

function Parts() {
  const filter = useFilter();
  const { commands } = useEu5Engine();
  const { compare } = usePanelNav();
  const remove = (subject: FilterSubjectData) => {
    compare();
    void commands.changeFilter("remove", subject);
  };
  const [open, setOpen] = useState(false);
  const count = filter?.parts.length ?? 0;
  const [last, setLast] = useState(count);
  // Taking a part out leaves the list open, and another selection folds it.
  if (count !== last) {
    setLast(count);
    if (count !== last - 1) setOpen(false);
  }
  // As many names of a usual length as stand beside the row's buttons
  const fits = Math.max(2, Math.floor((useInsetWidth() - 150) / 110));
  if (!filter) return null;
  const { kind, parts } = filter;
  const left = parts.length - fits;
  return (
    <span
      className={cx(
        "flex min-w-0 items-center gap-x-2",
        open && left > 0 && "max-h-44 flex-wrap overflow-y-auto py-1.5",
      )}
    >
      {KINDS[kind]}
      <span role="list" aria-label="Filter" className="contents">
        {(open ? parts : parts.slice(0, fits)).map(({ key, subject, name, label }) => (
          <Item key={key} name={name} onRemove={() => remove(subject)}>
            {label}
          </Item>
        ))}
      </span>
      {left > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cx(atlasTextButton, "shrink-0")}
        >
          {open ? "Fewer" : `${formatInt(left)} more`}
        </button>
      )}
      {/* Land that nobody owns or lives on has no parts to take out. */}
      {parts.length !== 1 && (
        <button
          type="button"
          onClick={(event) => {
            passFocus(event.currentTarget);
            void commands.clearSelection();
          }}
          className={cx(atlasTextButton, "shrink-0")}
        >
          Clear
        </button>
      )}
    </span>
  );
}

function Item({
  name,
  children,
  onRemove,
}: {
  name: string;
  children: ReactNode;
  onRemove: () => void;
}) {
  const press = (event: MouseEvent<HTMLButtonElement>) => {
    // The next cross comes under the pointer, where a double press would take it too.
    if (event.detail > 1) return;
    passFocus(event.currentTarget);
    onRemove();
  };
  return (
    <span
      role="listitem"
      className="inline-flex h-7 max-w-44 min-w-0 items-center gap-1.5 text-ink pointer-coarse:h-11"
    >
      {children}
      <button
        type="button"
        data-remove
        aria-label={`Remove ${name} from the filter`}
        onClick={press}
        className={cx(
          "-ml-1 grid size-6 shrink-0 place-items-center text-ink-2 hover:bg-hover hover:text-ink pointer-coarse:h-11 pointer-coarse:w-9",
          focusRing,
        )}
      >
        <Cross />
      </button>
    </span>
  );
}

/** As a name goes with its cross, the focus goes on to the next cross, or to the one before, or to the end of the head. */
function passFocus(button: HTMLElement) {
  const head = button.closest("[data-inset-head]");
  const crosses = [...(head?.querySelectorAll<HTMLElement>("[data-remove]") ?? [])];
  const at = crosses.indexOf(button);
  const next = at < 0 ? undefined : (crosses[at + 1] ?? crosses[at - 1]);
  (next ?? head?.querySelector<HTMLElement>("[data-collapse]"))?.focus();
}

/** The filter in few words, where a page or the closed inset only says which it is */
export function FilterName() {
  return (
    <ErrorCatcher fallback={() => <>Selection</>}>
      <Names />
    </ErrorCatcher>
  );
}

function Names() {
  const parts = useFilter()?.parts;
  if (!parts?.length) return "Selection";
  const more = parts.length - 2;
  return (
    parts
      .slice(0, 2)
      .map(({ name }) => name)
      .join(", ") + (more > 0 ? ` +${formatInt(more)}` : "")
  );
}
