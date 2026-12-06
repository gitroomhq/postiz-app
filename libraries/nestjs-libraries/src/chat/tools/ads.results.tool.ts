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
Use this when the user asks how their ads perform: spend, impressions, reach, clicks, CTR (a percent), CPC, CPM, link clicks, video views, the actions people took (actions: LINK_CLICK, LEAD, PURCHASE...), results (what the campaign optimizes for, its resultType), cost per result, conversion value and ROAS, over a date range, in total (totals) and per day (daily).
- By default the whole ad account. With level and entityId: one campaign, ad set or ad (ids from adCampaignsListTool).
- breakdown splits the numbers by AGE, GENDER, COUNTRY, REGION, PLACEMENT, DEVICE or PLATFORM, largest spend first (adsCapabilitiesTool lists the ones the network has).
- timeIncrement week adds the days up per week (from Monday).
- checks true answers instead with the account check: each problem found (spend without results, ads people have seen too often, above the target cost, rejected ads, pacing...) with its numbers (evidence), what it spends meanwhile (atStake) and, when a change answers it, a suggestedChange to propose with adChangeProposeTool passing the finding's id as findingId. Show the user the findings before proposing anything.
Money is in the ad account's currency, every row says it (currency). Days are in the ad account's timezone. attribution says how conversions are counted (for example 7-day click, 1-day view). coverage, when present, is the part of the range the network still has. fetchedAt says when the network was read: the numbers can be up to 15 minutes old.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("First day, YYYY-MM-DD, in the ad account's timezone"),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe(
            'Last day (included), YYYY-MM-DD, at most 366 days after from'
          ),
        level: z
          .enum(['CAMPAIGN', 'ADSET', 'AD'])
          .optional()
          .describe('With entityId: read one campaign, ad set or ad'),
        entityId: z
          .string()
          .optional()
          .describe('The id of the campaign, ad set or ad, with level'),
        breakdown: z
          .enum([
            'AGE',
            'GENDER',
            'COUNTRY',
            'REGION',
            'PLACEMENT',
            'DEVICE',
            'PLATFORM',
          ])
          .optional()
          .describe('Split the numbers by this'),
        timeIncrement: z
          .enum(['day', 'week'])
          .optional()
          .describe('daily rows per day (default) or per week'),
        checks: z
          .boolean()
          .optional()
          .describe(
            'true: the account check (problems found and the changes that answer them) instead of the numbers'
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
          const error = AdsService.errorBody(AdsService.disabledError());
          return { output: { errors: error.message, error } };
        }

        try {
          const range = { from: inputData.from, to: inputData.to };
          return {
            output: inputData.checks
              ? await this._adsService.checkAccount(
                  organizationId,
                  inputData.adAccountId,
                  range
                )
              : await this._adsService.results(
                  organizationId,
                  inputData.adAccountId,
                  {
                    ...range,
                    ...(inputData.level ? { level: inputData.level } : {}),
                    ...(inputData.entityId
                      ? { entityId: inputData.entityId }
                      : {}),
                    ...(inputData.breakdown
                      ? { breakdown: inputData.breakdown }
                      : {}),
                    ...(inputData.timeIncrement
                      ? { timeIncrement: inputData.timeIncrement }
                      : {}),
                  }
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
