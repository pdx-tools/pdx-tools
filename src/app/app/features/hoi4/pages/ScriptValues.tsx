import { Fragment, useDeferredValue } from "react";
import { cx } from "class-variance-authority";
import { Panel, Say, Waiting } from "@/components/panel/Panel";
import { useKept } from "@/components/panel/nav";
import { ShowAll } from "@/components/panel/ShowAll";
import { focusRing } from "@/components/game/focusRing";
import { useSaveRead } from "@/hooks/useSaveRead";
import { formatInt } from "@/lib/format";
import { toast } from "@/lib/toast";
import { fold } from "@/lib/fold";
import type { ScriptValue } from "@/wasm/wasm_hoi4";
import { useHoi4 } from "../store/hoi4Store";
import { CountryFlag } from "./CountryFlag";
import { asInSave } from "./pages";

/** Mods keep thousands for a country. */
const FIRST = 300;

/** The variables that scripts keep for a country, as the save has them. What they mean is not in it. */
export function ScriptValuesPanel({ row }: { row: number }) {
  const engine = useHoi4((state) => state.engine);
  const country = useHoi4((state) => state.summary.countries[row]);
  const { data, error } = useSaveRead(engine, ({ queries }) => queries.getScriptValues(row), [row]);
  return (
    <Panel name="Script values" emblem={<CountryFlag country={country} size={48} />}>
      {error ? (
        <Say>The save could not be read.</Say>
      ) : !data ? (
        <Waiting />
      ) : data.length === 0 ? (
        <Say>None.</Say>
      ) : (
        <Values values={data} />
      )}
    </Panel>
  );
}

function Values({ values }: { values: readonly ScriptValue[] }) {
  const [query, setQuery] = useKept("find", "");
  const [isOpen, setOpen] = useKept("open", false);
  const wanted = fold(useDeferredValue(query).trim());
  const found = values.filter(({ name }) => fold(name).includes(wanted));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(found.map(asInSave).join("\n"));
      toast.success("Copied", { duration: 1800 });
    } catch {
      toast.error("Could not copy", { duration: 5000 });
    }
  };
  return (
    <section>
      <div className="mb-1.5 flex items-center gap-3.5">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find"
          aria-label="Find by name"
          className="h-8 w-full max-w-[260px] min-w-0 border-b border-edge bg-transparent outline-none placeholder:text-ink-2 focus:border-ink focus:shadow-[0_1px_var(--ink)] pointer-coarse:h-11 pointer-coarse:text-base"
        />
        <span role="status" className="sr-only">
          {wanted && `${formatInt(found.length)} found`}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          disabled={found.length === 0}
          className={`ml-auto h-8 shrink-0 text-ink-2 hover:text-ink disabled:invisible pointer-coarse:h-11 ${focusRing}`}
        >
          Copy
        </button>
      </div>
      <dl aria-label="Script values" className="border-y border-rule">
        {(isOpen ? found : found.slice(0, FIRST)).map(({ name, form, values }) => (
          <div
            // A mod can have a number and an array of one name.
            key={`${form} ${name}`}
            className="flex flex-wrap justify-between gap-x-3.5 border-b border-hair py-1 last:border-0"
          >
            <dt className="min-w-0">
              {name.split("_").map((word, i) => (
                <Fragment key={i}>
                  {i > 0 && (
                    <>
                      _<wbr />
                    </>
                  )}
                  {word}
                </Fragment>
              ))}
            </dt>
            <dd
              className={cx(
                "font-game-num tabular-nums",
                form === "number" ? "ml-auto" : "basis-full",
              )}
            >
              {values.length === 0 ? <span className="text-ink-2">empty</span> : values.join(", ")}
            </dd>
          </div>
        ))}
      </dl>
      {found.length > FIRST && (
        <ShowAll open={isOpen} onClick={() => setOpen(!isOpen)}>
          {isOpen ? `Show ${FIRST}` : `Show all ${formatInt(found.length)}`}
        </ShowAll>
      )}
    </section>
  );
}
