import { z } from 'zod';

export const DiscordDtoSchema = z.object({
  channel: z.string().min(1),
});

export type DiscordDto = z.infer<typeof DiscordDtoSchema>;
