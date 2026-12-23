import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ANALYTICS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);

@Injectable()
export class PostAnalyticsTool implements AgentToolInterface {
  constructor(private _postsService: PostsService) {}
  name = 'postAnalyticsTool';
  perPlatform = true;
  optionalOnSelfHosted = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'postAnalyticsTool',
      mcp: {
        annotations: {
          title: 'Post Analytics',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
        // apps that support MCP Apps show the metrics as tiles and a chart
        _meta: {
          ui: {
            resourceUri: ANALYTICS_WIDGET_URI,
          },
        },
      },
      description: platform
        ? `Returns the analytics of one published ${platform.name} post, for example views, likes and comments, by the "id" of the post. A post created for several channels has a separate id on each channel.
Each metric has a "label" and a list of data points.
An empty list means the post was not published yet, has no analytics for this period, or the channel has to be reconnected.
If the post is not found, or is published but Postiz does not know its id on ${platform.name}, the result contains output.errors.`
        : `
Get the analytics of one published post, for example views, likes and comments (the same data as the "Post Analytics" API endpoint).
Find the post first (list your posts) and pass its "id" here - a post created for several channels has a separate id on each channel.
The metrics differ per platform - each one has a "label" and a list of data points.
An empty list means the post was not found, was not published yet, the platform has no post analytics, returned nothing for this period, or the channel has to be reconnected.
If the post is published but Postiz does not know its id on the platform, the result contains output.errors.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the post'),
        days: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('How many days back to load, for example 7, 30 or 90. Defaults to 7'),
      }),
      outputSchema: z.object({
        output: z
          .object({
            analytics: z.array(
              z.object({
                label: z.string().describe('The metric name'),
                percentageChange: z.number(),
                total: z
                  .string()
                  .optional()
                  .describe('The metric value for the whole period'),
                ratio: z
                  .boolean()
                  .optional()
                  .describe('The values are 0-1 ratios (0.15 is 15%)'),
                notDaily: z
                  .boolean()
                  .optional()
                  .describe(
                    'The data points are not one per day (a start and an end value): use the total'
                  ),
                aggregation: z
                  .enum(['sum', 'average', 'latest'])
                  .optional()
                  .describe(
                    'How the data points make the period value: sum, average per day, or the latest point'
                  ),
                previous: z
                  .object({
                    total: z.string(),
                    from: z.string(),
                    to: z.string(),
                  })
                  .optional()
                  .describe(
                    'The same metric over the previous period of the same length, when the platform can load it'
                  ),
                breakdowns: z
                  .array(
                    z.object({
                      label: z
                        .string()
                        .describe('What the metric is split by, for example Content type'),
                      values: z.array(
                        z.object({
                          label: z.string(),
                          total: z.string(),
                        })
                      ),
                    })
                  )
                  .optional()
                  .describe('The metric total split by a dimension'),
                average: z
                  .boolean()
                  .optional()
                  .describe(
                    'The metric is a rate or an average: average its data points instead of adding them up'
                  ),
                data: z.array(
                  z.object({
                    total: z.string(),
                    date: z.string(),
                  })
                ),
              })
            ),
            post: z
              .object({
                publishDate: z.string().describe('UTC time'),
                content: z.string(),
                platform: z.string(),
                integrationName: z.string(),
                previewUrl: z
                  .string()
                  .describe('A link the user can open to see the post'),
              })
              .optional()
              .describe('The post the analytics are for'),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        if (
          platform &&
          !(await this._postsService.isPostOfProviders(
            organizationId,
            inputData.id,
            platform.providers
          ))
        ) {
          return { output: { errors: 'Post not found' } };
        }

        const [analytics, post] = await Promise.all([
          this._postsService.checkPostAnalytics(
            organizationId,
            inputData.id,
            inputData.days || 7
          ),
          this._postsService.getPostById(inputData.id, organizationId),
        ]);

        if (!Array.isArray(analytics)) {
          return {
            output: {
              errors:
                'The post is published but it is not linked to its post on the platform, link it from the post statistics in the Postiz app',
            },
          };
        }

        return {
          output: {
            analytics: analytics.map((p) => ({
              label: p.label || '',
              percentageChange: p.percentageChange || 0,
              ...(p.total !== undefined ? { total: String(p.total) } : {}),
              ...(p.aggregation ? { aggregation: p.aggregation } : {}),
              ...(p.ratio ? { ratio: true } : {}),
              ...(p.notDaily ? { notDaily: true } : {}),
              ...(p.previous
                ? {
                    previous: {
                      total: String(p.previous.total),
                      from: String(p.previous.from),
                      to: String(p.previous.to),
                    },
                  }
                : {}),
              ...(p.breakdowns?.length
                ? {
                    breakdowns: p.breakdowns.map((b) => ({
                      label: String(b.label),
                      values: (b.values || []).map((v) => ({
                        label: String(v.label),
                        total: String(v.total ?? ''),
                      })),
                    })),
                  }
                : {}),
              ...(p.average ? { average: true } : {}),
              data: (p.data || []).map((d) => ({
                total: String(d.total ?? ''),
                date: String(d.date),
              })),
            })),
            // the fields postsListTool gives, for the analytics widget to show
            // which post it is
            ...(post
              ? {
                  post: {
                    publishDate: dayjs(post.publishDate)
                      .utc()
                      .format('YYYY-MM-DDTHH:mm:ss'),
                    content: post.content || '',
                    platform: post.integration?.providerIdentifier || '',
                    integrationName: post.integration?.name || '',
                    previewUrl: `${process.env.FRONTEND_URL}/p/${post.id}?share=true`,
                  },
                }
              : {}),
          },
        };
      },
    });
  }
}
