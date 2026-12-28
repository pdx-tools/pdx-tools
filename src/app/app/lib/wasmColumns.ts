import { transfer } from "comlink";

/** A table of a save, copied out of wasm */
export type Columns<T> = Omit<T, "free" | typeof Symbol.dispose>;

/** Copy every column of a table out of wasm memory, and free the table there. */
export function readColumns<T extends { free: () => void }>(table: T): Columns<T> {
  try {
    const getters = Object.entries(
      Object.getOwnPropertyDescriptors(Object.getPrototypeOf(table) as T),
    ).filter(([, property]) => property.get);
    const columns = Object.fromEntries(
      getters.map(([name]) => [name, table[name as keyof T] as unknown]),
    );
    const buffers = Object.values(columns).filter(ArrayBuffer.isView);
    return transfer(
      columns as Columns<T>,
      buffers.map((column) => column.buffer as ArrayBuffer),
    );
  } finally {
    table.free();
  }
}
