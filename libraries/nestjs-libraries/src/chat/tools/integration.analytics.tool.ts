import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { ANALYTICS_WIDGET_URI } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';

@Injectable()
export class IntegrationAnalyticsTool implements AgentToolInterface {
  constructor(private _integrationService: IntegrationService) {}
  name = 'integrationAnalyticsTool';
  perPlatform = true;
  optionalOnSelfHosted = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'integrationAnalyticsTool',
      mcp: {
        annotations: {
          title: 'Channel Analytics',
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
        ? `Returns the analytics of one ${platform.name} channel (integration) for the last days, for example followers, impressions and engagement, by the "id" of the channel.
The metrics differ per channel type - each one has a "label" and a list of data points.
The data is loaded from ${platform.name} and kept for up to an hour, so calling again within the hour returns the same numbers.
An empty list means there are no analytics for this channel or period, or the channel has to be reconnected.
If the channel is not found, the result contains output.errors.`
        : `
Get the analytics of one channel (integration) for the last days, for example followers, impressions and engagement (the same data as the "Channel Analytics" API endpoint).
Pass the channel "id" from the integrationList tool.
The metrics differ per platform - each one has a "label" and a list of data points.
The data is loaded from the platform and kept for up to an hour, so calling again within the hour returns the same numbers.
An empty list means the platform has no analytics, returned nothing for this period, or the channel has to be reconnected.
If the channel is not found, the result contains output.errors.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the channel (integration)'),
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
                average: z
                  .boolean()
                  .optional()
                  .describe(
                    'The metric is a rate or an average: average its data points instead of adding them up'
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
                data: z.array(
                  z.object({
                    total: z.string(),
                    date: z.string(),
                  })
                ),
              })
            ),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const org = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        );

        if (
          platform &&
          !onPlatform(
            platform,
            (
              await this._integrationService.getIntegrationById(
                org.id,
                inputData.id
              )
            )?.providerIdentifier
          )
        ) {
          return { output: { errors: 'Invalid integration' } };
        }

        try {
          const analytics = await this._integrationService.checkAnalytics(
            org,
            inputData.id,
            String(inputData.days || 7)
          );

          return {
            output: {
              analytics: (analytics || []).map((p) => ({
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
                ...(p.average ? { average: true } : {}),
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
                data: (p.data || []).map((d) => ({
                  total: String(d.total ?? ''),
                  date: String(d.date),
                })),
              })),
            },
          };
        } catch (err: any) {
          return { output: { errors: err?.message || 'Channel not found' } };
        }
      },
    });
  }
}
