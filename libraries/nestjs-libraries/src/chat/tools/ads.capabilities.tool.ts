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
export class AdsCapabilitiesTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adsCapabilitiesTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adsCapabilitiesTool',
      mcp: {
        annotations: {
          title: 'Ad Account Options',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      description: `
Use this before promoting a post, creating a campaign or adding an ad on an ad account.
It returns what the ad network supports (goals, goals for a promoted post, calls to action, targeting, the declarations the user must answer, the minimum budget, whether an ad needs an image or a video, notes the user must know) and the identities the ads can run as (Pages, Instagram accounts, profiles), each with the "id" adCampaignCreateTool and adCreateTool take.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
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
            output: {
              ...(await this._adsService.capabilities(
                organizationId,
                inputData.adAccountId
              )),
              identities: await this._adsService.identities(
                organizationId,
                inputData.adAccountId
              ),
            },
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
