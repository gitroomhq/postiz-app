import { z } from 'zod';

export const TikTokDtoSchema = z.object({
  privacy_level: z.enum([
    'PUBLIC_TO_EVERYONE',
    'MUTUAL_FOLLOW_FRIENDS',
    'FOLLOWER_OF_CREATOR',
    'SELF_ONLY',
  ]),
  duet: z.boolean(),
  stitch: z.boolean(),
  comment: z.boolean(),
  autoAddMusic: z.enum(['yes', 'no']),
  brand_content_toggle: z.boolean(),
  brand_organic_toggle: z.boolean(),
  content_posting_method: z.enum(['DIRECT_POST', 'UPLOAD']),
});

export type TikTokDto = z.infer<typeof TikTokDtoSchema>;
