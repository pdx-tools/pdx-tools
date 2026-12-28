import { Fragment, useMemo, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { useInsetWidth } from "@/components/atlas/insetWidth";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { focusRing } from "@/components/game/focusRing";
import { ErrorCatcher } from "@/features/errors";
import { formatInt } from "@/lib/format";
import type { FilterSubjectData, UiCountryId } from "@/wasm/wasm_eu5";
import { useEu5Engine } from "../store";
import { marketsByCenter, NONE, PART_KINDS, sumBy, useScope, useTables } from "../tables";
import type { Scope, Tables } from "../tables";
import { Cross } from "@/components/panel/icons";
import { CountryCell, LocationName, MarketName, ownerName } from "./names";
import { useDropPart } from "./nav";

type Kind = (typeof PART_KINDS)[number];

interface Part {
  key: string;
  subject: FilterSubjectData;
  /** The filter leaves it out. */
  isExcluded: boolean;
  name: string;
  label: ReactNode;
}

interface Filter {
  /** What all parts are, where their names do not tell */
  head?: "Markets" | "Locations";
  /** What is left out comes last, and otherwise the widest and then the largest first. */
  parts: Part[];
  /** Also with the parts that have no name: land that nobody owns or lives on */
  count: number;
}

/** The filter as it was asked for */
function useFilter(scope: Scope | undefined): Filter | undefined {
  const tables = useTables("countries", "locations", "trade");
  return useMemo(() => tables && scope && filterOf(tables, scope), [tables, scope]);
}

function filterOf(tables: Pick<Tables, "countries" | "locations" | "trade">, scope: Scope): Filter {
  const { countries, locations } = tables;
  const { partKind, partId, partRow, partExcluded } = scope;
  const markets = marketsByCenter(tables);
  const kinds = Array.from(partKind, (kind) => PART_KINDS[kind]);
  const areAll = (kind: Kind) => kinds.every((other) => other === kind);
  const isOnlyMarkets = areAll("market");
  const peopleBy = (by: Uint32Array, size: number) => sumBy(null, by, size, locations.people);
  const people: Record<Kind, ArrayLike<number>> = {
    world: [],
    players: [],
    country: peopleBy(locations.owner, countries.refs.length + countries.former.length),
    market: peopleBy(locations.market, markets.length),
    location: locations.people,
  };

  const describe = (at: number): Omit<Part, "key" | "isExcluded"> => {
    const kind = kinds[at];
    const row = partRow[at];
    switch (kind) {
      case "world":
        return { subject: { kind }, name: "World", label: "World" };
      case "players":
        return { subject: { kind }, name: "Players", label: "Players" };
      case "country":
        return {
          subject: { kind, id: partId[at] as UiCountryId },
          name: ownerName(countries, row),
          label: <CountryCell countries={countries} row={row} size="xs" />,
        };
      case "market": {
        const { market, ...ref } = markets[row];
        // Beside a country or a location, a market would pass for one.
        const name = isOnlyMarkets ? market.name : `${market.name} market`;
        const label = <MarketName market={{ ...ref, market: { ...market, name } }} row={row} />;
        return { subject: { kind, id: partId[at] }, name, label };
      }
      case "location": {
        const name = locations.names[row];
        return {
          subject: { kind, idx: partId[at] },
          name,
          label: <LocationName name={name} row={row} />,
        };
      }
    }
  };

  const size = (at: number) => people[kinds[at]][partRow[at]] ?? 0;
  const order = Array.from(partKind.keys())
    .filter((at) => partRow[at] !== NONE || kinds[at] === "world" || kinds[at] === "players")
    .sort(
      (a, b) => partExcluded[a] - partExcluded[b] || partKind[a] - partKind[b] || size(b) - size(a),
    );
  return {
    head: isOnlyMarkets ? "Markets" : areAll("location") ? "Locations" : undefined,
    parts: order.map((at) => ({
      key: `${kinds[at]} ${partId[at]}`,
      isExcluded: partExcluded[at] === 1,
      ...describe(at),
    })),
    count: partKind.length,
  };
}

/** What a panel covers, in the inset's head: the world, or each part of the filter with a way to take it out */
export function FilterLine() {
  const scope = useScope();
  if (!scope) return null;
  return scope.kind === "world" ? "World" : <Parts scope={scope} />;
}

function Parts({ scope }: { scope: Scope }) {
  const filter = useFilter(scope);
  const { commands } = useEu5Engine();
  const drop = useDropPart();
  const phone = usePlateLayout() === "phone";
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState(filter);
  // Taking a part out leaves the list open, and another selection folds it.
  if (filter !== last) {
    setLast(filter);
    const had = new Set(last?.parts.map(({ key }) => key));
    if (filter?.parts.some(({ key }) => !had.has(key))) setOpen(false);
  }
  // As many names of a usual length as stand beside the row's buttons
  const fits = Math.max(2, Math.floor((useInsetWidth() - 150) / 110));
  if (!filter) return null;
  const { head, parts, count } = filter;
  const left = parts.length - fits;
  return (
    <span
      className={cx(
        "flex min-w-0 items-center gap-x-2",
        // A narrow phone would cut even short names to a letter or two.
        // The padding keeps the smaller rows of a mouse clear of the grabber.
        phone && "flex-wrap pointer-fine:py-1.5",
        open && left > 0 && "max-h-44 flex-wrap overflow-y-auto py-1.5",
      )}
    >
      {head}
      <span role="list" aria-label="Filter" className="contents">
        {(open ? parts : parts.slice(0, fits)).map((part) => (
          <Item key={part.key} part={part} onRemove={() => drop(part.subject)} />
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
      {(count > 1 || parts.length === 0) && (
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

/** The sign before what the filter leaves out */
const Without = () => (
  <>
    <span aria-hidden>{"\u2212"}</span>
    <span className="sr-only">without </span>
  </>
);

function Item({
  part: { name, label, isExcluded },
  onRemove,
}: {
  part: Part;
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
      {isExcluded && <Without />}
      {label}
      <button
        type="button"
        data-remove
        aria-label={isExcluded ? `Include ${name} again` : `Remove ${name} from the filter`}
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
  const parts = useFilter(useScope())?.parts;
  if (!parts?.length) return "Selection";
  const more = parts.length - 2;
  return (
    <>
      {parts.slice(0, 2).map(({ key, name, isExcluded }, at) => (
        <Fragment key={key}>
          {at > 0 && (isExcluded ? " " : ", ")}
          {isExcluded && <Without />}
          {name}
        </Fragment>
      ))}
      {more > 0 && ` +${formatInt(more)}`}
    </>
  );
}
