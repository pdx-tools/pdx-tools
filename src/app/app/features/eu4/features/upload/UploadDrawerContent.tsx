import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSideBarContainerRef } from "../../components/SideBarContainer";
import { Alert } from "@/components/Alert";
import { Button } from "@/components/Button";
import { Link } from "@/components/Link";
import { ProgressBar } from "@/components/ProgressBar";
import { steamLoginHref } from "@/components/layout/auth/SteamButton";
import { UploadFaq } from "./UploadFaq";
import { chooseUploads, useUploadableSaves } from "./hooks";
import type { UploadableSave } from "./hooks";
import { clearUploads, isUploading, startUploads, stopUploads, useUploads } from "./uploadQueue";
import type { UploadRun } from "./uploadQueue";
import { useSession } from "@/features/account";
import { formatLongDate } from "@/features/timeline/date";
import { formatMegabytes, pluralize } from "@/lib/format";
import { hasPermission } from "@/lib/auth";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { holdMap } from "../../campaignWatch";

/** The AAR that the player typed for each save, by its registry entry. It outlives the sheet. */
const aars = new Map<string, string>();

/** Focus what takes the place of a focused element, which leaves the focus nowhere. */
const takeLostFocus = (element: HTMLElement | null) => {
  if (document.activeElement === document.body) element?.focus();
};

export const UploadDrawerContent = () => {
  const sideBarContainerRef = useSideBarContainerRef();
  const session = useSession();
  const saves = useUploadableSaves();
  const open = saves.at(-1) ?? null;
  const run = useUploads((state) => state.run);
  // Another save would clear the choice.
  useEffect(holdMap, []);
  const ofOpen = run !== null && run.openId === open?.id;
  const ended = run !== null && !isUploading(run);
  // Saves that were not sent matter whatever save is open now.
  const report = ended && (ofOpen || run.uploaded < run.items.length) ? run : null;
  return (
    <div className="flex flex-col gap-3" ref={sideBarContainerRef}>
      {report && <UploadReport run={report} named={!ofOpen} />}

      {open !== null &&
        (hasPermission(session, "savefile:create") ? (
          <UploadForm key={open.id} saves={saves} report={ofOpen ? report : null} />
        ) : (
          <Button asChild variant="primary" className="w-48 justify-center self-center">
            <a href={steamLoginHref()}>Log in to upload</a>
          </Button>
        ))}
      {run !== null && isUploading(run) && <UploadProgress run={run} named={!ofOpen} />}

      <details>
        <summary>FAQ</summary>
        <UploadFaq />
      </details>
    </div>
  );
};

/** The upload of the save that the run was for, if the run sent it. */
const uploadOf = ({ items, uploaded, openId, latest }: UploadRun) =>
  items[uploaded - 1]?.id === openId ? (latest?.saveId ?? null) : null;

/** How the last run ended. The unsent saves of a run of another save, or of many, are named. */
function UploadReport({ run, named }: { run: UploadRun; named: boolean }) {
  const { items, uploaded, latest, error } = run;
  // The link would be to a save that is not on screen.
  const uploadId = named ? null : uploadOf(run);
  const single = items.length === 1;
  const unsent = [...new Set([items[uploaded], items.at(-1)].map((x) => x?.file.name))];
  const variant = error !== null ? "error" : single && latest?.existed ? "info" : "success";
  let text;
  if (uploaded < items.length) {
    const where = single ? "" : `Uploaded ${uploaded} of ${items.length} saves. `;
    const what = single && !named ? "" : `Not uploaded: ${unsent.join(" to ")}. `;
    text = where + what + (error === null ? "" : getErrorMessage(error));
  } else if (!single) {
    text = `Uploaded ${uploaded} saves.`;
  } else {
    text = latest?.existed ? "This save is already uploaded." : "Save successfully uploaded!";
  }
  return (
    <Alert
      ref={takeLostFocus}
      tabIndex={-1}
      className="px-4 py-2"
      variant={variant}
      onClose={clearUploads}
    >
      <Alert.Description>
        {`${text} `}
        {uploadId && (
          <Link className="font-bold" href={`/eu4/saves/${uploadId}`}>
            Permalink
          </Link>
        )}
      </Alert.Description>
    </Alert>
  );
}

/**
 * Upload the last of the saves, which is the open one and gets the AAR, and as
 * many of those before it as the player chooses, oldest first. What the server
 * has is left out. The form is locked while any run is going.
 */
function UploadForm({
  saves,
  report,
}: {
  saves: readonly UploadableSave[];
  /** The last run, if it was for the open save. */
  report: UploadRun | null;
}) {
  const queryClient = useQueryClient();
  const uploading = useUploads((state) => isUploading(state.run));
  const [earlier, setEarlier] = useState(0);
  const sent = report?.items.slice(0, report.uploaded).map((x) => x.id) ?? [];
  const { chosen, unsent } = chooseUploads(saves, earlier, sent);
  const open = chosen[chosen.length - 1];
  const openIsSent = !unsent.includes(open);
  const sentCount = chosen.length - unsent.length;

  const dates = [...new Set([chosen[0], open].map((x) => x.date && formatLongDate(x.date)))];
  const note = [
    unsent.length > 0 && formatMegabytes(unsent.reduce((sum, x) => sum + x.file.size, 0)),
    sentCount > 0 && (chosen.length === 1 ? "Already uploaded" : `${sentCount} already uploaded`),
  ].filter(Boolean);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(ev) => {
        ev.preventDefault();
        const items = unsent.map(({ id, file }) =>
          id === open.id ? { id, file, aar: aars.get(id) ?? "" } : { id, file },
        );
        void startUploads(open.id, items, queryClient);
      }}
    >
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
            disabled={uploading}
            onChange={(ev) => setEarlier(ev.currentTarget.valueAsNumber)}
            aria-valuetext={`${pluralize("save", chosen.length)}, ${dates.join(" to ")}`}
            className="block h-10 w-full cursor-pointer accent-sky-600"
          />
          <span className="block min-h-6 tabular-nums">
            {chosen.length > 1 && dates.join(" to ")}
          </span>
        </label>
      )}
      {!openIsSent && (
        <label>
          <div>
            {chosen.length > 1
              ? `AAR of ${dates[dates.length - 1]} (optional):`
              : "AAR (optional):"}
          </div>
          <textarea
            maxLength={5000}
            rows={8}
            defaultValue={aars.get(open.id)}
            onChange={(ev) => aars.set(open.id, ev.currentTarget.value)}
            readOnly={uploading}
            className="w-full border px-2 py-1 read-only:opacity-60 dark:border-gray-600"
          />
        </label>
      )}
      {!uploading && (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          {unsent.length > 0 && (
            <Button type="submit" variant="primary" className="w-48 justify-center">
              {chosen.length === 1 ? "Upload" : `Upload ${pluralize("save", unsent.length)}`}
            </Button>
          )}
          {(chosen.length > 1 || sentCount > 0) && !(sent.length > 0 && unsent.length === 0) && (
            <span>{note.join(", ")}</span>
          )}
          {chosen.length === 1 && open.uploadId !== null && !(report && uploadOf(report)) && (
            <Link href={`/eu4/saves/${open.uploadId}`}>Open</Link>
          )}
        </div>
      )}
    </form>
  );
}

/** How much of a run is sent. A run of another save than the open one is `named`. */
function UploadProgress({ run, named }: { run: UploadRun; named: boolean }) {
  const { items, uploaded, percent, status } = run;
  const { file } = items[items.length - 1];
  const single = items.length === 1;
  return (
    <div>
      {named && <p className="mb-1">{`Uploading ${file.name}`}</p>}
      <div className="flex items-center gap-3">
        <div
          ref={single ? takeLostFocus : undefined}
          tabIndex={-1}
          role="progressbar"
          aria-label="Upload"
          aria-valuenow={Math.round((uploaded * 100 + percent) / items.length)}
          aria-valuetext={
            single ? undefined : `${Math.min(uploaded + 1, items.length)} of ${items.length}`
          }
          className="grow bg-slate-200 outline-offset-2 dark:bg-slate-700"
        >
          <ProgressBar height={30} value={(uploaded * 100 + percent) / items.length} />
        </div>
        {!single && (
          // It keeps the focus while the last save is sent.
          <Button ref={takeLostFocus} onClick={stopUploads}>
            {status === "stopping" ? "Stopping" : "Stop"}
          </Button>
        )}
      </div>
    </div>
  );
}
