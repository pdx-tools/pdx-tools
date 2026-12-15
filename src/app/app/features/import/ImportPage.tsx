import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { extensionType } from "@/features/engine/engineStore";
import { formatFloat, pluralize } from "@/lib/format";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { holdImport, importDir, newImportId, removeImport } from "./staging";

/**
 * A program on this computer opens this page, offers saves and sends each one
 * the page asks for. The protocol is documented in the docs' API page.
 */
const VERSION = 1;
const MAX_SAVES = 1000;
const SAVE_TIMEOUT_MS = 60_000;
const SAVE_NAME = /^[^/\\]{1,200}\.(eu4|eu5|ck3|hoi4|rome|v3)$/i;

type OfferedSave = { name: string; size: number };

type State =
  | { kind: "waiting" }
  | { kind: "offered"; saves: OfferedSave[]; open: () => void; cancel: () => void }
  | { kind: "copying"; saves: OfferedSave[]; copied: number }
  | { kind: "cancelled" }
  | { kind: "failed"; reason: string };

/** Only programs on this computer may hand over saves. */
function isLoopback(origin: string) {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

/** The offered saves, or why the offer is refused. */
function parseOffer(data: Record<string, unknown>): OfferedSave[] | string {
  if (data.version !== VERSION) return `Unsupported protocol version: ${String(data.version)}`;
  const saves = data.saves;
  if (!Array.isArray(saves) || saves.length === 0 || saves.length > MAX_SAVES) {
    return `Offer 1 to ${MAX_SAVES} saves`;
  }
  for (const save of saves as Partial<OfferedSave>[]) {
    if (typeof save?.name !== "string" || !SAVE_NAME.test(save.name)) {
      return `Not a save name: ${String(save?.name)}`;
    }
    if (!Number.isSafeInteger(save.size) || save.size! < 0) {
      return `Not a save size: ${String(save.size)}`;
    }
  }
  // The viewer opens one save, and only EU4 and EU5 group several into a campaign.
  const games = new Set((saves as OfferedSave[]).map((save) => extensionType(save.name)));
  if (games.size > 1) return "Offer saves of one game";
  const [game] = games;
  if (saves.length > 1 && game !== "eu4" && game !== "eu5") {
    return "Only EU4 and EU5 saves can be offered together";
  }
  return (saves as OfferedSave[]).map(({ name, size }) => ({ name, size }));
}

/** Talk to the program that opened this page. */
function connect(sender: Window, update: (state: State) => void) {
  let origin: string | null = null;
  let saves: OfferedSave[] = [];
  let pending: { index: number; resolve: (save: Blob) => void } | null = null;
  const send = (message: object) => sender.postMessage(message, origin!);

  const fail = (reason: string) => {
    send({ type: "pdx-tools:failed", reason });
    update({ kind: "failed", reason });
  };

  function onMessage(event: MessageEvent) {
    if (event.source !== sender || !isLoopback(event.origin)) return;
    if (origin !== null && event.origin !== origin) return;
    const data = (event.data ?? {}) as Record<string, unknown>;
    if (data.type === "pdx-tools:offer" && origin === null) {
      origin = event.origin;
      const offer = parseOffer(data);
      if (typeof offer === "string") return fail(offer);
      saves = offer;
      update({ kind: "offered", saves, open: () => void accept(), cancel: decline });
    } else if (
      data.type === "pdx-tools:save" &&
      pending !== null &&
      data.index === pending.index &&
      data.save instanceof Blob
    ) {
      pending.resolve(data.save);
      pending = null;
    }
  }

  const receive = (index: number) =>
    new Promise<Blob>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("The program stopped sending saves")),
        SAVE_TIMEOUT_MS,
      );
      pending = {
        index,
        resolve: (save) => {
          clearTimeout(timeout);
          resolve(save);
        },
      };
      send({ type: "pdx-tools:request", index });
    });

  let accepted = false;
  async function accept() {
    // A second click before the page renders the copy must not copy again.
    if (accepted) return;
    accepted = true;
    const id = newImportId();
    update({ kind: "copying", saves, copied: 0 });
    try {
      // Before the folder exists, so no sweep takes it for abandoned.
      await holdImport(id);
      const dir = await importDir(id, true);
      for (const [index, { name, size }] of saves.entries()) {
        const save = await receive(index);
        if (save.size !== size) {
          throw new Error(`${name} is ${save.size} bytes, not the ${size} offered`);
        }
        const slot = await dir.getDirectoryHandle(String(index), { create: true });
        const file = await slot.getFileHandle(name, { create: true });
        await save.stream().pipeTo(await file.createWritable());
        update({ kind: "copying", saves, copied: index + 1 });
      }
    } catch (error) {
      await removeImport(id).catch(() => {});
      return fail(getErrorMessage(error));
    }
    send({ type: "pdx-tools:done" });
    // A full load, so the viewer is cross-origin isolated again.
    window.location.replace(`/#import=${id}`);
  }

  function decline() {
    send({ type: "pdx-tools:cancelled" });
    update({ kind: "cancelled" });
    window.close();
  }

  window.addEventListener("message", onMessage);
  sender.postMessage({ type: "pdx-tools:ready", version: VERSION }, "*");
  return () => window.removeEventListener("message", onMessage);
}

const megabytes = (bytes: number) => `${formatFloat(bytes / 1e6, 1)} MB`;

const noSubscription = () => () => {};

export function ImportPage() {
  const [state, setState] = useState<State>({ kind: "waiting" });
  const hasSender = useSyncExternalStore(
    noSubscription,
    () => window.opener !== null,
    () => true,
  );

  useEffect(() => {
    // Hydration renders with the server's guess, so read the opener here.
    const sender = window.opener as Window | null;
    if (!hasSender || sender === null) return;
    return connect(sender, setState);
  }, [hasSender]);

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <Card className="flex w-full max-w-lg flex-col gap-4 p-6">
        {hasSender ? body(state) : <NoSender />}
      </Card>
    </main>
  );
}

// Plain links: the viewer needs a full page load to be cross-origin isolated.
const home = (
  <a className="underline" href="/">
    PDX Tools
  </a>
);

const NoSender = () => (
  <p>This page receives saves from a program on your computer. To open a save, go to {home}.</p>
);

function body(state: State) {
  switch (state.kind) {
    case "waiting":
      return <p>Waiting for the program…</p>;
    case "offered": {
      const total = state.saves.reduce((sum, save) => sum + save.size, 0);
      const count = pluralize("save", state.saves.length);
      return (
        <>
          <h1 className="text-xl font-semibold">Open {count} from a program on this computer?</h1>
          <ul className="max-h-64 overflow-y-auto">
            {state.saves.map((save, index) => (
              <li key={index} className="flex justify-between gap-4">
                <span className="truncate">{save.name}</span>
                <span className="shrink-0 tabular-nums">{megabytes(save.size)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {state.saves.length > 1 ? `${megabytes(total)} in all. ` : ""}PDX Tools copies them into
            this browser and removes the copy on a later visit, once you have closed them.
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={state.cancel}>Cancel</Button>
            <Button variant="primary" onClick={state.open}>
              Open
            </Button>
          </div>
        </>
      );
    }
    case "copying":
      return (
        <p role="status">
          Copying {Math.min(state.copied + 1, state.saves.length)} of {state.saves.length}…
        </p>
      );
    case "cancelled":
      return <p>Cancelled. You can close this tab.</p>;
    case "failed":
      return (
        <div role="alert">
          <p>Unable to open the saves: {state.reason}</p>
          <p>You can also drag saves onto {home}.</p>
        </div>
      );
  }
}
