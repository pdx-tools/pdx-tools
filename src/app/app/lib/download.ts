import { fetchOk } from "./fetch";

const DOWNLOAD_ERROR = "DownloadError";

/** The connection dropped before a file arrived in full. */
export class DownloadError extends Error {
  override name = DOWNLOAD_ERROR;
}

/** Matched by name, as comlink keeps only that of errors that pass through a worker. */
export function isDownloadError(error: unknown): boolean {
  return error instanceof Error && error.name === DOWNLOAD_ERROR;
}

export type DownloadProgress = { received: number; total: number };

/**
 * Download a file in full. Progress is in bytes, and is not reported when the
 * server does not send the length of the file.
 */
export async function download(
  url: string,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<Blob> {
  try {
    const response = await fetchOk(url);
    const total = Number(response.headers.get("content-length"));
    if (!onProgress || !response.body || !total) return await response.blob();

    let received = 0;
    const counter = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        onProgress({ received, total });
        controller.enqueue(chunk);
      },
    });
    // The browser can keep a blob on disk, unlike chunks collected here.
    return await new Response(response.body.pipeThrough(counter)).blob();
  } catch (error) {
    // Browsers raise a TypeError when the network fails. An error response from
    // the server is another error, which `fetchOk` describes.
    if (error instanceof TypeError) throw new DownloadError(error.message, { cause: error });
    throw error;
  }
}
