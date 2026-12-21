import { useSideBarContainerRef } from "../../components/SideBarContainer";
import { Alert } from "@/components/Alert";
import { Button } from "@/components/Button";
import { Link } from "@/components/Link";
import { steamLoginHref } from "@/components/layout/auth/SteamButton";
import { UploadFaq } from "./UploadFaq";
import { useOpenLocalSave, useUploadSaves } from "./hooks";
import type { UploadSource } from "./hooks";
import { isUploading, stopUploads, useUploads } from "./uploadQueue";
import type { UploadRun } from "./uploadQueue";
import { useSession } from "@/features/account";
import { sameFileVersion } from "@/features/campaign/types";
import { hasPermission } from "@/lib/auth";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { useEu4SaveKey, useSaveFilename } from "../../store";

export const UploadDrawerContent = () => {
  const sideBarContainerRef = useSideBarContainerRef();
  const session = useSession();
  const save = useOpenLocalSave();
  const saveKey = useEu4SaveKey();
  const run = useUploads((state) => state.run);
  if (save === null) return null;
  return (
    <div className="flex flex-col gap-3" ref={sideBarContainerRef}>
      {run?.status === "ended" ? <UploadReport run={run} open={save} /> : null}

      {hasPermission(session, "savefile:create") ? (
        <UploadForm key={saveKey} saves={[save]} />
      ) : (
        <Button asChild variant="primary" className="w-48 justify-center self-center">
          <a href={steamLoginHref()}>Log in to upload</a>
        </Button>
      )}

      <details>
        <summary>FAQ</summary>
        <UploadFaq />
      </details>
    </div>
  );
};

/** Whether an uploaded file is the save on screen. */
function useIsOpen(file: File, { version }: UploadSource) {
  const filename = useSaveFilename();
  return file.name === filename && version !== null && sameFileVersion(file, version);
}

/** How the last run ended. It names its save, unless that is the open one. */
function UploadReport({ run, open }: { run: UploadRun; open: UploadSource }) {
  const { items, uploaded, latest, error } = run;
  const { file } = items[items.length - 1];
  const isOpen = useIsOpen(file, open);
  const single = items.length === 1;

  if (error !== null) {
    const where = single ? file.name : `Upload stopped at ${uploaded + 1} of ${items.length}`;
    const reason = getErrorMessage(error);
    return (
      <Alert.Error className="px-4 py-2" msg={single && isOpen ? reason : `${where}: ${reason}`} />
    );
  }

  let text;
  if (!single) {
    const count = uploaded === items.length ? uploaded : `${uploaded} of ${items.length}`;
    text = `Uploaded ${count} saves.`;
  } else if (latest?.existed) {
    text = `${isOpen ? "This save" : file.name} is already uploaded.`;
  } else {
    text = isOpen ? "Save successfully uploaded!" : `Uploaded ${file.name}.`;
  }
  return (
    <Alert className="px-4 py-2" variant={single && latest?.existed ? "info" : "success"}>
      <Alert.Description>
        {`${text} `}
        {latest ? (
          <Link className="font-bold" href={`/eu4/saves/${latest.saveId}`}>
            Permalink
          </Link>
        ) : null}
      </Alert.Description>
    </Alert>
  );
}

/**
 * Upload saves of one campaign, oldest first. The last is the open save, which
 * gets the AAR. The form is locked while any run is going.
 */
function UploadForm({ saves }: { saves: readonly UploadSource[] }) {
  const upload = useUploadSaves(saves);
  const run = useUploads((state) => state.run);
  return (
    <form
      onSubmit={(ev) => {
        ev.preventDefault();
        upload.mutate(new FormData(ev.currentTarget).get("aar") as string);
      }}
    >
      <Alert.Error className="mb-3 px-4 py-2" msg={upload.error} />
      <fieldset disabled={isUploading(run)} className="flex flex-col gap-3">
        <label>
          <div>AAR (optional):</div>
          <textarea
            maxLength={5000}
            name="aar"
            rows={8}
            className="w-full border px-2 py-1 dark:border-gray-600"
          />
        </label>
        <Button type="submit" variant="primary" className="w-48 justify-center self-center">
          {saves.length === 1 ? "Upload" : `Upload ${saves.length} saves`}
        </Button>
      </fieldset>
      {run && isUploading(run) ? <UploadProgress run={run} open={saves[saves.length - 1]} /> : null}
    </form>
  );
}

/** The place in a run of several saves, or the name of a save that is not the open one. */
function UploadProgress({ run, open }: { run: UploadRun; open: UploadSource }) {
  const { items, uploaded, status } = run;
  const { file } = items[uploaded] ?? items[items.length - 1];
  const isOpen = useIsOpen(file, open);
  if (items.length === 1) {
    return isOpen ? null : <p className="mt-3 text-center">{`Uploading ${file.name}`}</p>;
  }
  return (
    <div className="mt-3 flex items-center justify-center gap-3">
      <span role="status">{`${Math.min(uploaded + 1, items.length)} of ${items.length}`}</span>
      <Button disabled={status === "stopping"} onClick={stopUploads}>
        Stop
      </Button>
    </div>
  );
}
