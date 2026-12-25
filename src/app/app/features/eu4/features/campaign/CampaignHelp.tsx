import type { ManaUse } from "@/wasm/wasm_eu4";
import { campaignFigures } from "./figures";
import type { FigureId } from "./figures";
import { MANA_USES, useFullName } from "./mana";

const definitions: Record<FigureId, string> = {
  development:
    "the development of the provinces that the country owns, as the Provinces table totals it.",
  "autonomy-development":
    "the country's Autonomy Adjusted Development, the save's own figure, as Country Details and the Health grid show it. What it loses to autonomy is Country Details' Average Autonomy.",
  "development-distribution":
    "the development of the provinces that the followed country owns. Below, its provinces are counted by their development at the start of the game and at the selected save; each bar is a share of that date's provinces.",
  "core-income":
    "last month's taxation, production, trade and gold, as the Health grid counts it: loans and one-off gains are left out.",
  army: "the men in the country's land regiments, mercenaries too, in thousands; not regiments or the force limit.",
  navy: "every ship in the country's navies, transports too, as the Health grid counts them.",
  "max-manpower": "the country's maximum manpower in thousands, not its current pool.",
  casualties:
    "the men the country has lost in land battles and to attrition since 1444, in thousands; rebels and peacetime too.",
  "mana-use":
    "the chosen country's mana spent since 1444, stacked by what it bought. The table gives each use its own figures.",
  "mana-country":
    "a country's mana spent since 1444 on the chosen use. Spend never goes down, so a line rises or stays flat.",
  "mana-banked":
    "a country's unspent mana of one type on the save's date. What the pool did between two saves is not known.",
  "land-country":
    "the provinces that the followed country held, by the country it took them from; below the line, those it lost, by the country that took them.",
  "land-origin": "the same provinces, by how it got them and how it lost them.",
  "world-development": "the development of all owned provinces, as the Provinces table totals it.",
  "world-autonomy-development":
    "the Autonomy Adjusted Development of every country that owns a province, each the save's own figure, as Country Details shows it.",
};

/** The game actions in each use, as the save counts them. */
const useActions: Record<ManaUse, string> = {
  tech: "buying technology",
  ideas: "buying ideas",
  stability: "raising stability",
  develop: "developing provinces",
  cores: "coring provinces",
  peace:
    "demands outside the war goal, harsh treatment, reducing war exhaustion and raising war taxes",
  leaders:
    "buying generals, admirals, conquistadors and explorers, creating leaders, force march, assaults, scorched earth, sorties, artillery barrages before 1.35, naval barrages, seizing and burning colonies, and attacking natives",
  other: "everything else, including actions the save does not name",
};

export function CampaignHelp({ figure }: { figure: FigureId }) {
  const { kind } = campaignFigures[figure];
  const land = kind === "land";
  // A stack for one country, with no lines, zoom or follow.
  const stack = land || figure === "mana-use";
  return (
    <>
      {land ? (
        <>
          <p>By country: {definitions["land-country"]}</p>
          <p>By origin: {definitions["land-origin"]}</p>
          <p>
            All of it comes from the open save, to the day. The war is inferred: the two were
            enemies in a war that ended between them that day. Development is as the open save has
            it.
          </p>
          <p>
            Acquired is what land was worth on the day it came. Developed is what the country added
            while it held the land, with points or by events, less what events took. Saves before
            1.30 do not record it. Land lost and regained, saves of 1.31 and countries that shared a
            tag are less exact.
          </p>
        </>
      ) : (
        <>
          <p>Like the game&apos;s Ledger, across the saves of your campaign.</p>
          <p>Each dot is one save: {definitions[figure]}</p>
        </>
      )}
      {figure.startsWith("mana-") && (
        <>
          <p>Mana is grouped by what it bought:</p>
          <ul className="list-disc pl-5">
            {MANA_USES.map((use) => (
              <li key={use}>
                {useFullName[use]}: {useActions[use]}.
              </li>
            ))}
          </ul>
          <p>
            Only counters that never go down count as spend. The save has two that can go down: an
            unnamed one, and artillery barrages from 1.35 on; both are left out. Saves keep no mana
            income and nothing about mana above 999, so no figure says what was earned or lost.
          </p>
          <p>
            &ldquo;Since&rdquo; counts from the save where watching began while you watch, and
            otherwise from the save before. In By use, pointing at a save shows it in the table.
          </p>
          <p>
            Mana is kept for the played countries, their rivals and those with 50 or more
            development in a save; another country has no dot there.
          </p>
        </>
      )}
      <p>
        Type a figure&apos;s first letter to pick it
        {!stack && "; plus and minus zoom around the selected save, and 0 zooms out"}.
        {!land && " A dashed line marks the open save."}
      </p>
      {stack ? (
        <p>Choose the country with the Country menu.</p>
      ) : (
        <p>
          A dashed join spans more than five years between saves, or a gap well over the
          campaign&apos;s usual one: what happened between them is not known. A short tick on a line
          marks where its country changed its tag.
        </p>
      )}
      {kind !== "world" && !stack && (
        <>
          <p>
            Countries are the filter&apos;s, as chosen when you analyzed; a country without
            provinces in a save has no dot there. Up to twelve are all in color; with more, the top
            five at the selected save, the players and the followed and compared countries are.
          </p>
          <p>
            A country that changed its tag stays one line; it changes color with the tag. A country
            annexed and later released keeps its line, as the game keeps its record.
          </p>
          <p>
            &ldquo;player&rdquo; marks a country played at some point in this campaign. A save does
            not say who played it at a given date.
          </p>
          <p>
            Pick the country to follow in the menu above the chart, or click its line or row; with
            one followed, click another country to compare it, up to three. Escape lets go of the
            compared countries, then the followed one.
          </p>
        </>
      )}
      {kind !== "world" && figure !== "mana-use" && (
        <p>
          The bars under the time axis are the followed country&apos;s wars, from the open save.
          Point at one, or go to it with the arrow keys, for its dates, and on Casualties its own
          casualties; click it or press Enter for its report.
        </p>
      )}
      <p>
        {!land &&
          "The campaign list keeps one save for each date; “Not shown” lists the other saves of a shown date. "}
        {land
          ? "The CSV has the rows below the chart, a line for each province."
          : kind === "distribution"
            ? "The CSV has what is shown below the chart."
            : "The CSV has every figure of the chart's countries and the world."}
      </p>
      <p>The chart lasts until you close or reload this tab, or open another campaign.</p>
      {!land && (
        <>
          <p>
            Watching: the chart adds a point each time the game saves. Ironman saves every 3 months
            of game time; autosaves follow your game&apos;s settings.
          </p>
          <p>
            &ldquo;Tag reused, not followed&rdquo;: the game gives colonial nations, estates, trade
            companies and other generated countries&apos; tags to other countries later, so such a
            country is not followed from save to save. &ldquo;Holders can&apos;t be told
            apart&rdquo;: more than one country held the tag in a way the saves don&apos;t separate,
            so whose values are whose is unknown.
          </p>
        </>
      )}
    </>
  );
}
