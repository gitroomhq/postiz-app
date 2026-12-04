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
Get the identity (who the ad runs as) and the goals with adsCapabilitiesTool, the media id with mediaListTool, and the locations with adsTargetingSearchTool.
Always show the user the full plan (text, media, link, budget, dates, audience, whether it starts spending) and get their confirmation first.
It creates a campaign, an ad set and an ad on the ad network, paused unless activate is true. The ad is only shown as an ad, never posted on the profile. Spending changes wait for a person to approve them in Postiz unless the ad account's spend limit lets agents apply them; the result then has status PROPOSED and an approvalUrl to give the user. Follow its status with adChangesListTool.
If it can not be done, the result contains output.errors explaining why.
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
          ageMin: z.number().int().min(13).max(65).optional(),
          ageMax: z.number().int().min(13).max(65).optional(),
          genders: z.array(z.enum(['male', 'female'])).optional(),
          interests: z
            .array(
              z.object({ id: z.string(), name: z.string(), type: z.string() })
            )
            .optional()
            .describe(
              'Options found with adsTargetingSearchTool (type interest)'
            ),
        }),
        declarations: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe(
            'The answer to every declaration adsCapabilitiesTool lists, by its id (for Meta: special_ad_categories, ["NONE"] when none applies). Ask the user, never assume'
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
            .max(1)
            .describe(
              'The "id" of one image or video of the media library (mediaListTool)'
            ),
        }),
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
