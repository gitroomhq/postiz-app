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
export class AdsResultsTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adsResultsTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adsResultsTool',
      mcp: {
        annotations: {
          title: 'Ad Account Results',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user asks how their ads perform: spend, impressions, reach, clicks, CTR, CPC, CPM and results of an ad account over a date range, in total and per day.
Money is in the ad account's currency. Days are in the ad account's timezone. The numbers come from the ad network and can be up to 15 minutes old.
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
            output: await this._adsService.results(
              organizationId,
              inputData.adAccountId,
              {
                from: inputData.from,
                to: inputData.to,
              }
            ),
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
