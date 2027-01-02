import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { AllProvidersSettings } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/all.providers.settings';
import { Integration } from '@prisma/client';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { POSTS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {
  ValidUrlExtension,
  ValidUrlPath,
} from '@gitroom/helpers/utils/valid.url.path';

const validUrlExtension = new ValidUrlExtension();
const validUrlPath = new ValidUrlPath();

// Same URL validation as MediaDto (valid.url.path) - each attachment must
// point to an allowed upload domain and a supported file extension.
const attachmentUrl = z
  .string()
  .refine((url) => validUrlPath.validate(url, {} as any), {
    message: validUrlPath.defaultMessage({} as any),
  })
  .refine((url) => validUrlExtension.validate(url, {} as any), {
    message: validUrlExtension.defaultMessage({} as any),
  });

// Attachments are either a plain URL string or { path, alt?, thumbnail?,
// thumbnailTimestamp? }, the same per-media fields as the public API.
export const attachment = z.union([
  attachmentUrl,
  z.object({
    path: attachmentUrl,
    alt: z.string().optional(),
    thumbnail: attachmentUrl.optional(),
    thumbnailTimestamp: z.number().int().min(0).optional(),
  }),
]);

export const toMedia = (
  a:
    | string
    | {
        path: string;
        alt?: string;
        thumbnail?: string;
        thumbnailTimestamp?: number;
      }
) =>
  typeof a === 'string'
    ? { path: a }
    : {
        path: a.path,
        alt: a.alt,
        thumbnail: a.thumbnail,
        thumbnailTimestamp: a.thumbnailTimestamp,
      };

dayjs.extend(utc);

@Injectable()
export class IntegrationSchedulePostTool implements AgentToolInterface {
  constructor(
    private _postsService: PostsService,
    private _integrationService: IntegrationService,
    private _automationService: AutomationService
  ) {}
  name = 'integrationSchedulePostTool';
  perPlatform = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'schedulePostTool',
      mcp: {
        annotations: {
          title: 'Schedule Social Media Post',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
        // apps that support MCP Apps show the created posts in a widget
        _meta: {
          ui: {
            resourceUri: POSTS_WIDGET_URI,
          },
        },
      },
      description: platform
        ? `Creates draft, scheduled or immediate posts on the connected ${platform.name} channels.
Examples of the input shape:

A single ${platform.name} post with one comment
- socialPost array length will be one
- postsAndComments array length will be two (one for the post, one for the comment)

20 ${platform.name} posts each on individual days without comments
- socialPost array length will be 20
- postsAndComments array length will be one

The settings of each post follow the settings schema of its channel. Existing posts are not updated or deleted.
On success, each item in output contains a previewUrl, a page that shows the post.
If validation fails, the result contains output.errors describing what is wrong.`
        : `
Use this when the user wants to create a draft, scheduled, or immediate social media post on their connected channels, based on the integrationSchema tool.
Examples of the input shape:

A single LinkedIn post with one comment
- socialPost array length will be one
- postsAndComments array length will be two (one for the post, one for the comment)

20 Facebook posts each on individual days without comments
- socialPost array length will be 20
- postsAndComments array length will be one

Do not use this to update or delete existing posts.
On success, each item in output contains a previewUrl the user can open to see the post.
If validation fails, the result contains output.errors describing what to fix; the call can be retried with corrected parameters.
`,
      inputSchema: z.object({
        socialPost: z
          .array(
            z.object({
              integrationId: z
                .string()
                .describe('The id of the integration (not internal id)'),
              isPremium: z
                .boolean()
                .describe(
                  platform
                    ? `Whether the ${platform.name} account is a premium one, false when unknown`
                    : "If the integration is X, return if it's premium or not"
                ),
              date: z.string().describe('The date of the post in UTC time'),
              shortLink: z
                .boolean()
                .describe(
                  platform
                    ? 'Whether the links inside the post are shortened'
                    : 'If the post has a link inside, we can ask the user if they want to add a short link'
                ),
              type: z
                .enum(['draft', 'schedule', 'now'])
                .describe(
                  platform
                    ? 'draft, schedule, or now to publish immediately, with the current date as the date'
                    : 'The type of the post, if we pass now, we should pass the current date also'
                ),
              postsAndComments: z
                .array(
                  z.object({
                    content: z
                      .string()
                      .describe(
                        platform
                          ? 'The content of the post in HTML, with each line wrapped in <p>. Supported tags: h1, h2, h3, u, strong, li, ul, p (u and strong cannot be combined), img (<img src="...">) for channels whose rules say pictures go inside the content, and span only for a mention, in the exact format given by the mention lookup of the channel'
                          : "The content of the post, HTML, Each line must be wrapped in <p> here is the possible tags: h1, h2, h3, u, strong, li, ul, p (you can't have u and strong together), img (<img src=\"...\">) only when the integration rules say pictures go inside the content, and span only for a mention in the exact format given by a mention tool from the integrationSchema tools"
                      ),
                    attachments: z
                      .array(attachment)
                      .describe(
                        platform
                          ? 'The media of the post: either an uploaded media URL string, or { path, alt?, thumbnail?, thumbnailTimestamp? } where path is the uploaded media URL, alt is its alt text, thumbnail is the path of an uploaded jpeg/png used as the video thumbnail / cover, and thumbnailTimestamp is the video frame to use as the cover, in milliseconds'
                          : 'The media of the post: either an uploaded media URL string, or { path, alt?, thumbnail?, thumbnailTimestamp? } where path is the uploaded media URL, alt is its alt text, thumbnail is the path of an uploaded jpeg/png (returned by uploadFromUrlTool) used as the video thumbnail / cover, and thumbnailTimestamp is the video frame to use as the cover, in milliseconds'
                      ),
                  })
                )
                .describe(
                  'first item is the post, every other item is the comments'
                ),
              settings: z
                .array(
                  z.object({
                    key: z
                      .string()
                      .describe('Name of the settings key to pass'),
                    value: z
                      .any()
                      .describe(
                        platform
                          ? 'Value of the key. A field the settings schema describes as an id takes the id, not the display label'
                          : 'Value of the key, always prefer the id then label if possible. When the settings schema says a field is an id, pass the id returned by the channel tools, never the display label'
                      ),
                  })
                )
                .describe(
                  platform
                    ? 'The settings of the channel, as described by its settings schema'
                    : 'This relies on the integrationSchema tool to get the settings [input:settings]'
                ),
              // only where the automation tools are: the endpoints of a single
              // platform don't have them
              ...(!platform && automationsEnabled()
                ? {
                    automationId: z
                      .string()
                      .optional()
                      .describe(
                        'The "id" of a comment automation that answers the comments of this post, of the same platform as the channel. Left out for a post without an automation of its own'
                      ),
                  }
                : {}),
            })
          )
          .describe('Individual post'),
      }),
      outputSchema: z.object({
        output: z
          .array(
            z.object({
              postId: z.string(),
              integration: z.string(),
              previewUrl: z
                .string()
                .describe(
                  platform
                    ? 'Public preview page of the created post'
                    : 'Public preview page of the created post, share it with the user'
                ),
              integrationName: z.string().optional(),
              platform: z.string().optional(),
              integrationPicture: z
                .string()
                .nullable()
                .optional()
                .describe("The channel's profile picture URL, null when it has none"),
              // what was created, for the posts widget: hosts don't all send
              // the tool input to the widget
              publishDate: z.string().optional().describe('UTC time'),
              type: z.enum(['draft', 'schedule', 'now']).optional(),
              content: z.string().optional().describe('The content of the post'),
              attachments: z
                .array(attachment)
                .optional()
                .describe('The media of the post'),
            })
          )
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;
        const finalOutput = [];

        const integrations = {} as Record<string, Integration>;
        for (const post of inputData.socialPost) {
          integrations[post.integrationId] =
            await this._integrationService.getIntegrationById(
              organizationId,
              post.integrationId
            );

          if (
            !onPlatform(
              platform,
              integrations[post.integrationId]?.providerIdentifier
            )
          ) {
            return {
              output: {
                errors: `Integration with id ${post.integrationId} not found`,
              },
            };
          }

          // creating the post would leave out an automation it can't have,
          // the caller is told instead
          if (
            post.automationId &&
            !(await this._automationService.canAttach(
              organizationId,
              post.automationId,
              integrations[post.integrationId].providerIdentifier
            ))
          ) {
            return {
              output: {
                errors: `Automation with id ${post.automationId} not found, or it is of another platform than the channel`,
              },
            };
          }

          // Same server-side validation as the dashboard / public API
          // (settings DTO + media checkValidity + empty / too-long content).
          const settings = post.settings.reduce(
            (acc: AllProvidersSettings, s: { key: string; value: any }) => ({
              ...acc,
              [s.key]: s.value,
            }),
            {} as AllProvidersSettings
          );

          const [validation] = await this._postsService.validatePosts(
            organizationId,
            [
              {
                integration: { id: post.integrationId },
                settings,
                value: post.postsAndComments.map((p: any) => ({
                  content: p.content,
                  image: (p.attachments || []).map(toMedia),
                })),
              },
            ]
          );

          if (validation.emptyContent) {
            return {
              output: {
                errors: `${validation.name}: Your post should have at least one character or one image.`,
              },
            };
          }

          if (post.type !== 'draft') {
            if (!validation.valid) {
              return {
                output: {
                  errors: `${validation.name}: ${
                    validation.settingsError || 'Please fix your settings'
                  }, please fix it, and try integrationSchedulePostTool again.`,
                },
              };
            }

            if (validation.errors !== true) {
              return {
                output: {
                  errors: `${validation.name}: ${validation.errors}, please fix it, and try integrationSchedulePostTool again.`,
                },
              };
            }

            if (validation.tooLong) {
              return {
                output: {
                  errors: `${validation.name}: The maximum characters is ${validation.maximumCharacters}, please fix it, and try integrationSchedulePostTool again.`,
                },
              };
            }
          }
        }

        for (const post of inputData.socialPost) {
          const integration = integrations[post.integrationId];

          if (!integration) {
            throw new Error('Integration not found');
          }

          const output = await this._postsService.createPost(organizationId, {
            date: post.date,
            type: post.type as 'draft' | 'schedule' | 'now',
            shortLink: post.shortLink,
            tags: [],
            posts: [
              {
                integration,
                group: makeId(10),
                ...(post.automationId
                  ? { automationId: post.automationId }
                  : {}),
                settings: {
                  ...post.settings.reduce(
                    (acc: AllProvidersSettings, s: { key: string; value: any }) => ({
                      ...acc,
                      [s.key]: s.value,
                    }),
                    {} as AllProvidersSettings
                  ),
                  // always the channel's own, whatever the caller passed
                  __type: integration.providerIdentifier,
                } as AllProvidersSettings,
                value: post.postsAndComments.map((p: any) => ({
                  content: p.content,
                  id: makeId(10),
                  delay: 0,
                  image: p.attachments.map((a: any) => ({
                    id: makeId(10),
                    ...toMedia(a),
                  })),
                })),
              },
            ],
          }, 'MCP');
          // Same public preview page the calendar "Preview Post" button opens.
          finalOutput.push(
            ...output.map((p) => ({
              ...p,
              previewUrl: `${process.env.FRONTEND_URL}/p/${p.postId}?share=true`,
              // the channel, as postsListTool names it
              integrationName: integration.name,
              platform: integration.providerIdentifier,
              integrationPicture: integration.picture || null,
              publishDate: dayjs.utc(post.date).format('YYYY-MM-DDTHH:mm:ss'),
              type: post.type,
              content: post.postsAndComments[0]?.content || '',
              attachments: post.postsAndComments[0]?.attachments || [],
            }))
          );
        }

        return {
          output: finalOutput,
        };
      },
    });
  }
}
