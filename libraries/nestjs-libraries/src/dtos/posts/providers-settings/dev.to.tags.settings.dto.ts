import { z } from 'zod';

export const DevToTagsSettingsDtoSchema = z.object({
  value: z.number(),
  label: z.string(),
});

export type DevToTagsSettingsDto = z.infer<typeof DevToTagsSettingsDtoSchema>;
