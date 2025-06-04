import { z } from 'zod';

export const CollaboratorsSchema = z.object({
  label: z.string(),
});

export const InstagramDtoSchema = z.object({
  post_type: z.enum(['post', 'story']),
  collaborators: z.array(CollaboratorsSchema).optional(),
});

export type Collaborators = z.infer<typeof CollaboratorsSchema>;
export type InstagramDto = z.infer<typeof InstagramDtoSchema>;
