import { extensionType } from "@/features/engine/engineStore";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { holdImport, importDir, newImportId, removeImport, sweepImports } from "./staging";

/**
 * A program on this computer opens the import page, offers saves and sends
 * each one the page asks for. The docs' API page describes the protocol to
 * programs; keep the two in step.
 */
const VERSION = 1;
const MAX_SAVES = 1000;
const SAVE_TIMEOUT_MS = 60_000;
const SAVE_NAME = /^[^/\\]{1,200}\.(eu4|eu5|ck3|hoi4|rome|v3)$/i;

export type OfferedSave = { name: string; size: number };

/** The messages this page sends to the program. */
type ToSender =
  | { type: "pdx-tools:ready"; version: number }
  | { type: "pdx-tools:request"; index: number }
  | { type: "pdx-tools:done" }
  | { type: "pdx-tools:cancelled" }
  | { type: "pdx-tools:failed"; reason: string };

export type ImportState =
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
export function parseOffer(data: Record<string, unknown>): OfferedSave[] | string {
  if (data.version !== VERSION) return `Unsupported protocol version: ${String(data.version)}`;
  const { saves } = data;
  if (!Array.isArray(saves) || saves.length === 0 || saves.length > MAX_SAVES) {
    return `Offer 1 to ${MAX_SAVES} saves`;
  }
  const offer: OfferedSave[] = [];
  for (const save of saves as unknown[]) {
    const { name, size } = (save ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || !SAVE_NAME.test(name))
      return `Not a save name: ${String(name)}`;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
      return `Not a save size: ${String(size)}`;
    }
    offer.push({ name, size });
  }
  // The viewer opens one save, and only EU4 and EU5 group several into a campaign.
  const games = new Set(offer.map((save) => extensionType(save.name)));
  if (games.size > 1) return "Offer saves of one game";
  const [game] = games;
  if (offer.length > 1 && game !== "eu4" && game !== "eu5") {
    return "Only EU4 and EU5 saves can be offered together";
  }
  return offer;
}

/** Talk to the program that opened this page. Returns how to stop listening. */
export function connect(sender: Window, update: (state: ImportState) => void) {
  let origin: string | null = null;
  let saves: OfferedSave[] = [];
  let pending: { index: number; resolve: (save: Blob) => void } | null = null;
  const send = (message: ToSender) => sender.postMessage(message, origin!);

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
      // Safari before 26 has private files but cannot stream into them.
      if (!("createWritable" in (globalThis.FileSystemFileHandle?.prototype ?? {}))) {
        return fail("This browser cannot keep the saves. Update it, or drag the saves instead");
      }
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
      // An estimate, so a large offer fails before it copies rather than midway.
      const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
      if (quota - usage < saves.reduce((sum, save) => sum + save.size, 0)) {
        throw new Error("This browser does not have the space for them");
      }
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
  // A player who only ever arrives here needs the space of earlier imports.
  sweepImports().catch(captureException);
  sender.postMessage({ type: "pdx-tools:ready", version: VERSION } satisfies ToSender, "*");
  return () => window.removeEventListener("message", onMessage);
}
