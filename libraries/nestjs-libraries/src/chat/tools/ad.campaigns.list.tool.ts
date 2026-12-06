import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { AdsService } from '@gitroom/nestjs-libraries/database/prisma/ads/ads.service';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import {
  adsEnabled,
  adsEnabledForOrganization,
} from '@gitroom/helpers/utils/ads.enabled';
@Injectable()
export class AdCampaignsListTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adCampaignsListTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adCampaignsListTool',
      mcp: {
        annotations: {
          title: 'List Campaigns',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      description: `
Use this to list the campaigns of an ad account with their status, delivery, budget, goal and numbers (spend, results, cost per result, CTR...) over a date range, a page at a time.
- level ADSET with a campaign's id as parentId lists that campaign's ad sets (ad groups); level AD with an ad set's id lists its ads. Without parentId, ADSET and AD list the whole ad account's (where the network can't, AD lists the ads that spent the most).
- status: NOT_ARCHIVED (default), ACTIVE (on), PAUSED (off) or ALL. sort: spend (default), results, costPerResult, ctr, cpc or name; a ratio on fewer than 1000 impressions sorts last.
- limit (default 25, up to 100) and cursor: pass nextCursor back for the next page; total is how many there are.
- includeCreative true adds what each ad shows: its text, headline, button, link and a small picture (thumbnail URL). Off by default.
delivery.state says whether it really delivers (switch is the advertiser's own on/off, reason why it doesn't run, learning whether the network is still learning).
Use the returned ids with adChangeProposeTool to pause, turn on, archive, rename, end, copy or change a budget, and an ad set's id with adCreateTool to add a new ad to it.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("First day, YYYY-MM-DD, in the ad account's timezone"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe(
            'Last day (included), YYYY-MM-DD, at most 366 days after from'
          ),
        level: z
          .enum(['CAMPAIGN', 'ADSET', 'AD'])
          .optional()
          .describe('CAMPAIGN (default) lists the campaigns'),
        parentId: z
          .string()
          .optional()
          .describe(
            'With ADSET: the campaign id; with AD: the ad set id. Empty: the whole ad account'
          ),
        status: z
          .enum(['ACTIVE', 'PAUSED', 'NOT_ARCHIVED', 'ALL'])
          .optional()
          .describe('NOT_ARCHIVED by default'),
        sort: z
          .enum(['spend', 'results', 'costPerResult', 'ctr', 'cpc', 'name'])
          .optional()
          .describe('spend by default, largest first'),
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z
          .string()
          .optional()
          .describe('nextCursor of the previous page'),
        includeCreative: z
          .boolean()
          .optional()
          .describe(
            "true: each ad's text, headline, button, link and thumbnail URL"
          ),
      }),
      outputSchema: z.object({
        output: z.any(),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        if (!adsEnabledForOrganization(organizationId)) {
          const error = AdsService.errorBody(AdsService.disabledError());
          return { output: { errors: error.message, error } };
        }

        try {
          return {
            output: await this._adsService.list(
              organizationId,
              inputData.adAccountId,
              {
                from: inputData.from,
                to: inputData.to,
                level: inputData.level || 'CAMPAIGN',
                ...(inputData.parentId ? { parentId: inputData.parentId } : {}),
                status: inputData.status,
                sort: inputData.sort,
                limit: inputData.limit,
                cursor: inputData.cursor,
                includeCreative: !!inputData.includeCreative,
              }
            ),
          };
        } catch (err) {
          // the ad network's answer, or a change the policy refuses, as
          // words (errors) and as data (error)
          const error = AdsService.errorBody(err);
          return { output: { errors: error.message, error } };
        }
      },
    });
  }
}
