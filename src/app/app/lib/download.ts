import { DownloadError } from "./downloadError";
import { fetchOk } from "./fetch";
import { getErrorMessage } from "./getErrorMessage";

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
    throw new DownloadError(getErrorMessage(error), { cause: error });
  }
}
