import { useState } from "react";
import { Button } from "@/components/Button";
import { Dialog } from "@/components/Dialog";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { forgetCampaign } from "@/features/campaign/analysis/useCampaignStore";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { useEu4History } from "@/features/eu4/analysis/store";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { ManaUse } from "@/wasm/wasm_eu4";
import type { FigureId } from "./figures";
import { MANA_USES, useFullName } from "./mana";

const definitions: Record<FigureId, string> = {
  development:
    "the development of the provinces that the country owns, as the Provinces table totals it.",
  "autonomy-development":
    "the country's Autonomy Adjusted Development, the save's own figure, as Country Details and the Health grid show it. What it loses to autonomy is Country Details' Average Autonomy.",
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
  provinces:
    "the development of the provinces that the followed country owns. The table lists them at the selected save; a province's change counts only while the country held it.",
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

export function CampaignHelp({
  figure,
  campaignId,
}: {
  figure: FigureId;
  campaignId: string | null;
}) {
  const storage = useEu4History((state) =>
    state.stored?.campaignId === campaignId ? state.stored.state : null,
  );
  const kept = useKept(campaignId);
  return (
    <>
      <p>Like the game&apos;s Ledger, across every save of your campaign.</p>
      <p>Each dot is one save: {definitions[figure]}</p>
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
        Pick a figure with the menu; type its first letter to jump to it. A figure with options
        shows them beside the menu, and each keeps the option you last chose.
      </p>
      <p>
        Click the chart to select a save. Or tab to the chart: the left and right arrows step
        through the saves, and Home and End go to the first and the last. The map&apos;s timeline
        opens a save; a dashed line marks the open one on the chart.
      </p>
      {/* By use is a stack for one country, with no lines, zoom or follow. */}
      {figure === "mana-use" ? (
        <p>Choose the country with the Country menu.</p>
      ) : (
        <p>
          A dashed join spans more than five years between saves, or a gap well over the
          campaign&apos;s usual one: what happened between them is not known. A short tick on a line
          marks where its country changed its tag.
        </p>
      )}
      {!figure.startsWith("world-") && figure !== "mana-use" && (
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
      {!figure.startsWith("world-") && figure !== "mana-use" && (
        <p>
          The bars under the time axis are the followed country&apos;s wars, from the open save.
          Point at or tab to one for its dates, and on Casualties its own casualties; click it to
          show its saves. Provinces then lists what was acquired between them, from any country.
        </p>
      )}
      {figure !== "mana-use" && (
        <p>Plus and minus zoom in time around the selected save; 0 shows every save again.</p>
      )}
      <p>
        The campaign list keeps one save for each date; &ldquo;Not shown&rdquo; lists the other
        saves of a shown date. The CSV has every figure of the chart&apos;s countries and the world.
      </p>
      {storage === "unavailable" ? (
        <p>Storage: this browser doesn&apos;t keep the figures between visits.</p>
      ) : (
        <p>
          Storage: the figures of each save read stay in this browser between visits. The browser
          may delete them if it runs low on space.
        </p>
      )}
      {campaignId && kept > 0 && (
        <DeleteFigures campaignId={campaignId}>
          <Button className="self-start">
            Delete the figures of {kept} {kept === 1 ? "save" : "saves"}…
          </Button>
        </DeleteFigures>
      )}
      <p>
        Watching: the chart adds a point each time the game saves. Ironman saves every 3 months of
        game time; autosaves follow your game&apos;s settings.
      </p>
      <p>
        &ldquo;Tag reused, not followed&rdquo;: the game gives colonial nations, estates, trade
        companies and other generated countries&apos; tags to other countries later, so such a
        country is not followed from save to save. &ldquo;Holders can&apos;t be told apart&rdquo;:
        more than one country held the tag in a way the saves don&apos;t separate, so whose values
        are whose is unknown.
      </p>
    </>
  );
}

/**
 * Delete what this browser keeps of the campaign, after a confirmation;
 * `children` opens it.
 */
export function DeleteFigures({
  campaignId,
  children,
}: {
  campaignId: string;
  children: React.ReactNode;
}) {
  const kept = useKept(campaignId);
  const saves = useCampaignNavigation()?.saves;
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        setOpen(open);
        setError(null);
      }}
    >
      <Dialog.Trigger asChild>{children}</Dialog.Trigger>
      <Dialog.Content>
        <Dialog.Title>
          Delete the figures of {kept} {kept === 1 ? "save" : "saves"}?
        </Dialog.Title>
        <Dialog.Description>
          The saves open in this tab stay on the chart, and your save files aren&apos;t touched.
          Points added while watching have no file of their own, so they can&apos;t be added again.
        </Dialog.Description>
        {error && (
          <p role="alert" className="text-red-700 dark:text-red-400">
            The figures could not be deleted: {error}
          </p>
        )}
        <Dialog.Footer>
          <Dialog.Close asChild>
            <Button>Cancel</Button>
          </Dialog.Close>
          <Button
            variant="danger"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              setError(null);
              try {
                await forgetCampaign(useEu4History, eu4Analysis, campaignId, saves ?? []);
                setOpen(false);
              } catch (error) {
                setError(getErrorMessage(error));
                captureException(error, { tags: { msg: "campaign-store" } });
              } finally {
                setDeleting(false);
              }
            }}
          >
            Delete
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog>
  );
}

/** How many points of the campaign this browser keeps. */
function useKept(campaignId: string | null) {
  return useEu4History((state) =>
    state.stored?.campaignId === campaignId
      ? Object.values(state.points).filter((x) => x.kept).length
      : 0,
  );
}
