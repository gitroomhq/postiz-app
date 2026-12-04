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
export class AdChangeProposeTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adChangeProposeTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adChangeProposeTool',
      mcp: {
        annotations: {
          title: 'Change Campaign',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user wants to pause, turn on, archive a campaign, ad set or ad, or change its daily or lifetime budget.
Get the ids with adCampaignsListTool first, and show the user what will change before calling it.
Pausing and lowering a budget are applied right away. Turning on and raising a budget add spend: they are applied right away only if the ad account's spend limit lets agents apply them, otherwise they wait for a person to approve them in Postiz (the result has status PROPOSED and an approvalUrl to give the user). Archiving always waits for a person to approve it and can not be undone on the ad network.
A change above the ad account's spend limit is refused. Follow its status with adChangesListTool.
If it can not be done, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        level: z.enum(['CAMPAIGN', 'ADSET', 'AD']),
        entityId: z.string().describe('The id of the campaign, ad set or ad'),
        action: z.enum(['PAUSE', 'ACTIVATE', 'ARCHIVE', 'SET_BUDGET']),
        budgetType: z
          .enum(['DAILY', 'LIFETIME'])
          .optional()
          .describe('With SET_BUDGET: which budget'),
        amount: z
          .number()
          .positive()
          .max(100000000)
          .optional()
          .describe(
            "With SET_BUDGET: the new budget in the ad account's currency, main units"
          ),
        reason: z
          .string()
          .max(500)
          .optional()
          .describe(
            'Why you ask for it, in one sentence. Shown to the person who approves it in Postiz'
          ),
      }),
      outputSchema: z.object({
        output: z.any(),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organization = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        );
        const organizationId = organization.id;

        if (!adsEnabledForOrganization(organizationId)) {
          return {
            output: { errors: 'Ads are not available for this account yet' },
          };
        }

        // a budget is never set from a missing amount
        if (
          inputData.action === 'SET_BUDGET' &&
          (!inputData.budgetType ||
            !inputData.amount ||
            inputData.level === 'AD')
        ) {
          return {
            output: {
              errors:
                'SET_BUDGET needs budgetType and amount, on a CAMPAIGN or an ADSET',
            },
          };
        }

        try {
          return {
            output:
              inputData.action === 'SET_BUDGET'
                ? await this._adsService.proposeBudget(
                    organizationId,
                    inputData.adAccountId,
                    AdsService.agentAuthor(organization, inputData.reason),
                    {
                      level: inputData.level as 'CAMPAIGN' | 'ADSET',
                      entityId: inputData.entityId,
                      type: inputData.budgetType!,
                      amount: inputData.amount!,
                    }
                  )
                : await this._adsService.proposeStatus(
                    organizationId,
                    inputData.adAccountId,
                    AdsService.agentAuthor(organization, inputData.reason),
                    {
                      level: inputData.level,
                      entityId: inputData.entityId,
                      status:
                        inputData.action === 'ACTIVATE'
                          ? 'ACTIVE'
                          : inputData.action === 'PAUSE'
                          ? 'PAUSED'
                          : 'ARCHIVED',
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
