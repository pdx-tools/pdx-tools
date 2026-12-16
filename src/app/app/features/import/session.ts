import { extensionType } from "@/features/engine/engineStore";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { holdImport, importDir, newImportId, removeImport } from "./staging";

/**
 * A program on this computer opens the import page with its port and a token.
 * When the player accepts, the page opens the program's page in a small
 * window, which offers saves and sends each one the import page asks for. The
 * docs' API page describes the protocol to programs; keep the two in step.
 */
const VERSION = 1;
const MAX_SAVES = 1000;
const OFFER_TIMEOUT_MS = 10_000;
const SAVE_TIMEOUT_MS = 60_000;
const SAVE_NAME = /^[^/\\]{1,200}\.(eu4|eu5|ck3|hoi4|rome|v3)$/i;
const TOKEN = /^[\w-]{16,128}$/;

export type Launch = { port: number; token: string };

export type OfferedSave = { name: string; size: number };

/** The messages this page sends to the program. */
type ToSender =
  | { type: "pdx-tools:request"; index: number }
  | { type: "pdx-tools:done" }
  | { type: "pdx-tools:failed"; reason: string };

export type ImportState =
  | { kind: "ready" }
  | { kind: "blocked" }
  | { kind: "connecting" }
  | { kind: "copying"; saves: OfferedSave[]; copied: number }
  | { kind: "failed"; reason: string };

/**
 * The program's port and token. Anyone can link here, so the fragment names
 * nothing but a port on this computer and a path token.
 */
export function parseLaunch(hash: string): Launch | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const port = params.get("port") ?? "";
  const token = params.get("token") ?? "";
  const number = Number(port);
  // From 1024: origins leave out port 80, and system services use the ports below.
  if (!/^\d{4,5}$/.test(port) || number < 1024 || number > 65535 || !TOKEN.test(token)) return null;
  return { port: number, token };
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

/**
 * Open the program's page and copy the saves it sends. Call it from a click:
 * browsers open windows only for one. Returns how to stop listening.
 */
export function start({ port, token }: Launch, update: (state: ImportState) => void) {
  // Safari before 26 has private files but cannot stream into them.
  if (!("createWritable" in (globalThis.FileSystemFileHandle?.prototype ?? {}))) {
    update({
      kind: "failed",
      reason: "This browser cannot keep the saves. Update it, or drag the saves instead",
    });
    return () => {};
  }
  const origin = `http://127.0.0.1:${port}`;
  const sender = window.open(`${origin}/${token}/`, "_blank", "popup,width=480,height=320");
  if (sender === null) {
    update({ kind: "blocked" });
    return () => {};
  }
  update({ kind: "connecting" });
  return connect(sender, origin, update);
}

function connect(sender: Window, origin: string, update: (state: ImportState) => void) {
  let offered = false;
  let finished = false;
  let pending: {
    index: number;
    resolve: (save: Blob) => void;
    reject: (error: Error) => void;
  } | null = null;
  const send = (message: ToSender) => sender.postMessage(message, origin);

  const offerTimeout = setTimeout(
    () => fail("The program did not answer. Open the saves from it again"),
    OFFER_TIMEOUT_MS,
  );
  const closedCheck = setInterval(() => {
    if (sender.closed) fail("The window sending the saves closed");
  }, 500);

  function stop() {
    window.removeEventListener("message", onMessage);
    clearTimeout(offerTimeout);
    clearInterval(closedCheck);
  }

  /** End the session unless it has ended, and tell the program why. */
  function end(reason: string) {
    if (finished) return false;
    finished = true;
    stop();
    pending?.reject(new Error(reason));
    send({ type: "pdx-tools:failed", reason });
    sender.close();
    return true;
  }

  function fail(reason: string) {
    if (end(reason)) update({ kind: "failed", reason });
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== sender || event.origin !== origin) return;
    const data = (event.data ?? {}) as Record<string, unknown>;
    if (data.type === "pdx-tools:offer" && !offered) {
      offered = true;
      clearTimeout(offerTimeout);
      const offer = parseOffer(data);
      if (typeof offer === "string") return fail(offer);
      void copy(offer);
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
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      };
      send({ type: "pdx-tools:request", index });
    });

  async function copy(saves: OfferedSave[]) {
    const id = newImportId();
    update({ kind: "copying", saves, copied: 0 });
    // A failure or the page leaving ends the session while the copy waits.
    const go = <T>(value: T) => {
      if (finished) throw new Error("Stopped");
      return value;
    };
    try {
      // An estimate, so a large offer fails before it copies rather than midway.
      const { quota = Infinity, usage = 0 } = go(await navigator.storage.estimate());
      if (quota - usage < saves.reduce((sum, save) => sum + save.size, 0)) {
        throw new Error("This browser does not have the space for them");
      }
      // Before the folder exists, so no sweep takes it for abandoned.
      go(await holdImport(id));
      const dir = go(await importDir(id, true));
      for (const [index, { name, size }] of saves.entries()) {
        const save = await receive(index);
        if (save.size !== size) {
          throw new Error(`${name} is ${save.size} bytes, not the ${size} offered`);
        }
        const slot = await dir.getDirectoryHandle(String(index), { create: true });
        const file = await slot.getFileHandle(name, { create: true });
        go(await save.stream().pipeTo(await file.createWritable()));
        update({ kind: "copying", saves, copied: index + 1 });
      }
    } catch (error) {
      await removeImport(id).catch(() => {});
      return fail(getErrorMessage(error));
    }
    finished = true;
    stop();
    send({ type: "pdx-tools:done" });
    // A full load, so the viewer is cross-origin isolated again.
    window.location.replace(`/#import=${id}`);
  }

  window.addEventListener("message", onMessage);
  return () => void end("The player left PDX Tools");
}
