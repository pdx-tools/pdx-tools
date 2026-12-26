import { useMemo } from "react";
import { GameTabs } from "../../../components";
import { CountryOverviewTabContent } from "./EconomyTab";
import { ReligionTabContent } from "./ReligionTab";
import { CountryPopulationTabContent } from "./PopulationTab";
import { LocationsTabContent } from "./LocationsTab";
import { DiplomacyTabContent } from "./DiplomacyTab";
import { useEu5MapMode } from "../../../store";
import { useEu5Trigger } from "../useEu5Trigger";
import { ProfileSkeleton } from "../ProfileSkeleton";
import { useProfileTab } from "../PanelNavContext";
import { EntityProductionTab } from "../../production/EntityProductionTab";

export function CountryProfile({ countryIdx }: { countryIdx: number }) {
  const mode = useEu5MapMode();
  const profileTab = useProfileTab("country");
  const { data: profile, loading } = useEu5Trigger(
    (engine) => engine.queries.getCountryProfile(countryIdx),
    [countryIdx],
  );

  if (loading && !profile) return <ProfileSkeleton />;
  if (!profile) return null;

  return (
    <div className="flex h-full flex-col">
      <GameTabs
        value={profileTab.value}
        onValueChange={profileTab.onValueChange}
        className="flex min-h-0 flex-1 flex-col"
      >
        <GameTabs.List className="shrink-0 px-2 @max-[400px]/inset:px-1">
          <GameTabs.Trigger value="overview">Overview</GameTabs.Trigger>
          <GameTabs.Trigger value="production">Production</GameTabs.Trigger>
          <GameTabs.Trigger value="religion">Religion</GameTabs.Trigger>
          <GameTabs.Trigger value="population">Population</GameTabs.Trigger>
          <GameTabs.Trigger value="locations">Locations</GameTabs.Trigger>
          <GameTabs.Trigger value="diplomacy">Diplomacy</GameTabs.Trigger>
        </GameTabs.List>
        <GameTabs.Content
          value="overview"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <CountryOverviewTabContent
            data={profile.overview}
            locations={profile.locations.locations}
          />
        </GameTabs.Content>
        <GameTabs.Content
          value="production"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          {profileTab.value === "production" && (
            <CountryProductionTab countryIdx={countryIdx} name={profile.header.name} />
          )}
        </GameTabs.Content>
        <GameTabs.Content
          value="religion"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <ReligionTabContent data={profile.religion} />
        </GameTabs.Content>
        <GameTabs.Content
          value="population"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <CountryPopulationTabContent
            countryIdx={countryIdx}
            locations={profile.locations.locations}
            totalPopulation={profile.overview.totalPopulation}
            historicalPopulation={profile.overview.historicalPopulation}
          />
        </GameTabs.Content>
        <GameTabs.Content
          value="locations"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <LocationsTabContent locations={profile.locations.locations} mode={mode} />
        </GameTabs.Content>
        <GameTabs.Content
          value="diplomacy"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <DiplomacyTabContent data={profile.diplomacy} />
        </GameTabs.Content>
      </GameTabs>
    </div>
  );
}

function CountryProductionTab({ countryIdx, name }: { countryIdx: number; name: string }) {
  const { data, error, loading } = useEu5Trigger(
    (engine) => engine.queries.getCountryProduction(countryIdx),
    [countryIdx],
  );
  const origin = useMemo(
    () => ({ kind: "country" as const, id: countryIdx, name }),
    [countryIdx, name],
  );
  return <EntityProductionTab data={data} error={error} loading={loading} origin={origin} />;
}
