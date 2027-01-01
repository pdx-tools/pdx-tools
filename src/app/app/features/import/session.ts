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
  // The viewer opens one save, and only these games group several into a campaign.
  const games = new Set(offer.map((save) => extensionType(save.name)));
  if (games.size > 1) return "Offer saves of one game";
  const [game] = games;
  if (offer.length > 1 && game !== "eu4" && game !== "eu5" && game !== "hoi4" && game !== "vic3") {
    return "Only EU4, EU5, HOI4 and Vic3 saves can be offered together";
  }
  return offer;
}

/**
 * Open the program's page and copy the saves it sends. Call it from a click:
 * browsers open windows only for one. Returns how to stop the copy.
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
  const controller = new AbortController();
  void transfer(sender, origin, update, controller);
  return () => controller.abort(new Error("The player left PDX Tools"));
}

type Message = Record<string, unknown>;
type OfferMessage = Message & { type: "pdx-tools:offer" };
type SaveMessage = { type: "pdx-tools:save"; index: number; save: Blob };

const isOffer = (data: Message): data is OfferMessage => data.type === "pdx-tools:offer";
const isSave =
  (index: number) =>
  (data: Message): data is SaveMessage =>
    data.type === "pdx-tools:save" && data.index === index && data.save instanceof Blob;

/** Messages to and from the program's window, until `signal` aborts. */
function channel(sender: Window, origin: string, signal: AbortSignal) {
  /** The first message `accept` takes, or an error with `timeout` after `ms`. */
  function next<T extends Message>(
    accept: (data: Message) => data is T,
    ms: number,
    timeout: string,
  ) {
    return new Promise<T>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        signal.removeEventListener("abort", onAbort);
      };
      const timer = setTimeout(() => {
        settle();
        reject(new Error(timeout));
      }, ms);
      const onAbort = () => {
        settle();
        reject(signal.reason);
      };
      const onMessage = (event: MessageEvent) => {
        if (event.source !== sender || event.origin !== origin) return;
        const data = (event.data ?? {}) as Message;
        if (!accept(data)) return;
        settle();
        resolve(data);
      };
      if (signal.aborted) return onAbort();
      window.addEventListener("message", onMessage);
      signal.addEventListener("abort", onAbort);
    });
  }

  return { next, send: (message: ToSender) => sender.postMessage(message, origin) };
}

async function transfer(
  sender: Window,
  origin: string,
  update: (state: ImportState) => void,
  controller: AbortController,
) {
  const { signal } = controller;
  const program = channel(sender, origin, signal);
  const closed = setInterval(() => {
    if (sender.closed) controller.abort(new Error("The window sending the saves closed"));
  }, 500);
  const id = newImportId();
  try {
    const offer = parseOffer(
      await program.next(
        isOffer,
        OFFER_TIMEOUT_MS,
        "The program did not answer. Open the saves from it again",
      ),
    );
    if (typeof offer === "string") throw new Error(offer);
    update({ kind: "copying", saves: offer, copied: 0 });
    // An estimate, so a large offer fails before it copies rather than midway.
    const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
    if (quota - usage < offer.reduce((sum, save) => sum + save.size, 0)) {
      throw new Error("This browser does not have the space for them");
    }
    // Before the folder exists, so no sweep takes it for abandoned.
    await holdImport(id);
    const dir = await importDir(id, true);
    for (const [index, { name, size }] of offer.entries()) {
      // Listen before asking, so no reply is missed.
      const reply = program.next(
        isSave(index),
        SAVE_TIMEOUT_MS,
        "The program stopped sending saves",
      );
      program.send({ type: "pdx-tools:request", index });
      const { save } = await reply;
      if (save.size !== size) {
        throw new Error(`${name} is ${save.size} bytes, not the ${size} offered`);
      }
      const slot = await dir.getDirectoryHandle(String(index), { create: true });
      const file = await slot.getFileHandle(name, { create: true });
      signal.throwIfAborted();
      await save.stream().pipeTo(await file.createWritable(), { signal });
      update({ kind: "copying", saves: offer, copied: index + 1 });
    }
    signal.throwIfAborted();
    clearInterval(closed);
    program.send({ type: "pdx-tools:done" });
    // A full load, so the viewer is cross-origin isolated again.
    window.location.replace(`/#import=${id}`);
  } catch (error) {
    clearInterval(closed);
    const reason = getErrorMessage(signal.aborted ? signal.reason : error);
    await removeImport(id).catch(() => {});
    program.send({ type: "pdx-tools:failed", reason });
    sender.close();
    update({ kind: "failed", reason });
  }
}
