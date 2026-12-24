const DOWNLOAD_ERROR = "DownloadError";

/** A file did not arrive, which says nothing about its contents. */
export class DownloadError extends Error {
  override name = DOWNLOAD_ERROR;
}

/** Matched by name, as comlink keeps only that of errors that pass through a worker. */
export function isDownloadError(error: unknown): boolean {
  return error instanceof Error && error.name === DOWNLOAD_ERROR;
}
