import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

@Injectable()
export class AutomationsListTool implements AgentToolInterface {
  constructor(private _automationService: AutomationService) {}
  name = 'automationsListTool';

  available() {
    return automationsEnabled();
  }

  run() {
    return createTool({
      id: 'automationsListTool',
      mcp: {
        annotations: {
          title: 'List Automations',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this when the user wants to see their comment automations, or before creating or changing one.
An automation answers the people who comment on a post: with a public reply to the comment, a private message to the commenter, or both.
It returns the platforms that can run automations with the actions each one supports (and the longest text an action accepts), and the automations of the workspace with how many people each one reached in the last 30 days.
`,
      inputSchema: z.object({}),
      outputSchema: z.object({
        output: z.object({
          platforms: z.array(
            z.object({
              identifier: z
                .string()
                .describe(
                  'The platform of a channel, an automation is made for one platform'
                ),
              name: z.string(),
              actions: z.array(
                z.object({
                  type: z
                    .string()
                    .describe(
                      'reply: a public reply to the comment, dm: a private message to the commenter'
                    ),
                  title: z.string(),
                  description: z.string(),
                  maxLength: z.number(),
                  linksClickable: z.boolean(),
                })
              ),
            })
          ),
          automations: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              platform: z.string(),
              activated: z.boolean().describe('false when it is paused'),
              channels: z
                .array(z.string())
                .describe(
                  'The channel ids it runs on for every post without an automation of its own, empty when it only runs on the posts it is attached to'
                ),
              trigger: z.object({
                match: z.string(),
                keywords: z.array(z.string()),
                exclude: z.array(z.string()),
              }),
              reply: z.array(z.string()),
              dm: z.array(z.string()),
              stats: z
                .object({
                  sent: z.number(),
                  failed: z.number(),
                  skipped: z.number(),
                })
                .describe('The last 30 days'),
            })
          ),
        }),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        return {
          output: {
            platforms: this._automationService.getPublicAutomationTypes(),
            automations: (
              await this._automationService.getAutomations(organizationId)
            ).map(({ createdAt, ...automation }) => automation),
          },
        };
      },
    });
  }
}
