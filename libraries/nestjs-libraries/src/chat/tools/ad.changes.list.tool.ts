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
export class AdChangesListTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adChangesListTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adChangesListTool',
      mcp: {
        annotations: {
          title: 'List Ad Changes',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this to follow the changes made to ads through Postiz: proposed (waiting for a person to approve), approved, applied, failed or rejected, newest first. With an id it returns that one change with its details and what the ad network created.
Statuses: WAITING_FOR_POST (a promotion waiting for its post to be published), PROPOSED, APPROVED, APPLYING, APPLIED, REJECTED (an admin declined it), WITHDRAWN (whoever asked took it back), EXPIRED (nobody approved it within 14 days), DRIFTED (changed on the ad network since it was proposed, propose it again), FAILED (the error says why).
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        id: z.string().optional().describe("One change's id"),
        adAccountId: z
          .string()
          .optional()
          .describe("Only this ad account's changes"),
        open: z
          .boolean()
          .optional()
          .describe('true: only the changes that are not finished'),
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
          // the admin's note on a rejection stays in the app
          const { note: _note, ...change } = inputData.id
            ? await this._adsService.getChange(organizationId, inputData.id)
            : { note: undefined };
          return {
            output: inputData.id
              ? change
              : (
                  await this._adsService.getChanges(organizationId, {
                    adAccountId: inputData.adAccountId,
                    status: inputData.open ? 'open' : 'all',
                  })
                ).map(({ note: _n, ...item }) => item),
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
