import { atlasTextButton } from "@/components/atlas/buttons";
import { MenuAction } from "@/components/atlas/SaveMenu";
import type { useAddCampaignSaves } from "./useAddCampaignSaves";

export type AddSaves = ReturnType<typeof useAddCampaignSaves>;

/** The inputs that stand in for the pickers where a browser has none. */
export function AddSavesInputs({ saves }: { saves: AddSaves }) {
  return (
    <>
      <input
        {...saves.fileInput}
        tabIndex={-1}
        aria-label="Add campaign saves"
        className="sr-only"
      />
      <input
        {...saves.folderInput}
        tabIndex={-1}
        aria-label="Add campaign save folder"
        className="sr-only"
      />
    </>
  );
}

/** The stepper slot of a lone save: a campaign starts by adding saves to it. */
export function AddSavesButton({ saves, onPress }: { saves: AddSaves; onPress: () => void }) {
  return (
    <button
      type="button"
      className={atlasTextButton}
      disabled={saves.busy}
      onClick={() => {
        onPress();
        void saves.chooseFiles();
      }}
    >
      + Add saves
    </button>
  );
}

/** The first two actions of the save menu's group "Campaign" */
export function AddSavesActions({
  saves: { busy, chooseFiles, chooseFolder },
}: {
  saves: AddSaves;
}) {
  return (
    <>
      <MenuAction disabled={busy} onClick={chooseFiles}>
        Add saves…
      </MenuAction>
      <MenuAction disabled={busy} onClick={chooseFolder}>
        Add a folder…
      </MenuAction>
    </>
  );
}
