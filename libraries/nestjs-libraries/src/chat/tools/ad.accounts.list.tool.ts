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
export class AdAccountsListTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adAccountsListTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adAccountsListTool',
      mcp: {
        annotations: {
          title: 'List Ad Accounts',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this when the user asks about their ad accounts, or before any other ads tool to get the "id" of an ad account.
It lists the ad accounts the organization manages in Postiz (Meta, X, Pinterest...), with their currency and timezone, the ad networks that can be connected, and the connections that must be connected again (refreshNeeded).
Postiz never pays for ads: the ad network charges the user's own ad account.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({}),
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
              // the pictures are for the page, they aren't shared with agents
              adAccounts: (
                await this._adsService.getAdAccounts(organizationId)
              ).map(
                ({
                  picture,
                  connection: { picture: _, ...connection },
                  ...account
                }) => ({
                  ...account,
                  connection,
                })
              ),
              networks: this._adsService.getProviders(organizationId),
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
