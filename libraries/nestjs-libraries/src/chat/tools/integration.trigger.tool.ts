import {
  AgentToolInterface,
  ToolReturn,
} from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import {
  IntegrationManager,
  socialIntegrationList,
  SocialPlatform,
} from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { timer } from '@gitroom/helpers/utils/timer';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';

const outputSchema = z.object({
  output: z.union([
    z.array(z.record(z.string(), z.any())),
    z.record(z.string(), z.any()),
    z.string(),
  ]),
});

@Injectable()
export class IntegrationTriggerTool implements AgentToolInterface {
  constructor(
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _refreshIntegrationService: RefreshIntegrationService
  ) {}
  name = 'triggerTool';

  run() {
    return createTool({
      id: 'triggerTool',
      description: `Use this to call a provider helper function (a methodName from the integrationSchema callable tools) that fetches provider-specific data needed for settings, like ids or search results.
      Some helper functions require values provided by the user, like a word to search for. methodName is required [input:callable-tools].
      If provider auth is expired, this tool may refresh the stored integration token; if refresh fails, it marks the channel as needing reconnect and notifies the organization.`,
      mcp: {
        annotations: {
          title: 'Trigger Integration Tool',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      inputSchema: z.object({
        integrationId: z.string().describe('The id of the integration'),
        methodName: z
          .string()
          .describe(
            'The methodName from the `integrationSchema` functions in the tools array, required'
          ),
        dataSchema: z.array(
          z.object({
            key: z.string().describe('Name of the settings key to pass'),
            value: z.string().describe('Value of the key'),
          })
        ),
      }),
      outputSchema,
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        return this.callMethod(
          organizationId,
          inputData.integrationId,
          inputData.methodName,
          inputData.dataSchema.reduce(
            (all: Record<string, string>, current: { key: string; value: string }) => ({
              ...all,
              [current.key]: current.value,
            }),
            {} as Record<string, string>
          )
        );
      },
    });
  }

  // On the endpoints of a single platform every method is its own tool, instead
  // of the triggerTool
  platformTools(platform: SocialPlatform) {
    return this._integrationManager.getPlatformTools(platform).reduce(
      (all, current) => ({
        ...all,
        [current.name]: createTool({
          id: current.name,
          description: [
            `${current.description}.`,
            ...(current.providers.length === platform.providers.length
              ? []
              : [
                  `Only for channels whose platform is ${current.providers.join(
                    ' or '
                  )}.`,
                ]),
            "If the channel's authorization is expired, this tool may refresh the stored token; if the refresh fails, it marks the channel as needing reconnect and notifies the organization.",
          ].join('\n'),
          mcp: {
            annotations: {
              title: current.title,
              // like triggerTool: it can overwrite the token of the channel or
              // mark it as needing reconnect
              readOnlyHint: false,
              destructiveHint: true,
              idempotentHint: true,
              openWorldHint: true,
            },
          },
          inputSchema: z.object({
            integrationId: z
              .string()
              .describe('The id of the channel'),
            ...current.dataSchema.reduce(
              (fields, p) => ({
                ...fields,
                [p.key]: current.optional?.includes(p.key)
                  ? z.string().optional().describe(p.description)
                  : z.string().describe(p.description),
              }),
              {} as Record<string, z.ZodString | z.ZodOptional<z.ZodString>>
            ),
          }),
          outputSchema,
          execute: async (inputData, context) => {
            checkAuth(inputData, context);
            const organizationId = JSON.parse(
              (context?.requestContext as any)?.get('organization') as string
            ).id;
            const { integrationId, ...data } = inputData as Record<
              string,
              string
            >;

            return this.callMethod(
              organizationId,
              integrationId,
              current.methodName,
              data,
              platform
            );
          },
        }),
      }),
      {} as Record<string, ToolReturn>
    );
  }

  private async callMethod(
    organizationId: string,
    integrationId: string,
    methodName: string,
    data: Record<string, string>,
    platform?: SocialPlatform
  ) {
    const getIntegration =
      await this._integrationService.getIntegrationById(
        organizationId,
        integrationId
      );

    if (
      !getIntegration ||
      !onPlatform(platform, getIntegration.providerIdentifier)
    ) {
      throw new Error(
        'Integration not found, use integrationList to get a valid integration id'
      );
    }

    const integrationProvider = socialIntegrationList.find(
      (p) => p.identifier === getIntegration.providerIdentifier
    )!;

    if (!integrationProvider) {
      throw new Error(
        'Integration provider not found, use integrationList to get a valid integration id'
      );
    }

    const tools = this._integrationManager.getAllTools();
    if (
      // @ts-ignore
      !tools[integrationProvider.identifier].some(
        (p) => p.methodName === methodName
      ) ||
      // @ts-ignore
      !integrationProvider[methodName]
    ) {
      throw new Error(
        `Method "${methodName}" not found for this integration, use integrationSchema to get the callable tools`
      );
    }

    if (
      this._integrationService.pageNeverSelected(
        getIntegration,
        integrationProvider
      )
    ) {
      throw new Error(
        'The connection of this channel was not finished. Please finish connecting it and select the page or account to post to, then try again.'
      );
    }

    let refreshed = false;
    while (true) {
      try {
        // @ts-ignore
        const load = await integrationProvider[methodName](
          getIntegration.token,
          data,
          getIntegration.internalId,
          getIntegration
        );

        return { output: load };
      } catch (err) {
        if (err instanceof RefreshToken && !refreshed) {
          refreshed = true;
          const refresh = await this._refreshIntegrationService.refresh(
            getIntegration,
            err.message
          );

          if (!refresh) {
            throw new Error(
              'The channel was disconnected because its token expired, the user needs to reconnect it in Postiz'
            );
          }

          const { accessToken } = refresh;

          if (accessToken) {
            getIntegration.token = accessToken;

            if (integrationProvider.refreshWait) {
              await timer(10000);
            }

            continue;
          }
        }

        if (err instanceof RefreshToken) {
          throw new Error(
            'The provider rejected the credentials even after refreshing the token, the user needs to reconnect the channel in Postiz'
          );
        }

        console.error('MCP triggerTool failed:', {
          integration: getIntegration.id,
          provider: integrationProvider.identifier,
          methodName,
          error: (err as any)?.message,
          response: (err as any)?.details?.[0]?.json,
        });
        throw new Error(
          `Provider call failed: ${
            err instanceof Error && err.message
              ? err.message
              : 'unexpected error'
          }`
        );
      }
    }
  }
}
