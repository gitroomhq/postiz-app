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
export class AdSpendLimitTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adSpendLimitTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adSpendLimitTool',
      mcp: {
        annotations: {
          title: 'Ad Spend Limit',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this to see the spend limit and goals of an ad account before proposing a change: the highest daily and lifetime budget a change made through Postiz may set, how much a budget may be raised at once, the most all running daily budgets may add up to (maxAccountDailyBudget), the month's budget (monthlyBudget, a hard cap when monthlyBudgetHard), how many hours a budget or setting rests between changes (cooldownHours), the campaigns, ad sets and ads only a person may change (protectedEntities), the target cost per result (targetCpa) and return on ad spend (targetRoas), the main conversion, and whether agents may apply spending changes without a person approving each one.
Only an admin can change it, in Postiz. An empty limit means no limit, and every spending change by an agent then waits for approval.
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
          return {
            output: await this._adsService.getSpendLimit(
              organizationId,
              inputData.adAccountId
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
