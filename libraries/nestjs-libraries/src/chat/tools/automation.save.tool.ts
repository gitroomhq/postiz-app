import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import { automationMatches } from '@gitroom/nestjs-libraries/dtos/automations/automation.dto';

@Injectable()
export class AutomationSaveTool implements AgentToolInterface {
  constructor(private _automationService: AutomationService) {}
  name = 'automationSaveTool';

  available() {
    return automationsEnabled();
  }

  run() {
    return createTool({
      id: 'automationSaveTool',
      mcp: {
        annotations: {
          title: 'Create or Update Automation',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user wants to create a comment automation, change one, pause it or turn it back on.
An automation answers the people who comment on a post: with a public reply to the comment, a private message to the commenter, or both. A person is answered by the same automation at most once a day.
Without an "id" it creates a new automation: "name", "platform" and "trigger" are needed, with at least one reply or private message text.
With an "id" it changes that automation: only the fields that are passed change, everything else stays as it is. The platform of an automation can not be changed.
Several texts can be passed for the reply and for the private message, one is picked at random every time.
A new automation is live right away unless "activated" is false. On an existing automation "activated" false pauses it and true turns it on.
It runs on the posts it is attached to, and on every post of the channels in "channels" that has no automation of its own.
If it can not be saved, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        id: z
          .string()
          .optional()
          .describe(
            'The "id" of the automation to change, left out to create a new one'
          ),
        name: z.string().min(1).max(100).optional(),
        platform: z
          .string()
          .optional()
          .describe('The platform identifier, needed for a new automation'),
        trigger: z
          .object({
            match: z
              .enum(automationMatches)
              .describe(
                'any: every comment, contains: a keyword anywhere in the comment, word: a keyword as a whole word, exact: the whole comment is a keyword'
              ),
            keywords: z
              .array(z.string().max(100))
              .max(50)
              .describe('The keywords to look for, empty when match is any'),
            exclude: z
              .array(z.string().max(100))
              .max(50)
              .optional()
              .describe('A comment with one of these words is not answered'),
          })
          .optional(),
        reply: z
          .array(z.string())
          .max(20)
          .optional()
          .describe('The public reply texts, an empty list removes the reply'),
        dm: z
          .array(z.string())
          .max(20)
          .optional()
          .describe(
            'The private message texts, an empty list removes the private message'
          ),
        channels: z
          .array(z.string())
          .max(100)
          .optional()
          .describe(
            'The ids of the channels it runs on for every post without an automation of its own, an empty list keeps it to the posts it is attached to'
          ),
        activated: z.boolean().optional(),
      }),
      outputSchema: z.object({
        output: z
          .object({
            id: z.string(),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        const { id, ...values } = inputData;

        try {
          if (id) {
            return {
              output: await this._automationService.changeAutomation(
                organizationId,
                id,
                values
              ),
            };
          }

          const { name, platform, trigger } = values;
          if (!name || !platform || !trigger) {
            return {
              output: {
                errors:
                  'A new automation needs a name, a platform and a trigger',
              },
            };
          }

          const saved = await this._automationService.createOrUpdateAutomation(
            organizationId,
            { ...values, name, platform, trigger }
          );

          return { output: { id: saved.id } };
        } catch (err) {
          // SubscriptionException (402) carries { section, action } and its
          // message is just "Subscription Exception", so translate it
          return {
            output: {
              errors:
                err instanceof HttpException && err.getStatus() === 402
                  ? 'Automations are not included in the subscription of this account'
                  : err instanceof HttpException
                  ? err.message
                  : 'Failed to save the automation',
            },
          };
        }
      },
    });
  }
}
