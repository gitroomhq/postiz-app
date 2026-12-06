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
Use this when the user wants to change something that runs: pause, turn on or archive a campaign, ad set or ad; change its daily or lifetime budget; rename it, change or remove its end date, or leave locations out (UPDATE, what each level allows is in adsCapabilitiesTool edit); copy it, paused (DUPLICATE, where capabilities.duplicate); or make a lookalike of a saved audience (CREATE_LOOKALIKE, where capabilities.audiences.lookalike).
Get the ids with adCampaignsListTool first, and show the user what will change before calling it.
- Pausing, lowering a budget, an earlier end, a name, a copy and a lookalike spend nothing more: they are applied right away (unless an admin set this agent to propose only).
- Turning on, raising a budget and a later end add spend: applied right away only if the ad account's spend limit lets agents apply them, otherwise they wait for a person to approve them in Postiz (the result has status PROPOSED and an approvalUrl to give the user).
- ARCHIVE archives or deletes, as capabilities.remove says, always waits for a person, and a delete can't be undone.
- PAUSE and ACTIVATE take several ids at once (entityIds): one change each, proposed together (groupId), the result lists each change and the ids that could not be changed.
- A change above the ad account's spend limit or caps is refused (OVER_LIMIT). What an admin protected can only be changed by a person (PROTECTED). A budget or setting changed again while the network is still learning waits for a person, with a warning.
- Answering an account check finding (adsResultsTool with checks), pass its id as findingId. To take back an applied change, send the opposite with undoOf (its id).
- idempotencyKey: the same key returns the change it already made instead of a second one; use one per change you mean, and reuse it only to retry the same request.
Follow its status with adChangesListTool.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        level: z
          .enum(['CAMPAIGN', 'ADSET', 'AD'])
          .optional()
          .describe('What entityId is, for every action but CREATE_LOOKALIKE'),
        entityId: z
          .string()
          .optional()
          .describe('The id of the campaign, ad set or ad'),
        entityIds: z
          .array(z.string())
          .min(1)
          .max(50)
          .optional()
          .describe('With PAUSE or ACTIVATE: several ids at once, same level'),
        action: z.enum([
          'PAUSE',
          'ACTIVATE',
          'ARCHIVE',
          'SET_BUDGET',
          'UPDATE',
          'DUPLICATE',
          'CREATE_LOOKALIKE',
        ]),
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
            "With SET_BUDGET: the new budget in the ad account's currency, main units (its decimals: adsCapabilitiesTool currencyDecimals)"
          ),
        from: z
          .number()
          .min(0)
          .max(100000000)
          .optional()
          .describe(
            "With SET_BUDGET from a suggestedChange of adsResultsTool's check: its `from`, the budget it was worked out from. A budget changed since is refused (CHANGED_SINCE) instead of moved the wrong way"
          ),
        name: z
          .string()
          .max(200)
          .optional()
          .describe(
            'With UPDATE: the new name; with DUPLICATE and CREATE_LOOKALIKE: the name of the new one'
          ),
        endTime: z
          .string()
          .datetime({ offset: true })
          .nullable()
          .optional()
          .describe('With UPDATE: the new end, ISO 8601; null removes the end'),
        excludeLocations: z
          .array(
            z.object({ id: z.string(), name: z.string(), type: z.string() })
          )
          .max(50)
          .optional()
          .describe(
            'With UPDATE: locations to leave out, from adsTargetingSearchTool (type location)'
          ),
        sourceAudienceId: z
          .string()
          .optional()
          .describe(
            'With CREATE_LOOKALIKE: the saved audience to copy (adsTargetingSearchTool type audience)'
          ),
        country: z
          .string()
          .regex(/^[A-Z]{2}$/)
          .optional()
          .describe('With CREATE_LOOKALIKE: two letters, US'),
        percent: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe(
            'With CREATE_LOOKALIKE: 1 is the 1% of the country most like the audience, up to 10'
          ),
        undoOf: z
          .string()
          .optional()
          .describe('The id of the applied change this takes back'),
        findingId: z
          .string()
          .max(200)
          .optional()
          .describe('The account check finding this answers (its id)'),
        idempotencyKey: z
          .string()
          .regex(/^[A-Za-z0-9_.:-]+$/)
          .max(100)
          .optional()
          .describe(
            'The same key returns the same change instead of a new one'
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
          const error = AdsService.errorBody(AdsService.disabledError());
          return { output: { errors: error.message, error } };
        }

        const author = AdsService.agentAuthor(organization, inputData.reason);
        const proposal = {
          ...(inputData.idempotencyKey
            ? { idempotencyKey: inputData.idempotencyKey }
            : {}),
          ...(inputData.findingId ? { findingId: inputData.findingId } : {}),
        };
        const missing = (words: string) => ({ output: { errors: words } });

        // nothing is ever changed from a missing value
        if (inputData.action !== 'CREATE_LOOKALIKE' && !inputData.level) {
          return missing(`${inputData.action} needs level`);
        }
        if (
          inputData.action !== 'CREATE_LOOKALIKE' &&
          !inputData.entityId &&
          !(
            inputData.entityIds?.length &&
            (inputData.action === 'PAUSE' || inputData.action === 'ACTIVATE')
          )
        ) {
          return missing(
            `${inputData.action} needs entityId (entityIds only with PAUSE or ACTIVATE)`
          );
        }
        if (
          inputData.action === 'SET_BUDGET' &&
          (!inputData.budgetType ||
            !inputData.amount ||
            inputData.level === 'AD')
        ) {
          return missing(
            'SET_BUDGET needs budgetType and amount, on a CAMPAIGN or an ADSET'
          );
        }
        if (inputData.action === 'DUPLICATE' && !inputData.name) {
          return missing('DUPLICATE needs the name of the copy');
        }
        if (
          inputData.action === 'CREATE_LOOKALIKE' &&
          (!inputData.name ||
            !inputData.sourceAudienceId ||
            !inputData.country ||
            !inputData.percent)
        ) {
          return missing(
            'CREATE_LOOKALIKE needs name, sourceAudienceId, country and percent'
          );
        }

        try {
          const level = inputData.level!;
          const entityId = inputData.entityId!;
          switch (inputData.action) {
            case 'SET_BUDGET':
              return {
                output: await this._adsService.proposeBudget(
                  organizationId,
                  inputData.adAccountId,
                  author,
                  {
                    level: level as 'CAMPAIGN' | 'ADSET',
                    entityId,
                    type: inputData.budgetType!,
                    amount: inputData.amount!,
                    ...(inputData.from !== undefined
                      ? { from: inputData.from }
                      : {}),
                    ...(inputData.undoOf ? { undoOf: inputData.undoOf } : {}),
                    ...proposal,
                  }
                ),
              };
            case 'UPDATE':
              return {
                output: await this._adsService.proposeUpdate(
                  organizationId,
                  inputData.adAccountId,
                  author,
                  {
                    level,
                    entityId,
                    ...(inputData.name !== undefined
                      ? { name: inputData.name }
                      : {}),
                    ...(inputData.endTime === null
                      ? { removeEndTime: true }
                      : inputData.endTime
                      ? { endTime: inputData.endTime }
                      : {}),
                    ...(inputData.excludeLocations?.length
                      ? { excludeLocations: inputData.excludeLocations }
                      : {}),
                    ...(inputData.undoOf ? { undoOf: inputData.undoOf } : {}),
                    ...proposal,
                  }
                ),
              };
            case 'DUPLICATE':
              return {
                output: await this._adsService.proposeDuplicate(
                  organizationId,
                  inputData.adAccountId,
                  author,
                  { level, entityId, name: inputData.name!, ...proposal }
                ),
              };
            case 'CREATE_LOOKALIKE':
              return {
                output: await this._adsService.proposeLookalike(
                  organizationId,
                  inputData.adAccountId,
                  author,
                  {
                    name: inputData.name!,
                    sourceAudienceId: inputData.sourceAudienceId!,
                    country: inputData.country!,
                    percent: inputData.percent!,
                    ...proposal,
                  }
                ),
              };
          }

          const status =
            inputData.action === 'ACTIVATE'
              ? 'ACTIVE'
              : inputData.action === 'PAUSE'
              ? 'PAUSED'
              : 'ARCHIVED';
          if (inputData.entityIds?.length && status !== 'ARCHIVED') {
            return {
              output: await this._adsService.proposeBatchStatus(
                organizationId,
                inputData.adAccountId,
                author,
                {
                  level,
                  entityIds: [
                    ...inputData.entityIds,
                    ...(inputData.entityId ? [inputData.entityId] : []),
                  ],
                  status,
                }
              ),
            };
          }
          return {
            output: await this._adsService.proposeStatus(
              organizationId,
              inputData.adAccountId,
              author,
              {
                level,
                entityId,
                status,
                ...(inputData.undoOf ? { undoOf: inputData.undoOf } : {}),
                ...proposal,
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
