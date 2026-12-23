import { yearOf } from "@/features/timeline/date";
import type { War } from "@/wasm/wasm_eu5";
import {
  change,
  CountryFlag,
  CountryName,
  Facts,
  figure,
  Ledger,
  Player,
  Quiet,
  Section,
} from "../../panel";
import type { Fact, LedgerSide } from "../../panel";
import { useEu5GroupSave } from "../../store";
import type { Tables } from "../../tables";
import { namedCountries, sidesOf, warYears } from "./figures";
import type { SideView } from "./figures";

/** A country of a side. The one whose page this is has no link, and one that has left nobody who plays on. */
function Member({
  countries,
  row,
  isOwn,
  left,
}: {
  countries: Tables["countries"];
  row: number;
  isOwn: boolean;
  left: boolean;
}) {
  const country = countries.refs[row];
  return (
    <>
      {isOwn ? (
        <>
          <CountryFlag country={country} size="xs" />
          <span className="truncate">{country.country.name}</span>
        </>
      ) : (
        <>
          <CountryName country={country} row={row} size="xs" />
          {!left && <Player name={countries.player[row]} />}
        </>
      )}
      {left && <Quiet>left</Quiet>}
    </>
  );
}

/**
 * The men and ships that a war cost each side, and its largest battle. One that
 * has cost nobody a man, or whose losses the save does not record, has its leaders
 * and players.
 * `own` is the country whose page this is: its side stands first.
 */
export function WarLedger({
  war,
  countries,
  own = null,
  explainsScore = false,
}: {
  war: War;
  countries: Tables["countries"];
  own?: number | null;
  /** The first war of a page with a score says what the score is. */
  explainsScore?: boolean;
}) {
  const isGroup = useEu5GroupSave();
  const sides = sidesOf(war, own);
  const { largestBattle: battle } = war;
  const recorded = sides.every(({ lost }) => lost !== null);
  const lostMen = sides.some(({ lost }) => lost);
  const hasLosses = recorded && lostMen;
  const isFought = lostMen || war.battles > 0;
  const lostShips = sides.some(({ side }) => side.losses?.ships);
  // Where nobody fought, a line below the total would repeat it.
  const isAttrition = hasLosses && sides.every(({ side, lost }) => side.losses?.attrition === lost);
  // Who plays in a war is not left out because it has lost nobody yet.
  const isKept = (country: number) => country === own || countries.player[country] !== "";

  const ledgerSide = (view: SideView): LedgerSide => {
    const { name, side, score, lost, inBattle } = view;
    const after = isAttrition
      ? []
      : [{ label: "By attrition", value: side.losses?.attrition ?? 0 }];
    // The only battle repeats the total, and its own count differs a little.
    if (inBattle !== null && !battle?.atSea && war.battles > 1)
      after.push({ label: "In largest battle", value: inBattle });
    if (lostShips) after.push({ label: "Ships", value: side.losses?.ships ?? 0 });
    return {
      // The score of the other side is the same figure with the other sign.
      title:
        score === null || view !== sides[0] ? name : `${name}, war score ${change(score, "count")}`,
      total: lost ?? undefined,
      rows: namedCountries(view, isKept).map(({ country, men, left }) => ({
        value: men ?? null,
        own: country === own,
        always: isKept(country) || country === side.leader,
        label: <Member countries={countries} row={country} isOwn={country === own} left={left} />,
      })),
      after,
    };
  };

  const facts: Fact[] = [];
  if (!hasLosses) {
    for (const { name, side, score } of sides) {
      const others = side.countries.filter(({ country }) => isKept(country));
      const gone = new Set(side.countries.flatMap(({ country, left }) => (left ? country : [])));
      const named = [...new Set([side.leader, ...others.map(({ country }) => country)])].filter(
        (country) => country !== undefined,
      );
      facts.push({
        label: name,
        value:
          named.length > 0 ? (
            <span className="flex flex-wrap justify-end gap-x-3.5">
              {named.map((country) => (
                <span
                  key={country}
                  // It is as wide as what is in it, so the quiet word has no spare room to take.
                  className="inline-flex items-center gap-[7px] [&>[data-quiet]]:w-auto"
                >
                  <Member
                    countries={countries}
                    row={country}
                    isOwn={country === own}
                    left={gone.has(country)}
                  />
                </span>
              ))}
            </span>
          ) : (
            "Unknown"
          ),
        after: score !== null && name === sides[0].name && `war score ${change(score, "count")}`,
      });
    }
  }
  if (!hasLosses && lostShips) {
    const [first, second] = sides.map(({ side }) => figure(side.losses?.ships ?? 0, "count"));
    facts.push({ label: "Ships lost", value: `${first} against ${second}` });
  }
  if (battle) {
    facts.push({
      label: war.battles === 1 ? "Fought at" : "Largest battle",
      value: `${battle.place}, ${yearOf(battle.day)}`,
      after: `won by ${sides[sides[0].wonBattle ? 0 : 1].name.toLowerCase()}`,
    });
    if (!recorded)
      for (const { name, inBattle } of sides)
        facts.push({
          label: `${name} lost there`,
          value: inBattle,
          form: "count",
          after: "men",
        });
  }

  const lost = isAttrition ? "Men lost to attrition" : "Men lost";
  const what = hasLosses ? lost : isFought ? "Fought" : "No battle";
  return (
    <Section
      title={war.name}
      unit={`${what} ${warYears(war)}`}
      help={explainsScore && sides[0].score !== null && "War score at the end of the last quarter."}
    >
      {hasLosses && <Ledger form="count" sides={sides.map(ledgerSide)} stacks={isGroup} />}
      {facts.length > 0 && <Facts title={war.name} rows={facts} />}
    </Section>
  );
}
