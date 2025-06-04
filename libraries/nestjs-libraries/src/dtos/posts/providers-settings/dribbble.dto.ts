import { z } from 'zod';

export const DribbleDtoSchema = z.object({
  title: z.string().min(1, { message: 'Title is required' }),
  team: z.string().url().optional(),
});

export type DribbbleDto = z.infer<typeof DribbleDtoSchema>;
