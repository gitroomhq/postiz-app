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
It returns what the ad network supports (goals, goals for a promoted post and whether it takes a link, calls to action, targeting with the age range, the declarations the user must answer, the minimum budget, the currency and its decimals, how many images or videos an ad takes, what each level can have edited, copies, the numbers and breakdowns it gives, notes the user must know), the identities the ads can run as (Pages, Instagram accounts, profiles), each with the "id" adCampaignCreateTool and adCreateTool take, and for LEADS and SALES the lead forms (names and how many filled them) and website events (conversionEvents) a campaign can count.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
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
          const error = AdsService.errorBody(AdsService.disabledError());
          return { output: { errors: error.message, error } };
        }

        try {
          const [capabilities, identities, leadForms, conversionEvents] =
            await Promise.all([
              this._adsService.capabilities(
                organizationId,
                inputData.adAccountId
              ),
              this._adsService.identities(
                organizationId,
                inputData.adAccountId
              ),
              this._adsService.leadForms(organizationId, inputData.adAccountId),
              this._adsService.conversionEvents(
                organizationId,
                inputData.adAccountId
              ),
            ]);
          return {
            output: {
              ...capabilities,
              identities,
              // the forms and how many filled them, never what people wrote
              leadForms: leadForms.map(({ id, name, status, leads }) => ({
                id,
                name,
                status,
                ...(leads !== undefined ? { leads } : {}),
              })),
              conversionEvents,
            },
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
