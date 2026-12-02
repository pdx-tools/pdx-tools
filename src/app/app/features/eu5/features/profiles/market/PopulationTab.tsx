import type React from "react";
import { useMemo } from "react";
import type { MarketProfile, Rank } from "@/wasm/wasm_eu5";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Kbd } from "@/components/game/Kbd";
import { Eu5DataTable, SectionTitle } from "../../../components";
import { Figure } from "../../../components/Figure";
import {
  formatCount,
  formatExactCount,
  formatExactShare,
  formatRank,
  formatShare,
} from "../../../numberFormatting";
import { POP_TYPE_LABELS } from "../../insights/populationConstants";
import { POP_TYPE_INDEXES, rankAmong, typeShare } from "../../insights/marketPeople";
import type { PopTypeLabel } from "../../insights/marketPeople";
import { StatPlate } from "../country/EconomyTab";

/** A figure with its rank among all markets after it */
export function Ranked({
  figure,
  rank,
  cohort,
}: {
  figure: React.ReactNode;
  rank: Rank;
  cohort: number;
}) {
  return (
    <>
      {figure}
      <span className="font-game-num text-[12px] font-normal text-game-ink-500">
        {rankAmong(rank, cohort)}
      </span>
    </>
  );
}

export function MarketPopulationTab({ profile }: { profile: MarketProfile }) {
  const { ranks, cohort } = profile;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-panel border border-game-line-strong">
        <StatPlate
          label="Population"
          value={
            <Ranked
              figure={<Figure value={profile.people.total} form="count" />}
              rank={ranks.people}
              cohort={cohort}
            />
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
      <MarketPopTypes profile={profile} />
      <p className="mt-1.5 text-[12px] text-game-ink-500">
        In the Markets map mode, <Kbd>Shift</Kbd> click markets, then choose the Population tab to
        compare them.
      </p>
    </>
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
function MarketPopTypes({ profile }: { profile: MarketProfile }) {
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
    <section>
      <SectionTitle>Pop types</SectionTitle>
      <Eu5DataTable
        className="w-full"
        columns={columns}
        data={rows}
        tableOptions={{ enableSorting: false }}
      />
    </section>
  );
}
