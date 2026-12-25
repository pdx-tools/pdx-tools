import { useCallback, useMemo, useState } from "react";
import TableCellsIcon from "@heroicons/react/24/outline/TableCellsIcon";
import { Alert } from "@/components/Alert";
import { IconButton } from "@/components/IconButton";
import { ToggleGroup } from "@/components/ToggleGroup";
import { downloadData } from "@/lib/downloadData";
import { useEu4Worker } from "../../worker";
import { emptyEu4CountryFilter, useSaveFilenameWith } from "../../store";
import { useCountryNames } from "../campaign/view";
import { laneWars } from "../campaign/wars";
import { ProvinceTable } from "../charts/ProvinceDataTable";
import { LandFigure } from "./land/LandFigure";
import type { LandView } from "./land/land";

type ProvincesView = "owned" | LandView;

const views: Record<ProvincesView, string> = {
  owned: "Owned now",
  country: "By country",
  origin: "By origin",
};

/** The provinces that a country owns, or where all its land came from and went. */
export function CountryProvinces({ tag }: { tag: string }) {
  const [view, setView] = useState<ProvincesView>("owned");
  const filename = useSaveFilenameWith(`-${tag}-provinces-${view}.csv`);
  const head = (csv: (() => string) | null) => (
    <div className="flex items-center gap-2">
      <ToggleGroup
        type="single"
        aria-label="Provinces"
        className="inline-flex rounded-md bg-gray-100 p-1 dark:bg-slate-800"
        value={view}
        onValueChange={(x: ProvincesView | "") => {
          if (x) setView(x);
        }}
      >
        {Object.entries(views).map(([id, label]) => (
          <ToggleGroup.Item key={id} value={id} variant="segment">
            {label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup>
      {view !== "owned" && (
        <IconButton
          shape="square"
          icon={<TableCellsIcon className="h-4 w-4" />}
          tooltip="Download these provinces as CSV"
          aria-label="Download these provinces as CSV"
          disabled={!csv}
          onClick={() => csv && downloadData(new Blob([csv()], { type: "text/csv" }), filename)}
        />
      )}
    </div>
  );
  if (view !== "owned") return <CountryLand tag={tag} head={head} view={view} />;
  return (
    <div className="flex flex-col gap-4">
      {head(null)}
      <OwnedProvinces tag={tag} />
    </div>
  );
}

/** The provinces that a country owns. Its subjects are not included. */
function OwnedProvinces({ tag }: { tag: string }) {
  const { data, error } = useEu4Worker(
    useCallback(
      (worker) => worker.eu4GetProvinces({ ...emptyEu4CountryFilter, include: [tag] }),
      [tag],
    ),
  );

  return <ProvinceTable provinces={data} error={error} showOwner={false} />;
}

function CountryLand({
  tag,
  head,
  view,
}: Pick<React.ComponentProps<typeof LandFigure>, "head" | "view"> & { tag: string }) {
  const { data, error } = useEu4Worker(
    useCallback(
      async (worker) => {
        const [land, wars] = await Promise.all([
          worker.eu4CountryLand(tag),
          worker.eu4CountryWars(tag),
        ]);
        // The last country stays until the next one is read, with its own tag.
        return { tag, land, wars: laneWars(wars) };
      },
      [tag],
    ),
  );
  const names = useCountryNames();
  const country = useMemo(
    () => data && { ...data, color: names.get(data.tag)?.color ?? "#808080" },
    [data, names],
  );
  if (error) {
    return (
      <div className="flex flex-col gap-4">
        {head(null)}
        <Alert.Error msg={error} />
      </div>
    );
  }
  return (
    <LandFigure
      // The CSV has the selected country's name.
      head={(csv) => head(country?.tag === tag ? csv : null)}
      view={view}
      country={country ?? null}
    />
  );
}
