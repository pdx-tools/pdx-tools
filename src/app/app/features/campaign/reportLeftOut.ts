import { toast } from "@/lib/toast";
import { localSaveRegistry } from "./localSaves";
import type { LocalSaveEntry } from "./localSaves";
import { campaignMembership } from "./types";
import type { PlaythroughId } from "./types";

const count = (n: number, one: string, many: string) =>
  n === 0 ? [] : [n === 1 ? one : `${n} ${many}`];

/** Say which of the added saves the campaign does not show, once each is read. */
export async function reportLeftOut(added: LocalSaveEntry[], playthroughId: PlaythroughId | null) {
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
