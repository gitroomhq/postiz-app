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
export class AdCreateTool implements AgentToolInterface {
  constructor(private _adsService: AdsService) {}
  name = 'adCreateTool';
  optionalOnSelfHosted = true;

  // hidden until the ad networks approve the permissions (ADS_ENABLED)
  available() {
    return adsEnabled();
  }

  run() {
    return createTool({
      id: 'adCreateTool',
      mcp: {
        annotations: {
          title: 'Add Ad To Ad Set',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user wants a new ad in a campaign they already have: new text, an image or a video from the media library, a link and a call to action, added to one of its existing ad sets (X: ad groups, Pinterest: ad groups). The ad set keeps its budget, schedule and audience.
Find the ad set with adCampaignsListTool (level ADSET with the campaign's id), the identity (who the ad runs as) with adsCapabilitiesTool, and the media id with mediaListTool. To start a new campaign instead, use adCampaignCreateTool.
Always show the user the full plan (ad set, text, media, link, whether it starts running) and get their confirmation first.
The ad is created paused unless activate is true. On networks whose ads have no status of their own (X), an ad added to a running ad set runs at once. Spending changes wait for a person to approve them in Postiz unless the ad account's spend limit lets agents apply them; the result then has status PROPOSED and an approvalUrl to give the user. Follow its status with adChangesListTool.
If it can not be done, the result contains output.errors explaining why, and output.error {code, message, retryable, validValues} to act on: retryable errors (RATE_LIMITED, UNAVAILABLE) can be tried again later, validValues lists what is accepted instead, TOKEN_EXPIRED means the user connects the ad network again in Postiz.
`,
      inputSchema: z.object({
        adAccountId: z
          .string()
          .describe('The "id" of the ad account, from adAccountsListTool'),
        adSetId: z
          .string()
          .regex(/^[A-Za-z0-9_-]+$/)
          .max(100)
          .describe('The "id" of the ad set, from adCampaignsListTool'),
        name: z.string().max(200).describe('Name of the ad'),
        activate: z
          .boolean()
          .describe(
            "true turns the ad on once created (needs the user's approval in Postiz unless the spend limit lets agents apply); false creates it paused"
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
            output: await this._adsService.proposeAd(
              organizationId,
              inputData.adAccountId,
              AdsService.agentAuthor(organization, inputData.reason),
              inputData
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
