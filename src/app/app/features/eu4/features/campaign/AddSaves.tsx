import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { campaignMembership } from "@/features/campaign/types";
import type { PlaythroughId } from "@/features/campaign/types";
import { toast } from "@/lib/toast";
import { useEu4Meta } from "../../store";

const EU4_SAVES: CampaignSaveFiles = {
  game: "eu4",
  pattern: /\.eu4$/i,
  accept: ".eu4",
  picker: { description: "EU4 saves", accept: { "application/pdx": [".eu4"] } },
};

const count = (n: number, one: string, many: string) =>
  n === 0 ? [] : [n === 1 ? one : `${n} ${many}`];

/** Say which of the added saves the campaign does not show, once each is read. */
async function reportLeftOut(added: LocalSaveEntry[], playthroughId: PlaythroughId | null) {
  await Promise.all(added.map((entry) => localSaveRegistry.readIdentity(entry.id)));
  const entries = added.flatMap((entry) => localSaveRegistry.get(entry.id) ?? []);
  const unreadable = entries.filter((x) => x.identity === null && x.problem !== null);
  const other = entries.filter(
    ({ identity }) => identity && campaignMembership(identity, { playthroughId }) === "different",
  );
  const reasons = [
    ...count(other.length, "1 save is from another campaign.", "saves are from another campaign."),
    ...count(unreadable.length, "1 save can't be read.", "saves can't be read."),
  ];
  if (reasons.length) toast.error("Not added to this campaign", { description: reasons.join(" ") });
}

/** Add saves: a bordered button where it is the one action, a quiet one elsewhere. */
export function AddSaves({
  quiet = false,
  primary = false,
  children = "Add saves",
}: {
  quiet?: boolean;
  /** The one action of its state. */
  primary?: boolean;
  children?: React.ReactNode;
}) {
  const { playthroughId } = useEu4Meta();
  const { busy, chooseFiles, fileInput } = useAddCampaignSaves(EU4_SAVES, {
    onError: (error) => toast.error("Can't add the saves", { description: error }),
    onAdded: (entries) => void reportLeftOut(entries, playthroughId),
  });
  return (
    <>
      <Button
        className={cx("self-start", quiet && "underline underline-offset-2")}
        {...(quiet && { variant: "ghost", shape: "none" })}
        {...(primary && { variant: "primary" })}
        disabled={busy}
        onClick={() => void chooseFiles()}
      >
        {children}
      </Button>
      <input {...fileInput} tabIndex={-1} aria-label="Add campaign saves" className="sr-only" />
    </>
  );
}
