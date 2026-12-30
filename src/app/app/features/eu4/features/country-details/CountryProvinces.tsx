import { useCallback, useMemo } from "react";
import ArrowRightIcon from "@heroicons/react/24/outline/ArrowRightIcon";
import { Alert } from "@/components/Alert";
import { dayNumber } from "@/features/timeline/date";
import { pluralize } from "@/lib/format";
import { useEu4Worker } from "../../worker";
import { useEu4Actions, useEu4Timeline } from "../../store";
import { laneWars } from "../campaign/wars";
import { LandFigure } from "./land/LandFigure";
import { dateText, landModel } from "./land/land";

/** How a country got its land and lost it, with a way to what it owns now. */
export function CountryProvinces({ tag }: { tag: string }) {
  const { setCharts } = useEu4Actions();
  const { data, error } = useEu4Worker(
    useCallback(
      async (worker) => {
        const [land, wars, colorIndex] = await Promise.all([
          worker.eu4CountryLand(tag),
          worker.eu4CountryWars(tag),
          worker.eu4GetProvinceIdToColorIndex(),
        ]);
        // The last country stays until the next one is read, with its own tag.
        return { tag, land, wars: laneWars(wars), colorIndex };
      },
      [tag],
    ),
  );
  const end = dayNumber(useEu4Timeline().end);
  const model = useMemo(() => data && landModel(data.land, data.wars, end), [data, end]);
  return (
    <div className="flex flex-col gap-2 md:h-full">
      <button
        type="button"
        className="-mr-2 flex items-center gap-1.5 self-end rounded px-2 py-1 text-sm hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-600 dark:hover:bg-slate-700/50"
        onClick={() => setCharts({ open: true, viz: "provinces", provinceOwner: tag })}
      >
        Province table
        <ArrowRightIcon aria-hidden className="size-4" />
      </button>
      <Alert.Error msg={error} />
      {data && model && model.rows.length > 0 && (
        <LandFigure tag={data.tag} model={model} colorIndex={data.colorIndex} />
      )}
      {model?.rows.length === 0 && (
        <p className="text-sm">
          {model.most
            ? `${pluralize("province", model.most)} since ${dateText(model.start)}`
            : "No land"}
        </p>
      )}
    </div>
  );
}
