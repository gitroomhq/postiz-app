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
export class AdsConnectTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adsConnectTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adsConnectTool',
      mcp: {
        annotations: {
          title: 'Connect Ad Network',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      description: `
Use this when the user wants to connect an ad network (their ad accounts) to Postiz, or when adAccountsListTool shows a connection that must be connected again.
It returns a URL the user opens in a browser where they are signed in to Postiz: they sign in to the ad network, approve the access and choose which ad accounts Postiz manages. The URL works for one hour.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        network: z
          .string()
          .describe(
            'The ad network identifier, from the "networks" of adAccountsListTool'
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
            output: await this._adsService.generateAuthUrl(
              organizationId,
              inputData.network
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
