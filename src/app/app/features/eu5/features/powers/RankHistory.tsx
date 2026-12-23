import { CampaignBoundary } from "../../history/CampaignBoundary";
import { useCampaignSaves, useCampaignSeries } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { Columns, countryHead, Multiples, Say, Section, useOpen } from "../../panel";
import type { Tables } from "../../tables";
import { GREAT_POWERS, lastingPowers } from "./figures";

interface Props {
  tables: Pick<Tables, "countries" | "locations">;
  /** The own country's row */
  own: number | null;
}

/** Who rose and who fell across the saves of the campaign. Nothing with one save. */
export function RankHistory(props: Props) {
  const saves = useCampaignSaves();
  if (!saves) return null;
  return (
    <CampaignBoundary
      saves={saves}
      failed={<Say>The ranks in earlier saves could not be read.</Say>}
    >
      <Ranks {...props} saves={saves} />
    </CampaignBoundary>
  );
}

function Ranks({ tables: { countries, locations }, own, saves }: Props & { saves: CampaignSaves }) {
  const open = useOpen();
  // Who fell has land and no points.
  const landed = new Set(locations.owner);
  const asked = [...countries.id].filter((_, row) => landed.has(row));
  const { at, lines } = useCampaignSeries(saves, ["greatPowerRank"], (metric) => ({
    kind: "countrySeries",
    countryIds: asked,
    metric,
  }));
  const lasting = lastingPowers(lines.greatPowerRank, own === null ? null : countries.id[own]);
  if (lasting.length === 0) return null;
  return (
    <Columns>
      <Section
        title="Great power rank"
        wide
        help={`Among the first ten in more than half of the saves${own === null ? "" : ", and your own country"}.`}
      >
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
