import { z } from 'zod';

export const MediumTagsSettingsSchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const MediumSettingsDtoSchema = z.object({
  title: z.string().min(2),
  subtitle: z.string().min(2),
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
  tags: z.array(MediumTagsSettingsSchema).max(4).optional(),
});

export type MediumTagsSettings = z.infer<typeof MediumTagsSettingsSchema>;
export type MediumSettingsDto = z.infer<typeof MediumSettingsDtoSchema>;
