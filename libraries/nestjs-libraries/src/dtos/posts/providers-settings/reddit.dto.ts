import { z } from 'zod';

// Define MediaDto schema since it's referenced
const MediaDtoSchema = z.object({
  id: z.string(),
  path: z.string(),
});

export const RedditFlairDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export const RedditSettingsDtoInnerSchema = z.object({
  subreddit: z.string().min(2),
  title: z.string().min(2),
  type: z.string().min(2),
  url: z.string().refine(
    (val) => {
      if (!val) return true;
      if (val.indexOf('(post:') !== -1) return true;
      const urlRegex = /^(|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|www\.[a-zA-Z0-9][a-zA-Z0-9-]+[a-zA-Z0-9]\.[^\s]{2,}|https?:\/\/(?:www\.|(?!www))[a-zA-Z0-9]+\.[^\s]{2,}|www\.[a-zA-Z0-9]+\.[^\s]{2,})$/;
      return urlRegex.test(val);
    },
    { message: 'Invalid URL' }
  ),
  is_flair_required: z.boolean(),
  flair: RedditFlairDtoSchema.optional(),
  media: z.array(MediaDtoSchema).min(1).optional(),
}).refine((data) => {
  // Validate URL is required when type is 'link' and doesn't contain '(post:'
  if (data.type === 'link' && (!data.url || data.url.indexOf('(post:') === -1)) {
    return data.url && data.url.length > 0;
  }
  return true;
}, { message: 'URL is required for link type posts' })
.refine((data) => {
  // Validate flair is required when is_flair_required is true
  if (data.is_flair_required) {
    return data.flair !== undefined;
  }
  return true;
}, { message: 'Flair is required when is_flair_required is true' })
.refine((data) => {
  // Validate media is required when type is 'media'
  if (data.type === 'media') {
    return data.media !== undefined && data.media.length > 0;
  }
  return true;
}, { message: 'Media is required for media type posts' });

export const RedditSettingsValueDtoSchema = z.object({
  value: RedditSettingsDtoInnerSchema,
});

export const RedditSettingsDtoSchema = z.object({
  subreddit: z.array(RedditSettingsValueDtoSchema).min(1),
});

export type RedditFlairDto = z.infer<typeof RedditFlairDtoSchema>;
export type RedditSettingsDtoInner = z.infer<typeof RedditSettingsDtoInnerSchema>;
export type RedditSettingsValueDto = z.infer<typeof RedditSettingsValueDtoSchema>;
export type RedditSettingsDto = z.infer<typeof RedditSettingsDtoSchema>;
