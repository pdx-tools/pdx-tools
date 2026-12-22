export type AdmissionLimits = {
  /** The limit for the resident data of the session. */
  residentBytes: number;
  /** The limit for active parsers and resident data together. */
  parserBytes: number;
};

/** The error name when an import starts while another import runs. */
export const IMPORT_BUSY_ERROR = "AnalysisImportBusy";

/**
 * The right to change resident data. One import in the tab has it. Release it
 * when all parses and appends of the import have settled.
 */
export type ImportLease = {
  /** False after the release. */
  active: () => boolean;
  /** The resident limit of the session that this import adds to. */
  residentLimit: () => number;
  fits: AnalysisAdmission["fits"];
  parser: AnalysisAdmission["parser"];
  release: () => void;
};

/**
 * The memory admission for all campaign analysis in the tab, for all games, and
 * for the first read of EU4 saves.
 *
 * Only one import runs at a time. That import gets a lease, and its session
 * checks the resident limit of the lease when it appends. The tab keeps one
 * session: a session that starts releases the others. The session reports
 * the bytes that it keeps after an append, a clear, a release or a worker loss.
 */
export class AnalysisAdmission {
  /** The session that keeps resident data, and its bytes. */
  private resident: { session: string; bytes: number } | null = null;
  private lease: ImportLease | undefined;
  private waiting: (() => void)[] = [];
  /** The memory of the parsers that run, in bytes. */
  private parsing = 0;
  private parsersWaiting: { bytes: number; start: (release: () => void) => void }[] = [];

  constructor(readonly limits: AdmissionLimits) {}

  /**
   * Set the memory that a session keeps, after an append, a clear or a
   * worker loss. Zero from a session that keeps nothing changes nothing.
   */
  setResident(session: string, bufferBytes: number) {
    if (bufferBytes > 0) this.resident = { session, bytes: bufferBytes };
    else if (this.resident?.session === session) this.resident = null;
    this.startParsers();
  }

  residentBytes() {
    return this.resident?.bytes ?? 0;
  }

  /** True when another parser fits next to those that run and the resident data. */
  fits(bytes: number): boolean {
    return this.parsing + bytes + this.residentBytes() <= this.limits.parserBytes;
  }

  /**
   * Take memory for a parser, after the calls before this one. One parser can
   * always run. Call the result when the parser ended.
   */
  parser(bytes: number): Promise<() => void> {
    return new Promise((start) => {
      this.parsersWaiting.push({ bytes, start });
      this.startParsers();
    });
  }

  private startParsers() {
    for (let next = this.parsersWaiting[0]; next; next = this.parsersWaiting[0]) {
      const { bytes, start } = next;
      if (this.parsing > 0 && !this.fits(bytes)) return;
      this.parsersWaiting.shift();
      this.parsing += bytes;
      start(() => {
        this.parsing -= bytes;
        this.startParsers();
      });
    }
  }

  /** Start an import. Throws if another import runs. */
  acquireImport(): ImportLease {
    if (this.lease) {
      const error = Error("An analysis is already running.");
      error.name = IMPORT_BUSY_ERROR;
      throw error;
    }
    let active = true;
    const lease: ImportLease = {
      active: () => active,
      residentLimit: () => this.limits.residentBytes,
      fits: (bytes) => this.fits(bytes),
      parser: (bytes) => this.parser(bytes),
      release: () => {
        if (!active) return;
        active = false;
        this.lease = undefined;
        const waiting = this.waiting;
        this.waiting = [];
        for (const resolve of waiting) resolve();
      },
    };
    return (this.lease = lease);
  }

  /** Resolves when no import runs. */
  idle(): Promise<void> {
    if (!this.lease) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }
}

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/**
 * The limit for resident buffers: a quarter of the device memory, from
 * 256 MiB to 1.5 GiB. The browser reports at most 8 GiB.
 */
export function residentMemoryLimit(deviceMemoryGiB = 4) {
  return Math.min(1536, Math.max(256, (deviceMemoryGiB * 1024) / 4)) * MiB;
}

/** About two thirds of the device memory, less 512 MiB for the page. */
export function parserMemoryLimit(deviceMemoryGiB = 4) {
  return Math.max(0, Math.floor(deviceMemoryGiB * 0.65 * GiB - 512 * MiB));
}

let shared: AnalysisAdmission | undefined;

/**
 * The admission for this tab. Device memory is a hint. Without it, use the
 * limits of a 4 GiB device.
 */
export function analysisAdmission() {
  const memory = (globalThis.navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (shared ??= new AnalysisAdmission({
    residentBytes: residentMemoryLimit(memory),
    parserBytes: parserMemoryLimit(memory),
  }));
}
