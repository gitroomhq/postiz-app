import { z } from 'zod';

export const LemmySettingsDtoInnerSchema = z.object({
  subreddit: z.string().min(2),
  id: z.string(),
  title: z.string().min(2),
  url: z.string().url().optional(),
});

export const LemmySettingsValueDtoSchema = z.object({
  value: LemmySettingsDtoInnerSchema,
});

export const LemmySettingsDtoSchema = z.object({
  subreddit: z.array(LemmySettingsValueDtoSchema).min(1),
});

export type LemmySettingsDtoInner = z.infer<typeof LemmySettingsDtoInnerSchema>;
export type LemmySettingsValueDto = z.infer<typeof LemmySettingsValueDtoSchema>;
export type LemmySettingsDto = z.infer<typeof LemmySettingsDtoSchema>;
