import { z } from "zod";

export type UploadType = "zip" | "zstd";
export function deduceUploadType(type: string): UploadType | null {
  if (type.toLowerCase() === "application/zip") {
    return "zip";
  } else if (type.toLowerCase() === "application/zstd") {
    return "zstd";
  } else {
    return null;
  }
}

export function uploadContentType(upload: UploadType): string {
  switch (upload) {
    case "zip":
      return "application/zip";
    case "zstd":
      return "application/zstd";
  }
}

// https://github.com/sindresorhus/filename-reserved-regex/blob/main/index.js
const filename = () =>
  z
    .string()
    .max(255)
    // eslint-disable-next-line no-control-regex
    .refine((path) => !/[<>:"/\\|?*\u0000-\u001F]/g.test(path), {
      message: "invalid file path characters",
    });

const contentType = () =>
  z.string().transform((val, ctx) => {
    const deduced = deduceUploadType(val);
    if (deduced === null) {
      ctx.addIssue({
        code: "custom",
        message: "Unrecognized upload type",
      });

      return z.NEVER;
    } else {
      return deduced;
    }
  });

export const headerMetadata = z
  .object({
    "pdx-tools-filename": filename().optional(),
    "rakaly-filename": filename().optional(),
    "content-type": contentType(),
  })
  .transform((val, ctx) => {
    const filename = val["pdx-tools-filename"] ?? val["rakaly-filename"];
    if (!filename) {
      ctx.addIssue({
        code: "custom",
        message: "must provide filename",
      });

      return z.NEVER;
    }

    return {
      aar: "",
      filename,
      uploadType: val["content-type"],
    };
  });

/** The details of a save that its owner writes, at upload or in a later edit */
const saveDetails = z.object({
  aar: z.string().max(5000),
  filename: filename(),
});

export const uploadMetadata = saveDetails
  .extend({
    aar: saveDetails.shape.aar.nullish().transform((x) => x ?? ""),
    content_type: contentType(),
  })
  .transform(({ content_type, ...rest }) => ({
    ...rest,
    uploadType: content_type,
  }));

export type UploadMetadaInput = z.input<typeof uploadMetadata>;
export type UploadMetadata = z.infer<typeof uploadMetadata>;

/** An edit to an uploaded save. An absent field keeps its value, and a null AAR removes it. */
export const savePatch = saveDetails.partial().extend({
  aar: saveDetails.shape.aar.nullish(),
  leaderboard_qualified: z.boolean().optional(),
});

export type SavePatchInput = z.input<typeof savePatch>;

/**
 * Metadata for an EU5 upload, carried in request headers so that the body is
 * the bare save and can be streamed. The filename is percent-encoded because
 * header values cannot hold characters outside ISO-8859-1.
 */
export const eu5HeaderMetadata = z
  .object({
    "pdx-tools-filename": z
      .string()
      .transform((value, ctx) => {
        try {
          return decodeURIComponent(value);
        } catch {
          ctx.addIssue({ code: "custom", message: "invalid filename encoding" });
          return z.NEVER;
        }
      })
      .pipe(
        filename().refine((value) => value.toLowerCase().endsWith(".eu5"), {
          message: "EU5 uploads must use the .eu5 extension",
        }),
      ),
    "content-type": contentType(),
  })
  .transform((val) => ({ filename: val["pdx-tools-filename"], uploadType: val["content-type"] }));

export type Eu5HeaderMetadata = z.infer<typeof eu5HeaderMetadata>;

export interface SavePostResponse {
  save_id: string;
}

/** The error response to an upload of a save that is already uploaded */
export function saveExists(saveId: string) {
  return { name: "SaveExistsError", msg: "save already exists", save_id: saveId } as const;
}

export type SaveExistsResponse = ReturnType<typeof saveExists>;

/**
 * The most entries in one request to the admin reprocess endpoint, so that
 * one request carries a whole reprocess: more than twice the EU4 saves of
 * 2026. The Worker's 128 MB of memory sets the limit. A full file of this
 * many takes about 60 MB while the endpoint parses and validates it.
 */
export const REPROCESS_MAX_ENTRIES = 20_000;

export interface ReprocessResponse {
  updated: number;
  unchanged: number;
  notFound: string[];
}
