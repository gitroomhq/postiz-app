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
export class AdCampaignCreateTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adCampaignCreateTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adCampaignCreateTool',
      mcp: {
        annotations: {
          title: 'Create Ad Campaign',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user wants a new ad campaign that is not a promoted post: new text, an image or a video from the media library, a link and a call to action.
Get the identity (who the ad runs as), the goals, the lead forms and website events (for LEADS and SALES: conversion) with adsCapabilitiesTool, the media id with mediaListTool, and the locations, interests and saved audiences with adsTargetingSearchTool. Several images make a carousel where media.max allows it, each card with its own headline and link (cards).
Always show the user the full plan (text, media, link, budget, dates, audience, whether it starts spending) and get their confirmation first.
It creates a campaign, an ad set and an ad on the ad network, paused unless activate is true. The ad is only shown as an ad, never posted on the profile. Spending changes wait for a person to approve them in Postiz unless the ad account's spend limit lets agents apply them; the result then has status PROPOSED and an approvalUrl to give the user. Follow its status with adChangesListTool.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        name: z.string().max(200).describe('Name of the campaign'),
        goal: z
          .enum([
            'AWARENESS',
            'TRAFFIC',
            'ENGAGEMENT',
            'VIDEO_VIEWS',
            'LEADS',
            'SALES',
          ])
          .describe(
            'What the campaign optimizes for, one of the goals adsCapabilitiesTool lists'
          ),
        budget: z.object({
          type: z.enum(['DAILY', 'LIFETIME']),
          amount: z
            .number()
            .positive()
            .max(100000000)
            .describe(
              "In the ad account's currency, main units (12.5 = 12.50)"
            ),
        }),
        schedule: z.object({
          startTime: z
            .string()
            .datetime({ offset: true })
            .optional()
            .describe('ISO 8601 date and time, empty to start once turned on'),
          endTime: z
            .string()
            .datetime({ offset: true })
            .optional()
            .describe(
              'ISO 8601 date and time, required with a LIFETIME budget'
            ),
        }),
        targeting: z.object({
          locations: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .min(1)
            .max(50)
            .describe(
              'Options found with adsTargetingSearchTool (type location), passed as returned'
            ),
          ageMin: z
            .number()
            .int()
            .min(13)
            .max(65)
            .optional()
            .describe('Within adsCapabilitiesTool targeting.ageRange'),
          ageMax: z
            .number()
            .int()
            .min(13)
            .max(65)
            .optional()
            .describe('Within targeting.ageRange; its max means and older'),
          genders: z.array(z.enum(['male', 'female'])).optional(),
          interests: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .optional()
            .describe(
              'Options found with adsTargetingSearchTool (type interest)'
            ),
          excludedLocations: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .max(50)
            .optional()
            .describe(
              'Locations to leave out (type location), where adsCapabilitiesTool targeting.excludeLocations'
            ),
          audiences: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .max(50)
            .optional()
            .describe(
              'Saved audiences to reach (adsTargetingSearchTool type audience), where targeting.audiences'
            ),
          excludedAudiences: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .max(50)
            .optional()
            .describe('Saved audiences to leave out (type audience)'),
        }),
        declarations: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe(
            'The answer to every declaration adsCapabilitiesTool lists, by its id (for Meta: special_ad_categories, ["NONE"] when none applies). Ask the user, never assume'
          ),
        conversion: z
          .object({
            eventId: z
              .string()
              .optional()
              .describe(
                'A website event id from adsCapabilitiesTool conversionEvents'
              ),
            leadFormId: z
              .string()
              .optional()
              .describe('A lead form id from adsCapabilitiesTool leadForms'),
          })
          .optional()
          .describe(
            'What LEADS and SALES count: one lead form (LEADS) or one website event. Only with those goals'
          ),
        activate: z
          .boolean()
          .describe(
            "true starts spending once created (needs the user's approval in Postiz unless the spend limit lets agents apply); false creates it paused"
          ),
        creative: z.object({
          identityId: z
            .string()
            .describe('An identity "id" from adsCapabilitiesTool'),
          text: z.string().max(5000).describe('The text of the ad'),
          headline: z.string().max(255).optional(),
          description: z.string().max(255).optional(),
          link: z
            .string()
            .url()
            .max(2000)
            .optional()
            .describe('Where the ad sends people'),
          callToAction: z
            .string()
            .optional()
            .describe('One of the calls to action adsCapabilitiesTool lists'),
          media: z
            .array(z.string())
            .max(10)
            .describe(
              'The "id" of an image or video of the media library (mediaListTool). Several images make a carousel, up to adsCapabilitiesTool media.max; a video is one ad on its own'
            ),
          cards: z
            .array(
              z.object({
                headline: z.string().max(255).optional(),
                link: z.string().url().max(2000).optional(),
              })
            )
            .max(10)
            .optional()
            .describe(
              "A carousel's cards, one for each media in the same order: each card's own headline and link"
            ),
        }),
        idempotencyKey: z
          .string()
          .regex(/^[A-Za-z0-9_.:-]+$/)
          .max(100)
          .optional()
          .describe(
            'The same key returns the same change instead of a new one'
          ),
        findingId: z
          .string()
          .max(200)
          .optional()
          .describe('The account check finding this answers (its id)'),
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

        try {
          return {
            output: await this._adsService.proposeCampaign(
              organizationId,
              inputData.adAccountId,
              AdsService.agentAuthor(organization, inputData.reason),
              inputData as any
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
