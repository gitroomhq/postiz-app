import { z } from 'zod';

// Define MediaDto schema since it's referenced
const MediaDtoSchema = z.object({
  id: z.string(),
  path: z.string(),
});

// Import the DevToTagsSettingsDto schema
export const DevToTagsSettingsDtoSchema = z.object({
  value: z.number(),
  label: z.string(),
});

export const DevToSettingsDtoSchema = z.object({
  title: z.string().min(2),
  main_image: MediaDtoSchema.optional(),
  canonical: z.string().refine(
    (val) => {
      if (!val) return true;
      if (val.indexOf('(post:') !== -1) return true;
      const urlRegex = /^(|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|www\.[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9]+\.[^\s]{2,}|www\.[a-zA-Z0-9]+\.[^\s]{2,})$/;
      return urlRegex.test(val);
    },
    { message: 'Invalid URL' }
  ).optional(),
  organization: z.string().optional(),
  tags: z.array(DevToTagsSettingsDtoSchema).max(4).optional(),
});

export type DevToTagsSettingsDto = z.infer<typeof DevToTagsSettingsDtoSchema>;
export type DevToSettingsDto = z.infer<typeof DevToSettingsDtoSchema>;
