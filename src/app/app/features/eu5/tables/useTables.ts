import { useEffect, useState } from "react";
import { isAbortError } from "@/lib/abortController";
import { useEu5Trigger } from "../useEu5Trigger";
import { useEu5Engine, useEu5SelectionRevision } from "../store";
import type { AppEngine } from "../ui-engine";
import type { Scope, TableName, Tables } from "./types";

type Cache = { read: Partial<Tables>; reading: Map<TableName, Promise<void>> };
/** The tables of a save go when its engine does. */
const caches = new WeakMap<AppEngine, Cache>();

function cacheOf(engine: AppEngine): Cache {
  let cache = caches.get(engine);
  if (!cache) caches.set(engine, (cache = { read: {}, reading: new Map() }));
  return cache;
}

function read(engine: AppEngine, name: TableName): Promise<void> {
  const cache = cacheOf(engine);
  let reading = cache.reading.get(name);
  if (!reading) {
    reading = engine.queries.getTable(name).then(
      (table) => void Object.assign(cache.read, { [name]: table }),
      (error: unknown) => {
        cache.reading.delete(name);
        throw error;
      },
    );
    cache.reading.set(name, reading);
  }
  return reading;
}

/**
 * Tables of the open save, each built when a panel first asks for it.
 * `undefined` until all of these are read. A table keeps its identity, so it
 * can be in the dependencies of a memo.
 */
export function useTables<K extends TableName>(...names: K[]): Pick<Tables, K> | undefined {
  const { tables, error } = useTablesOrError(...names);
  if (error) throw error;
  return tables;
}

/** {@link useTables} for what stands outside of an error boundary */
export function useTablesOrError<K extends TableName>(
  ...names: K[]
): { tables?: Pick<Tables, K>; error?: unknown } {
  const engine = useEu5Engine();
  // The tables are in the cache. This only draws again when they come.
  const [failed, setSettled] = useState<{ error?: unknown }>({});
  const { read: tables } = cacheOf(engine);
  const isMissing = names.some((name) => tables[name] === undefined);

  // It runs on every render, since `names` is a new array on each. The cache reads a table once.
  useEffect(() => {
    if (!isMissing) return;
    let left = false;
    Promise.all(names.map((name) => read(engine, name))).then(
      () => !left && setSettled({}),
      // A released save rejects with an abort. The next save asks again.
      // The same state after a second failure ends the reading.
      (error: unknown) =>
        !left && !isAbortError(error) && setSettled((old) => (old.error ? old : { error })),
    );
    return () => {
      left = true;
    };
  });

  return { tables: isMissing ? undefined : (tables as Pick<Tables, K>), error: failed.error };
}

/**
 * The selection as rows of the tables. The last one stays while the next is
 * read, so a panel does not blink when the selection changes.
 */
export function useScope(): Scope | undefined {
  const engine = useEu5Engine();
  const revision = useEu5SelectionRevision();
  const { data, error } = useEu5Trigger(
    async (engine) => ({ engine, scope: await engine.queries.getScope() }),
    [revision],
  );
  if (error) throw error;
  // The rows of another save mean nothing in this one.
  return data?.engine === engine ? data.scope : undefined;
}
