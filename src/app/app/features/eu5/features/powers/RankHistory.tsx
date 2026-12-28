import { CampaignBoundary } from "../../history/CampaignBoundary";
import { useCampaignSaves, useCampaignSeries } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { Columns, countryHead, Multiples, Say, Section, useOpen } from "../../panel";
import type { Tables } from "../../tables";
import { GREAT_POWERS, lastingPowers } from "./figures";
import type { Power } from "./figures";

interface Props {
  countries: Tables["countries"];
  /** Who has land in the scope. Who fell has no points. */
  powers: readonly Power[];
  /** The own country's row */
  own: number | null;
}

/** Who rose and who fell across the saves of the campaign. Nothing with one save. */
export function RankHistory(props: Props) {
  const saves = useCampaignSaves();
  if (!saves) return null;
  return (
    <CampaignBoundary saves={saves} failed={<Say>Could not read the ranks in earlier saves.</Say>}>
      <Ranks {...props} saves={saves} />
    </CampaignBoundary>
  );
}

function Ranks({ countries, powers, own, saves }: Props & { saves: CampaignSaves }) {
  const open = useOpen();
  const asked = powers.map(({ row }) => countries.id[row]);
  const { at, lines } = useCampaignSeries(saves, ["greatPowerRank"], (metric) => ({
    kind: "countrySeries",
    countryIds: asked,
    metric,
  }));
  const lasting = lastingPowers(lines.greatPowerRank, own === null ? null : countries.id[own]);
  if (lasting.length === 0) return null;
  return (
    <Columns>
      <Section title="Great power rank" wide>
        <Multiples
          at={at}
          form="rank"
          mark={GREAT_POWERS}
          lines={lasting.map(({ id, values }) => {
            const row = countries.id.indexOf(id);
            return {
              ...countryHead({ row, ref: countries.refs[row] }, open),
              values,
              strong: row === own,
            };
          })}
        />
      </Section>
    </Columns>
  );
}
