import { Badge } from "@/components/Badge";
import type { RulerRegency } from "../../types/models";

interface RulerNameProps {
  name: string;
  dynasty?: string;
  regency?: RulerRegency;
}

/** A ruler's name, marked when they rule as a regent */
export function RulerName({ name, dynasty, regency }: RulerNameProps) {
  // A regency council is named "(Regency Council)", or has no name when it
  // comes from the history files of 1.31 and later.
  if (regency?.kind === "regent" && (name === "" || name === "(Regency Council)")) {
    return "Regency Council";
  }

  const label =
    regency?.kind === "consort"
      ? "CONSORT REGENT"
      : regency?.estate
        ? `REGENT (${regency.estate.toUpperCase()})`
        : "REGENT";

  return (
    <>
      {name} {dynasty} {regency && <Badge className="whitespace-nowrap">{label}</Badge>}
    </>
  );
}
