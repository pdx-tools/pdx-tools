import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import { Stacks } from "@/components/panel/Panel";
import { figure } from "@/components/panel/forms";
import { useSet } from "@/components/panel/set";
import { countryText, CountryCell, ownerName, useOpen } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Tables } from "../../tables";
import { WarLedger, warPage, warYears } from "../war";
import type { OwnWar } from "../war";
import type { PlayerWars } from "./figures";

/** A player in a war. One war can have several. */
interface WarRow {
  row: number;
  played: OwnWar;
}

/**
 * "German–French War, since 1576", or its years for one that ended, and then the
 * men that the player's side lost and those of the other one, if it cost any
 */
function warLine({ played: { war, side, enemy } }: WarRow) {
  const line = `${war.name}, ${warYears(war)}`;
  if (!side.lost && !enemy.lost) return line;
  const [own, others] = [side, enemy].map(({ lost }) => figure(lost ?? 0, "count"));
  // Where the line is too long, the losses go to the next one as a whole.
  return `${line} \u00b7 ${`${own} men lost, enemy ${others}`.replaceAll(" ", "\u00a0")}`;
}

/** Who of the players fights whom, and what it cost each */
export function Wars({
  wars: { between, others },
  countries,
}: {
  wars: PlayerWars;
  countries: Tables["countries"];
}) {
  useSet(null, "players' wars");
  const scored = between.find(({ score }) => score !== undefined);
  if (between.length === 0) return <OtherWars wars={others} countries={countries} title="Wars" />;
  return (
    <Stacks>
      {between.map((war) => (
        <WarLedger
          key={`${war.name} ${war.start}`}
          war={war}
          countries={countries}
          explainsScore={war === scored}
        />
      ))}
      {others.length > 0 && <OtherWars wars={others} countries={countries} title="Other wars" />}
    </Stacks>
  );
}

function OtherWars({
  wars,
  countries,
  title,
}: {
  wars: readonly OwnWar[];
  countries: Tables["countries"];
  title: string;
}) {
  const open = useOpen();
  const rows = useMemo(() => wars.map((played, row): WarRow => ({ row, played })), [wars]);
  const columns = useMemo(
    (): Column<WarRow>[] => [
      {
        key: "name",
        head: title,
        form: "text",
        w: 1,
        value: ({ played }) => ownerName(countries, played.own.country),
        cell: ({ played: { row, own } }) => (
          <CountryCell
            countries={countries}
            row={own.country}
            onOpen={() => open.country(own.country, warPage(row))}
          />
        ),
      },
      countryText<WarRow>(countries, {
        key: "against",
        head: "Against",
        w: 1,
        of: ({ played }) => played.enemy.side.leader ?? null,
      }),
      {
        key: "score",
        head: "Score",
        form: "count",
        w: 1,
        signed: true,
        value: ({ played }) => played.side.score,
      },
    ],
    [countries, title, open],
  );
  return (
    <DataTable
      rows={rows}
      columns={columns}
      noun="players in wars"
      group={warLine}
      empty="No wars."
    />
  );
}
