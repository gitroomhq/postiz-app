import { z } from 'zod';

export const SlackDtoSchema = z.object({
  channel: z.string().min(1),
});

export type SlackDto = z.infer<typeof SlackDtoSchema>;
