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
Use this to follow the changes made to ads through Postiz: proposed (waiting for a person to approve), approved, applied, failed or rejected, newest first, a page at a time. With an id it returns that one change with its details and what the ad network created.
Statuses: WAITING_FOR_POST (a promotion waiting for its post to be published), PROPOSED, APPROVED, APPLYING, APPLIED, REJECTED (an admin declined it: note says why, read it before proposing again), WITHDRAWN (whoever asked took it back), EXPIRED (nobody approved it within 14 days), DRIFTED (changed on the ad network since it was proposed, propose it again), FAILED (the error says why).
Each change says who asked (createdByName, or agentName) and who approved or rejected it, what it targets (target) and changes from (before) and to (set), what it adds to the spend (spend), warnings shown to whoever approved it, groupId when it was proposed with others, findingId when it answered an account check finding, and a week after it was applied, impact: its numbers the week before and after.
Filters: open, actor (agent or person), action, riskClass, groupId, from and to (days). limit (default 50, up to 200) and cursor: pass nextCursor back for the next page.
network true answers instead with what changed on the ad network itself from 'from' to 'to' (anyone, in the network's own manager or another app), for one adAccountId, where adsCapabilitiesTool history is true: read it before changing something a person just changed.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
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
        actor: z
          .enum(['agent', 'person'])
          .optional()
          .describe('Only the changes agents, or people, asked for'),
        action: z
          .enum([
            'PAUSE',
            'ACTIVATE',
            'SET_BUDGET',
            'ARCHIVE',
            'BOOST_POST',
            'CREATE_CAMPAIGN',
            'CREATE_AD',
            'DUPLICATE',
            'UPDATE',
            'CREATE_AUDIENCE',
          ])
          .optional(),
        riskClass: z
          .enum(['REDUCES_SPEND', 'NO_SPEND', 'ADDS_SPEND', 'DESTRUCTIVE'])
          .optional(),
        groupId: z
          .string()
          .optional()
          .describe('Only the changes proposed together'),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Created on or after this day, YYYY-MM-DD (UTC)'),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Created on or before this day, YYYY-MM-DD (UTC)'),
        network: z
          .boolean()
          .optional()
          .describe(
            "true: the ad network's own change history (needs adAccountId, from and to)"
          ),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z
          .string()
          .optional()
          .describe('nextCursor of the previous page'),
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
          if (inputData.network) {
            if (!inputData.adAccountId || !inputData.from || !inputData.to) {
              return {
                output: {
                  errors: 'network needs adAccountId, from and to',
                },
              };
            }
            const events = await this._adsService.history(
              organizationId,
              inputData.adAccountId,
              { from: inputData.from, to: inputData.to }
            );
            // who made each change (a person's name or email on some
            // networks) stays in Postiz: an agent gets what changed
            return {
              output: events.map((event) => ({ ...event, actor: undefined })),
            };
          }
          return {
            output: inputData.id
              ? await this._adsService.getChange(organizationId, inputData.id)
              : await this._adsService.getChanges(organizationId, {
                  adAccountId: inputData.adAccountId,
                  status: inputData.open ? 'open' : 'all',
                  limit: inputData.limit || 50,
                  ...(inputData.cursor ? { before: inputData.cursor } : {}),
                  ...(inputData.actor ? { actor: inputData.actor } : {}),
                  ...(inputData.action ? { action: inputData.action } : {}),
                  ...(inputData.riskClass
                    ? { riskClass: inputData.riskClass }
                    : {}),
                  ...(inputData.groupId ? { groupId: inputData.groupId } : {}),
                  ...(inputData.from ? { from: inputData.from } : {}),
                  ...(inputData.to ? { to: inputData.to } : {}),
                }),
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
