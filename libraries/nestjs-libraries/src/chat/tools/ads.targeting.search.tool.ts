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
export class AdsTargetingSearchTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adsTargetingSearchTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adsTargetingSearchTool',
      mcp: {
        annotations: {
          title: 'Search Ad Targeting',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      description: `
Use this to find the locations (countries, regions, cities) or interests an ad can target on an ad account.
Pass the returned options as they are (id, name, type) in the targeting of promotePostTool or adCampaignCreateTool.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        type: z.enum(['location', 'interest']),
        q: z
          .string()
          .min(2)
          .max(100)
          .describe('What to search, for example "Germany" or "yoga"'),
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
            output: await this._adsService.searchTargeting(
              organizationId,
              inputData.adAccountId,
              { type: inputData.type, q: inputData.q }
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
