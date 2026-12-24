// Every page with the site header loads this schema, and full zod is several
// times larger.
import { z } from "zod/mini";

export const updateReleaseFileSchema = z.object({
  headline: z.optional(z.string()),
  summary: z.optional(z.string()),
  learn_more_url: z.optional(z.string()),
  cta: z.optional(
    z.object({
      label: z.optional(z.string()),
      url: z.optional(z.string()),
    }),
  ),
  sections: z.object({
    improvements: z.optional(z.array(z.string())),
    fixes: z.optional(z.array(z.string())),
  }),
});
export type UpdateReleaseFile = z.infer<typeof updateReleaseFileSchema>;
export type UpdateSectionKey = keyof UpdateReleaseFile["sections"];

export type UpdateRelease = UpdateReleaseFile & {
  release_date: string;
};
