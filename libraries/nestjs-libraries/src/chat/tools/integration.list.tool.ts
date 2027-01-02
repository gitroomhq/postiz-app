import {
  AgentToolInterface,
} from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import z from 'zod';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';

@Injectable()
export class IntegrationListTool implements AgentToolInterface {
  constructor(private _integrationService: IntegrationService) {}
  name = 'integrationList';
  perPlatform = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'integrationList',
      description: platform
        ? `Lists the ${platform.name} channels connected to Postiz that posts can be scheduled to. reconnectSuggested is true for a channel that still works but gets features released after it was connected once it is reconnected, from the reconnect marker on its avatar in the Postiz calendar. Posts to a channel with disabled or refreshNeeded set to true are not published until it is enabled or reconnected in the Postiz app.`
        : `This tool list available integrations to schedule posts to. Optionally pass a group id (from the groupList tool) to only list integrations belonging to that group. When reconnectSuggested is true the channel still works, but reconnecting it adds features released after it was connected: tell the user to open the Postiz calendar and click the reconnect marker on the channel's avatar to see what it adds. Posts to an integration with disabled or refreshNeeded set to true are not published until the user enables or reconnects it in the Postiz app`,
      inputSchema: z.object({
        group: z
          .string()
          .optional()
          .describe(
            platform
              ? 'Optional group (customer) id to filter the integrations'
              : 'Optional group (customer) id from the groupList tool to filter the integrations'
          ),
      }),
      mcp: {
        annotations: {
          title: 'List Integrations',
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      outputSchema: z.object({
        output: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            picture: z.string(),
            platform: z.string(),
            disabled: z.boolean().optional(),
            refreshNeeded: z.boolean().optional(),
            reconnectSuggested: z
              .boolean()
              .describe(
                'True when reconnecting the channel adds features released after it was connected, see the Postiz calendar'
              ),
          })
        ),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        return {
          output: (
            await this._integrationService.getIntegrationsList(organizationId)
          )
            .filter((p) => onPlatform(platform, p.providerIdentifier))
            .filter((p) => !inputData.group || p.customer?.id === inputData.group)
            .map((p) => ({
              name: p.customName || p.name,
              id: p.id,
              disabled: p.disabled,
              refreshNeeded: p.refreshNeeded,
              picture: p.picture || '/no-picture.jpg',
              platform: p.providerIdentifier,
              display: p.profile,
              type: p.type,
              reconnectSuggested: this._integrationService.reconnectSuggested(p),
              customer: p.customer
                ? {
                    id: p.customer.id,
                    name: p.customer.name,
                  }
                : undefined,
            })),
        };
      },
    });
  }
}
