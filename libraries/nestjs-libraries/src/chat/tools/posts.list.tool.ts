import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { POSTS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);

const parseSettings = (settings: string | null) => {
  try {
    return JSON.parse(settings || '{}');
  } catch (err) {
    return {};
  }
};

@Injectable()
export class PostsListTool implements AgentToolInterface {
  constructor(private _postsService: PostsService) {}
  name = 'postsListTool';
  perPlatform = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'postsListTool',
      mcp: {
        annotations: {
          title: 'List Posts',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        // apps that support MCP Apps show the posts by day in a widget
        _meta: {
          ui: {
            resourceUri: POSTS_WIDGET_URI,
          },
        },
      },
      description: platform
        ? `Lists the organization's ${platform.name} posts whose publish date is between two dates, whatever their state (scheduled, draft, published, errored), ordered by publish date.
"startDate" and "endDate" are required (UTC).
Results are paged, 50 posts per page: "total" is the number of posts in the window, "hasMore" tells if there are more pages and "page" selects one (the first page is 0). The posts widget shows the posts of one page.
Each item has an "id", its publish date, state, error (for errored posts), note (for published posts, something worth knowing about them), content, channel and current provider settings.
With "includeAttachments": true each post also has its "attachments" (media already uploaded to Postiz). Their "path", "alt", "thumbnail" and "thumbnailTimestamp" values are accepted as the attachments of a new post, without uploading the media again.`
        : `
List the organization's posts scheduled to be published between two dates (the same data as the "List Posts" API endpoint).
Returns the posts in the window whatever their state (scheduled, draft, published, errored), ordered by publish date.
"startDate" and "endDate" are required (UTC) - prefer a narrow window (days or weeks) over a wide one.
Results are paged, 50 posts per page: "total" is the number of posts in the window and "hasMore" tells if there are more pages - to get the next page, call again with the same parameters and "page" + 1 (the first page is 0).
Each call's posts widget shows only the posts of that call's page, so when you fetch several pages never say that a widget shows all of them.
Each item has an "id", its publish date, state, error (for errored posts), note (for published posts the user should know something about), content, channel and current provider settings.
Pass "includeAttachments": true to also get each post's "attachments" (media already uploaded to Postiz). Their "path", "alt", "thumbnail" and "thumbnailTimestamp" values can be passed straight to integrationSchedulePostTool as "attachments" to reuse the same media on another channel - do not re-upload them.
`,
      inputSchema: z.object({
        startDate: z
          .string()
          .describe('Start of the window (UTC), for example 2026-07-20T00:00:00'),
        endDate: z
          .string()
          .describe('End of the window (UTC), for example 2026-08-20T00:00:00'),
        customer: z
          .string()
          .optional()
          .describe('Optional customer (group) id to filter the channels by'),
        page: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Page number, starts at 0 (default 0)'),
        includeAttachments: z
          .boolean()
          .optional()
          .describe(
            platform
              ? 'True to include the attachments of each post'
              : 'Set to true to include the attachments of each post (needed to duplicate or mirror a post with its media)'
          ),
      }),
      outputSchema: z.object({
        output: z.object({
          posts: z.array(
            z.object({
              id: z
                .string()
                .describe('The post id'),
              publishDate: z.string().describe('UTC time'),
              state: z.string().describe('QUEUE, DRAFT, PUBLISHED or ERROR'),
              error: z
                .string()
                .nullable()
                .describe(
                  'Curated failure message for errored posts, null otherwise'
                ),
              note: z
                .string()
                .nullable()
                .describe(
                  'Something the user should know about a published post (e.g. why its comments were not posted), null otherwise'
                ),
              releaseURL: z
                .string()
                .nullable()
                .describe(
                  'The link of the published post, null when it has none'
                ),
              content: z.string(),
              settings: z
                .any()
                .describe('The post current provider settings'),
              group: z.string(),
              integrationId: z.string(),
              platform: z.string(),
              integrationName: z.string(),
              integrationPicture: z
                .string()
                .nullable()
                .describe("The channel's profile picture URL, null when it has none"),
              attachments: z
                .array(
                  z.object({
                    id: z.string().optional(),
                    path: z.string(),
                    alt: z.string().optional(),
                    thumbnail: z.string().optional(),
                    thumbnailTimestamp: z.number().optional(),
                  })
                )
                .optional()
                .describe(
                  platform
                    ? 'Only present when "includeAttachments" is true'
                    : 'Only present when "includeAttachments" is true - pass the "path", "alt", "thumbnail" and "thumbnailTimestamp" values to integrationSchedulePostTool to reuse the media'
                ),
            })
          ),
          total: z.number().describe('Number of posts in the window'),
          page: z.number(),
          limit: z.number().describe('Posts per page'),
          hasMore: z.boolean().describe('True if there are more pages'),
        }),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        const { posts, total, page, limit, hasMore } =
          await this._postsService.getPostsPage(
            organizationId,
            {
              startDate: inputData.startDate,
              endDate: inputData.endDate,
              customer: inputData.customer,
              page: inputData.page || 0,
              includeAttachments: inputData.includeAttachments,
            } as any,
            50,
            platform?.providers
          );

        return {
          output: {
            posts: posts.map((p: any) => ({
              id: p.id,
              publishDate: dayjs(p.publishDate)
                .utc()
                .format('YYYY-MM-DDTHH:mm:ss'),
              state: p.state,
              error: p.error ?? null,
              note: p.note ?? null,
              releaseURL: p.releaseURL || null,
              content: p.content || '',
              settings: parseSettings(p.settings),
              group: p.group,
              integrationId: p.integration?.id,
              platform: p.integration?.providerIdentifier,
              integrationName: p.integration?.name,
              integrationPicture: p.integration?.picture || null,
              attachments: p.attachments,
            })),
            total,
            page,
            limit,
            hasMore,
          },
        };
      },
    });
  }
}
