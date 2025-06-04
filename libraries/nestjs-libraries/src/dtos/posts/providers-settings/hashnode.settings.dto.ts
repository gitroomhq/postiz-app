import { z } from 'zod';

// Define MediaDto schema since it's referenced
const MediaDtoSchema = z.object({
  id: z.string(),
  path: z.string(),
});

export const HashnodeTagsSettingsSchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const HashnodeSettingsDtoSchema = z.object({
  title: z.string().min(6),
  subtitle: z.string().min(2).optional(),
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
  publication: z.string().optional(),
  tags: z.array(HashnodeTagsSettingsSchema).min(1),
});

export type HashnodeTagsSettings = z.infer<typeof HashnodeTagsSettingsSchema>;
export type HashnodeSettingsDto = z.infer<typeof HashnodeSettingsDtoSchema>;
