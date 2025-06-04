import { z } from 'zod';

// Define MediaDto schema since it's referenced
const MediaDtoSchema = z.object({
  id: z.string(),
  path: z.string(),
});

export const YoutubeTagsSettingsSchema = z.object({
  value: z.string(),
  label: z.string(),
});

export const YoutubeSettingsDtoSchema = z.object({
  title: z.string().min(2),
  type: z.enum(['public', 'private', 'unlisted']),
  thumbnail: MediaDtoSchema.optional(),
  tags: z.array(YoutubeTagsSettingsSchema).optional(),
});

export type YoutubeTagsSettings = z.infer<typeof YoutubeTagsSettingsSchema>;
export type YoutubeSettingsDto = z.infer<typeof YoutubeSettingsDtoSchema>;
