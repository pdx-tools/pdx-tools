import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSideBarContainerRef } from "../../components/SideBarContainer";
import { Alert } from "@/components/Alert";
import { Button } from "@/components/Button";
import { Link } from "@/components/Link";
import { steamLoginHref } from "@/components/layout/auth/SteamButton";
import { UploadFaq } from "./UploadFaq";
import { useUploadableSaves } from "./hooks";
import type { UploadableSave } from "./hooks";
import { isUploading, startUploads, stopUploads, useUploads } from "./uploadQueue";
import type { UploadRun } from "./uploadQueue";
import { useSession } from "@/features/account";
import { formatLongDate } from "@/features/timeline/date";
import { formatMegabytes, pluralize } from "@/lib/format";
import { hasPermission } from "@/lib/auth";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { useHoldMap } from "../../campaignWatch";
import { useEu4SaveKey } from "../../store";

export const UploadDrawerContent = () => {
  const sideBarContainerRef = useSideBarContainerRef();
  const session = useSession();
  const saves = useUploadableSaves();
  const save = saves.at(-1)?.file ?? null;
  const saveKey = useEu4SaveKey();
  const run = useUploads((state) => state.run);
  // Another save would clear the AAR and the choice.
  useHoldMap();
  return (
    <div className="flex flex-col gap-3" ref={sideBarContainerRef}>
      {run?.status === "ended" ? <UploadReport run={run} open={save} /> : null}

      {save === null ? (
        run && isUploading(run) && <UploadProgress run={run} open={save} />
      ) : hasPermission(session, "savefile:create") ? (
        <UploadForm key={saveKey} saves={saves} />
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

/** How the last run ended. It names its save, unless that is the open one. */
function UploadReport({ run, open }: { run: UploadRun; open: File | null }) {
  const { items, uploaded, latest, error } = run;
  const { file } = items[items.length - 1];
  const isOpen = file === open;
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
 * Upload the last of the saves, which is the open one and gets the AAR, and as
 * many of those before it as the player chooses, oldest first. What the server
 * has is left out. The form is locked while any run is going.
 */
function UploadForm({ saves }: { saves: readonly UploadableSave[] }) {
  const queryClient = useQueryClient();
  const run = useUploads((state) => state.run);
  const [earlier, setEarlier] = useState(0);
  const chosen = saves.slice(Math.max(0, saves.length - 1 - earlier));
  const open = chosen[chosen.length - 1];
  const unsent = chosen.filter((x) => x.uploadId === null);
  const sentCount = chosen.length - unsent.length;

  const dates = [...new Set([chosen[0], open].map((x) => x.date && formatLongDate(x.date)))];
  const note = [
    unsent.length > 0 && formatMegabytes(unsent.reduce((sum, x) => sum + x.file.size, 0)),
    sentCount > 0 && (chosen.length === 1 ? "Already uploaded" : `${sentCount} already uploaded`),
  ].filter(Boolean);
  return (
    <form
      onSubmit={(ev) => {
        ev.preventDefault();
        const aar = new FormData(ev.currentTarget).get("aar") as string;
        const items = unsent.map((x) => (x === open ? { file: x.file, aar } : { file: x.file }));
        void startUploads(items, queryClient);
      }}
    >
      <fieldset disabled={isUploading(run)} className="flex flex-col gap-3">
        {saves.length > 1 && (
          <label>
            <span className="sr-only">Saves to upload</span>
            {/* The open save is at the right end, and the filled part is what is chosen. */}
            <input
              type="range"
              dir="rtl"
              min={0}
              max={saves.length - 1}
              value={chosen.length - 1}
              onChange={(ev) => setEarlier(ev.currentTarget.valueAsNumber)}
              aria-valuetext={`${pluralize("save", chosen.length)}, ${dates.join(" to ")}`}
              className="block h-10 w-full cursor-pointer accent-sky-600"
            />
            <span className="flex justify-between gap-4 tabular-nums">
              <span>{dates.join(" to ")}</span>
              <span>{pluralize("save", chosen.length)}</span>
            </span>
          </label>
        )}
        {open.uploadId === null && (
          <label>
            <div>
              {chosen.length > 1
                ? `AAR of ${dates[dates.length - 1]} (optional):`
                : "AAR (optional):"}
            </div>
            <textarea
              maxLength={5000}
              name="aar"
              rows={8}
              className="w-full border px-2 py-1 dark:border-gray-600"
            />
          </label>
        )}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          {unsent.length > 0 && (
            <Button type="submit" variant="primary" className="w-48 justify-center">
              {chosen.length === 1 ? "Upload" : `Upload ${pluralize("save", unsent.length)}`}
            </Button>
          )}
          {(chosen.length > 1 || sentCount > 0) && <span>{note.join(", ")}</span>}
          {open.uploadId !== null && open.uploadId !== run?.latest?.saveId && (
            <Link href={`/eu4/saves/${open.uploadId}`}>Open</Link>
          )}
        </div>
      </fieldset>
      {run && isUploading(run) ? <UploadProgress run={run} open={open.file} /> : null}
    </form>
  );
}

/** The place in a run of several saves, or the name of a save that is not the open one. */
function UploadProgress({ run, open }: { run: UploadRun; open: File | null }) {
  const { items, uploaded, status } = run;
  const { file } = items[uploaded] ?? items[items.length - 1];
  const isOpen = file === open;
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
