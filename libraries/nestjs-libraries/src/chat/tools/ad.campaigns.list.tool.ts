import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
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
Use this to list the campaigns of an ad account with their status, budget and results over a date range.
With level ADSET and a campaign's id as parentId it lists that campaign's ad sets (ad groups); with level AD and an ad set's id it lists its ads.
Use the returned ids with adChangeProposeTool to pause, turn on, archive or change a budget, and an ad set's id with adCreateTool to add a new ad to it.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        from: z
          .string()
          .describe("First day, YYYY-MM-DD, in the ad account's timezone"),
        to: z
          .string()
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
          .describe('With ADSET: the campaign id; with AD: the ad set id'),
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
          return {
            output: { errors: 'Ads are not available for this account yet' },
          };
        }

        try {
          return {
            output:
              !inputData.level || inputData.level === 'CAMPAIGN'
                ? await this._adsService.campaigns(
                    organizationId,
                    inputData.adAccountId,
                    { from: inputData.from, to: inputData.to }
                  )
                : // what the ads show is for the page, it isn't shared
                  // with agents
                  (
                    await this._adsService.entities(
                      organizationId,
                      inputData.adAccountId,
                      {
                        from: inputData.from,
                        to: inputData.to,
                        level: inputData.level,
                        parentId: inputData.parentId || '',
                      }
                    )
                  ).map(({ creative, ...entity }) => entity),
          };
        } catch (err) {
          // the ad network's answer, or a change the policy refuses
          if (err instanceof HttpException) {
            return { output: { errors: err.message } };
          }
          throw err;
        }
      },
    });
  }
}
