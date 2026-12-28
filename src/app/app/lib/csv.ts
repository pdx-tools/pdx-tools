export function createCsv<T>(data: T[], keys: (keyof T)[]): string {
  const header = keys.join(",");
  let output = header + "\n";

  for (const datum of data) {
    output += keys.map((x) => datum[x]).join(",");
    output += "\n";
  }

  return output;
}

/** One line of CSV, quoting the values that need it and neutralizing spreadsheet formulas. */
export function csvLine(values: readonly (string | number)[]): string {
  const cell = (value: string | number) => {
    // A save or entity name such as =HYPERLINK(...) would run as a spreadsheet formula.
    const text =
      typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `${values.map(cell).join(",")}\n`;
}
