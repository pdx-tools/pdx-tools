import type { RowData, TableFeatures } from "@tanstack/react-table";

declare module "@tanstack/react-table" {
  interface ColumnMeta<TFeatures extends TableFeatures, TData extends RowData, TValue> {
    className?: string | ((value: TValue) => string);
    headClassName?: string;
  }
}
