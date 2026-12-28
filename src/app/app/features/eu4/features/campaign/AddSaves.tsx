import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
import { reportLeftOut } from "@/features/campaign/reportLeftOut";
import { toast } from "@/lib/toast";
import { useEu4Meta } from "../../store";

const EU4_SAVES: CampaignSaveFiles = {
  game: "eu4",
  pattern: /\.eu4$/i,
  accept: ".eu4",
  picker: { description: "EU4 saves", accept: { "application/pdx": [".eu4"] } },
};

/** Add saves: a bordered button where it is the one action, a quiet one elsewhere. */
export function AddSaves({
  quiet = false,
  primary = false,
}: {
  quiet?: boolean;
  /** The one action of its state. */
  primary?: boolean;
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
        Add saves
      </Button>
      <input {...fileInput} tabIndex={-1} aria-label="Add campaign saves" className="sr-only" />
    </>
  );
}
