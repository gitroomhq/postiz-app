import { z } from 'zod';

export const PinterestSettingsDtoSchema = z.object({
  title: z.string().optional(),
  link: z.string().url().optional(),
  dominant_color: z.string().optional(),
  board: z.string().min(1, { message: 'Board is required' }),
});

export type PinterestSettingsDto = z.infer<typeof PinterestSettingsDtoSchema>;
