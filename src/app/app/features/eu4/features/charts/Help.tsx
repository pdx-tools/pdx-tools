import { Link } from "@/components/Link";
import type { VizModules } from "../../types/visualizations";
import { FinancialHelp } from "./FinancialHelp";

interface HelpProps {
  module: VizModules;
}

export const Help = ({ module }: HelpProps) => {
  switch (module) {
    case "monthly-income": {
      return (
        <>
          <p>
            The annual monthly income ledger represents the average monthly income a country had in
            a given year. Countries which lack an entire year's worth of data (eg: annexed or tag
            switched) will not have data for that year.
          </p>
        </>
      );
    }
    case "nation-size": {
      return (
        <>
          <p>
            The annual nation size ledger represents the number of provinces a country owned at the
            end of a given year. Countries which lack an entire year's worth of data (eg: annexed or
            tag switched) will not have data for that year.
          </p>
        </>
      );
    }
    case "inflation": {
      return (
        <>
          <p>
            The annual nation inflation ledger represents the nation inflation a country had in a
            given year. Countries which lack an entire year's worth of data (eg: annexed or tag
            switched) will not have data for that year.
          </p>
        </>
      );
    }
    case "score": {
      return (
        <>
          <p>
            The annual nation score ledger represents the nation score a country had in a given
            year. Countries which lack an entire year's worth of data (eg: annexed or tag switched)
            will not have data for that year.
          </p>
        </>
      );
    }
    case "idea-group": {
      return (
        <>
          <p>
            The Idea Groups chart shows how popular certain{" "}
            <Link href="https://eu4.paradoxwikis.com/Idea_groups">EU4 idea groups</Link> are among
            the world and players
          </p>
          <p>
            The data is first narrowed down to countries that own at least one province and then,
            optionally, further narrowed down to only players (ie: for multiplayer games)
          </p>
          <p>
            Selected idea groups are counted when a country has chosen to follow that idea group.
          </p>
          <p>
            A completed idea group is counted when a country has selected the group and invested
            into all the ideas.
          </p>
        </>
      );
    }
    case "overview": {
      return (
        <p>
          Nations are ordered by the game's great power score, and each is measured against the
          median of the nations shown, or against the nation picked after "vs". A chip marks a facet
          two steps from it, or one step for land morale, discipline and military tech, and for any
          facet among four nations or fewer. Treasury, monthly balance, manpower, force limit,
          stability, inflation, corruption, overextension and war exhaustion keep to fixed
          thresholds.
        </p>
      );
    }
    case "income-table":
    case "expense-table":
    case "total-expense-table": {
      return <FinancialHelp />;
    }
    case "owned-development-states":
    case "geographical-development": {
      return <p>No help is available</p>;
    }
    case "provinces": {
      return (
        <p>
          Lists the provinces owned by countries matching the current filter, with their
          development, autonomy, religion, culture, trade good, terrain and region. Column filters
          narrow the list, and the footer sums and averages cover the provinces that remain.
        </p>
      );
    }
    case "dev-efficiency": {
      return (
        <p>
          Compares how many times each country developed a province (dev clicks) with the monarch
          points it spent doing so. "Per click" is the total spent divided by the clicks, so a lower
          number means cheaper development.
        </p>
      );
    }
    case "province-dev-density": {
      return (
        <p>
          Shows a kernel density estimate of province development for countries matching the current
          filter. The curve is computed from province totals (tax + production + manpower) and
          smoothed with a Gaussian kernel.
        </p>
      );
    }
    case "mana-expenditure": {
      return (
        <>
          <p>
            A stacked bar chart comparing each country's total ADM, DIP, and MIL expenditure.
            Countries are sorted by their total mana spent across all recorded categories.
          </p>
          <p>
            High totals are not always a sign of strength. Heavy mana spending can also reflect
            inefficiency, recovery costs, or poor decision quality.
          </p>
        </>
      );
    }
    case "mana-by-category": {
      return (
        <>
          <p>
            A strip plot comparing mana expenditure across countries. Each row is a mana category
            (e.g., Ideas, Advance Tech, Core Province) and each dot represents a country's total
            spending in that category (ADM + DIP + MIL combined).
          </p>
          <p>
            The x-axis uses a log scale to handle the large range of values. Categories with zero
            spending across all countries are hidden.
          </p>
        </>
      );
    }
    case "casualties": {
      return (
        <>
          <p>Losses come from the in-game ledger, including countries that no longer exist.</p>
          <p>
            "Outside wars" is the part of a country's losses that the save doesn't tie to a war:
            battles against rebels and attrition in peacetime.
          </p>
        </>
      );
    }
    case "wars": {
      return (
        <>
          <ul className="space-y-2">
            <li>
              Which side defended in a battle is not recorded so the attacker / defender terminology
              is in relation to war aggressors and defenders
            </li>
            <li>
              Dead mercenary commanders are wiped from history (RIP), so their stats are unknown
            </li>
            <li>
              The commander of a battle may not be the country that initiated the battle. For
              instance if an ally joins a fight at a later time and their commander takes over, the
              initial country will be listed with the ally's commander
            </li>
          </ul>
        </>
      );
    }
  }
};
