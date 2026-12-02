import React, { useMemo } from "react";
import { GameTabs, SectionTitle, Skeleton } from "../../../components";
import { Kbd } from "@/components/game/Kbd";
import {
  formatCount,
  formatExactCount,
  formatExactShare,
  formatFixed,
  formatRank,
  formatShare,
} from "../../../numberFormatting";
import { Figure } from "../../../components/Figure";
import type {
  MarketMemberCountry,
  MarketProfile as MarketProfileData,
  Rank,
} from "@/wasm/wasm_eu5";
import { MarketProductionLocations } from "../../insights/MarketProductionLocations";
import { CountryLink } from "../EntityLink";
import { MarketGoodsTabContent } from "./GoodsTab";
import { useEu5Trigger } from "../useEu5Trigger";
import { ProfileSkeleton } from "../ProfileSkeleton";
import { useProfileTab } from "../PanelNavContext";
import { LocationDistributionChart } from "../../insights/LocationDistributionChart";
import { bucketLocations } from "../../insights/bucketLocations";
import { StatPlate } from "../country/EconomyTab";
import { Eu5DataTable, Eu5MapDataTable } from "../../../components";
import { createColumnHelper } from "@/lib/tanstack-table";
import { POP_TYPE_LABELS } from "../../insights/populationConstants";
import {
  notedUnownedShare,
  POP_TYPE_INDEXES,
  rankAmong,
  typeShare,
} from "../../insights/marketPeople";
import type { PopTypeLabel } from "../../insights/marketPeople";

export function MarketProfile({ marketId }: { marketId: number }) {
  const profileTab = useProfileTab("market");
  const activeTab = profileTab.value;
  const { data: profile, loading } = useEu5Trigger(
    (engine) => engine.queries.getMarketProfile(marketId),
    [marketId],
  );

  if (loading && !profile) return <ProfileSkeleton />;
  if (!profile) return null;

  return (
    <div className="flex h-full flex-col">
      <GameTabs
        value={activeTab}
        onValueChange={profileTab.onValueChange}
        className="flex min-h-0 flex-1 flex-col"
      >
        <GameTabs.List className="shrink-0 px-2">
          <GameTabs.Trigger value="overview">Overview</GameTabs.Trigger>
          <GameTabs.Trigger value="locations">Locations</GameTabs.Trigger>
          <GameTabs.Trigger value="members">Members</GameTabs.Trigger>
        </GameTabs.List>
        <GameTabs.Content
          value="overview"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          <MarketHeaderStats profile={profile} />
          <MarketPopTypes profile={profile} />
          {activeTab === "overview" && <MarketGoodsTabContent marketId={marketId} />}
        </GameTabs.Content>
        <GameTabs.Content
          value="locations"
          className="min-h-0 flex-1 basis-0 overflow-y-auto px-4 py-4"
        >
          {activeTab === "locations" && (
            <MarketLocationsTabContent
              marketId={marketId}
              locationMarketAccess={profile.locationMarketAccess}
              locationMarketAttraction={profile.locationMarketAttraction}
            />
          )}
        </GameTabs.Content>
        <GameTabs.Content value="members" className="min-h-0 flex-1 basis-0 overflow-y-auto">
          <MarketMembers members={profile.memberCountries} marketName={profile.header.name} />
        </GameTabs.Content>
      </GameTabs>
    </div>
  );
}

/** A figure with its rank among all markets after it */
function Ranked({ figure, rank, cohort }: { figure: React.ReactNode; rank: Rank; cohort: number }) {
  return (
    <>
      {figure}
      <span className="font-game-num text-[12px] font-normal text-game-ink-500">
        {rankAmong(rank, cohort)}
      </span>
    </>
  );
}

function MarketHeaderStats({ profile }: { profile: MarketProfileData }) {
  const unowned = notedUnownedShare(profile.people);
  const { ranks, cohort } = profile;
  return (
    <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-panel border border-game-line-strong [&>*:nth-child(2n)]:border-r-0 [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-game-line">
      <StatPlate
        label="Market Value"
        value={
          <Ranked
            figure={<Figure value={profile.marketValue} />}
            rank={ranks.marketValue}
            cohort={cohort}
          />
        }
      />
      <StatPlate
        label="Owner Country"
        value={
          profile.ownerCountry ? (
            <CountryLink country={profile.ownerCountry} size="md" backLabel={profile.header.name} />
          ) : (
            "—"
          )
        }
      />
      <StatPlate
        label="People"
        value={
          <Ranked
            figure={<Figure value={profile.people.total} form="count" />}
            rank={ranks.people}
            cohort={cohort}
          />
        }
        detail={
          unowned !== null && (
            <>
              <Figure value={profile.people.unowned} form="count" /> in unowned land
            </>
          )
        }
      />
      <StatPlate
        label="Value per 1M people"
        wrap
        value={
          <Ranked
            figure={<Figure value={profile.valuePerMillion} form="perMillion" />}
            rank={ranks.valuePerMillion}
            cohort={cohort}
          />
        }
      />
    </div>
  );
}

type PopTypeRow = { type: PopTypeLabel; people: number; share: number; shareRank: Rank };

const popTypeColumnHelper = createColumnHelper<PopTypeRow>();

function popTypeColumns(cohort: number) {
  return [
    popTypeColumnHelper.accessor("type", {
      meta: Eu5DataTable.meta({ headerLabel: "Type" }),
    }),
    popTypeColumnHelper.accessor("people", {
      meta: Eu5DataTable.meta({ headerLabel: "People", variant: "num", exact: formatExactCount }),
      cell: (info) => (
        <Eu5DataTable.NumericCell>{formatCount(info.getValue())}</Eu5DataTable.NumericCell>
      ),
    }),
    popTypeColumnHelper.accessor("share", {
      meta: Eu5DataTable.meta({ headerLabel: "Share", variant: "num", exact: formatExactShare }),
      cell: (info) => (
        <Eu5DataTable.NumericCell>{formatShare(info.getValue())}</Eu5DataTable.NumericCell>
      ),
    }),
    popTypeColumnHelper.accessor("shareRank", {
      meta: Eu5DataTable.meta({
        headerLabel: `Share rank of ${formatCount(cohort)}`,
        variant: "num",
      }),
      cell: (info) => (
        <Eu5DataTable.NumericCell className="text-game-ink-500">
          {formatRank(info.getValue().rank, info.getValue().tied)}
        </Eu5DataTable.NumericCell>
      ),
    }),
  ];
}

/** The market's people by pop type, in the game's order. A type with no people has no row. */
function MarketPopTypes({ profile }: { profile: MarketProfileData }) {
  const rows = useMemo(
    () =>
      POP_TYPE_INDEXES.filter((i) => profile.people.byType[i] > 0).map((i): PopTypeRow => ({
        type: POP_TYPE_LABELS[i],
        people: profile.people.byType[i],
        share: typeShare(profile.people, i),
        shareRank: profile.ranks.typeShares[i]!,
      })),
    [profile.people, profile.ranks],
  );
  const columns = useMemo(() => popTypeColumns(profile.cohort), [profile.cohort]);
  if (rows.length === 0) return null;

  return (
    <section className="mb-4">
      <SectionTitle>Pop types</SectionTitle>
      <Eu5DataTable
        className="w-full"
        columns={columns}
        data={rows}
        tableOptions={{ enableSorting: false }}
      />
      <p className="mt-1.5 text-[12px] text-game-ink-500">
        In the Markets map mode, <Kbd>Shift</Kbd> click markets, then choose People to compare them.
      </p>
    </section>
  );
}

function MarketLocationsTabContent({
  marketId,
  locationMarketAccess,
  locationMarketAttraction,
}: {
  marketId: number;
  locationMarketAccess: number[];
  locationMarketAttraction: number[];
}) {
  const { data: locations, loading } = useEu5Trigger(
    (engine) => engine.queries.getMarketLocationsProfile(marketId),
    [marketId],
  );

  const accessDistribution =
    locationMarketAccess.length >= 5
      ? bucketLocations(
          "Market Access (%)",
          locationMarketAccess.map((v) => v * 100),
        )
      : null;
  const attractionDistribution =
    locationMarketAttraction.length >= 5
      ? bucketLocations(
          "Market Attraction (%)",
          locationMarketAttraction.map((v) => v * 100),
        )
      : null;

  if (loading && !locations) {
    return <Skeleton className="h-64" />;
  }

  return (
    <div className="flex flex-col gap-4">
      {accessDistribution && <LocationDistributionChart distribution={accessDistribution} />}
      {attractionDistribution && (
        <LocationDistributionChart distribution={attractionDistribution} />
      )}
      {!locations || locations.length === 0 ? (
        <p className="py-6 text-center text-sm text-game-ink-500">No production locations.</p>
      ) : (
        <MarketProductionLocations locations={locations} />
      )}
    </div>
  );
}

const membersColumnHelper = createColumnHelper<MarketMemberCountry>();

function MarketMembers({
  members,
  marketName,
}: {
  members: MarketMemberCountry[];
  marketName: string;
}) {
  const columns = useMemo(
    () => [
      membersColumnHelper.accessor((row) => row.country.country.name, {
        id: "country",
        sortFn: "text",
        meta: Eu5DataTable.meta({ headerLabel: "Country", variant: "pin" }),
        cell: ({ row }) => (
          <CountryLink country={row.original.country} aligned backLabel={marketName} />
        ),
      }),
      membersColumnHelper.accessor("tradeAdvantage", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Advantage", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      membersColumnHelper.accessor("tradeCapacity", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Capacity", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
    ],
    [marketName],
  );

  return (
    <Eu5MapDataTable
      className="w-full"
      columns={columns}
      data={members}
      getRowHoverTarget={(row) => ({
        kind: "country",
        countryIdx: row.country.country.key,
      })}
      initialSorting={[{ id: "tradeAdvantage", desc: true }]}
    />
  );
}
