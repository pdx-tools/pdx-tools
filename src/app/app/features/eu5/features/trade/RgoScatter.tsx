import { useMemo } from "react";
import { Scatter } from "@/components/panel/Scatter";
import { useOpen } from "../../panel";
import type { Axis } from "@/components/panel/scale";
import type { Tables } from "../../tables";

type Place = { row: number };

/** The people of locations and the level of their RGO. In rural land the level follows the people, in towns much less. */
export function RgoScatter({
  locations,
  rows,
  label,
  own,
}: {
  locations: Tables["locations"];
  rows: readonly Place[];
  /** The locations to name, in this order */
  label: readonly number[];
  own?: number;
}) {
  const open = useOpen();
  const { name, x, y, keys } = useMemo(() => {
    const isRural = ({ row }: Place) => locations.rank[row] === 0;
    const x: Axis<Place> = {
      label: "Population",
      noun: "people",
      form: "people",
      log: true,
      value: ({ row }) => locations.people[row],
    };
    const y: Axis<Place> = {
      label: "RGO level",
      form: "count",
      value: ({ row }) => locations.rgoLevel[row],
    };
    return {
      name: ({ row }: Place) => locations.names[row],
      x,
      y,
      keys: [
        { label: "Rural", has: isRural },
        { label: "Town, city", has: (place: Place) => !isRural(place), mark: "ring" as const },
      ],
    };
  }, [locations]);
  return (
    <Scatter
      rows={rows}
      subject="location"
      name={name}
      x={x}
      y={y}
      keys={keys}
      label={label}
      own={own}
      open={open.location}
    />
  );
}
