import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

@Injectable()
export class AutomationDeleteTool implements AgentToolInterface {
  constructor(private _automationService: AutomationService) {}
  name = 'automationDeleteTool';

  available() {
    return automationsEnabled();
  }

  run() {
    return createTool({
      id: 'automationDeleteTool',
      mcp: {
        annotations: {
          title: 'Delete Automation',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      description: `
Use this when the user wants to delete a comment automation, by its "id".
It stops answering comments on every post and channel it ran on. The replies and private messages it already sent stay where they are.
The deletion cannot be undone.
If it can not be deleted, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the automation to delete'),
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

        try {
          return {
            output: await this._automationService.deleteAutomation(
              organizationId,
              inputData.id
            ),
          };
        } catch (err) {
          return {
            output: {
              errors:
                err instanceof HttpException
                  ? err.message
                  : 'Failed to delete the automation',
            },
          };
        }
      },
    });
  }
}
