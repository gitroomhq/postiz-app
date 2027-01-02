import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import {
  IntegrationManager,
  socialIntegrationList,
  SocialPlatform,
} from '@gitroom/nestjs-libraries/integrations/integration.manager';
import {
  checkAuth,
  onPlatform,
} from '@gitroom/nestjs-libraries/chat/auth.context';

@Injectable()
export class IntegrationConnectTool implements AgentToolInterface {
  constructor(
    private _integrationService: IntegrationService,
    private _integrationManager: IntegrationManager
  ) {}
  name = 'integrationConnectTool';
  perPlatform = true;
  optionalOnSelfHosted = true;

  // a platform can have no provider that connects with a link
  available(platform?: SocialPlatform) {
    return !platform || !!this.linkable(platform).length;
  }

  private linkable(platform?: SocialPlatform) {
    return this._integrationManager
      .getLinkableSocialsIntegrations()
      .filter((p) => onPlatform(platform, p));
  }

  run(platform?: SocialPlatform) {
    const multiple = platform
      ? socialIntegrationList
          .filter(
            (p) => p.multiAdd && this.linkable(platform).includes(p.identifier)
          )
          .map((p) => p.identifier)
          .join(', ')
      : 'Facebook, Instagram, LinkedIn Page and Google My Business';

    return createTool({
      id: 'integrationConnectTool',
      mcp: {
        annotations: {
          title: 'Connect Channel',
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      description: platform
        ? `
Returns the URL of a Postiz page where the user adds (connects) a new ${
            platform.name
          } channel. The user opens it in a browser, reads what connecting the channel means, and continues to the platform to sign in and approve the access.
The channel is added only after the user completes that page. The URL works for one hour.
${
  multiple
    ? `For ${multiple}, allowMultiple lets one sign-in add several pages, accounts or locations, up to the channels left in the plan. Without it one is picked.`
    : 'One sign-in adds one channel.'
}
With a redirectUrl the browser is sent to that address once the channel is connected, or with the reason when connecting fails, and the Postiz page names that website before the user continues. Without it a user who is signed in to Postiz lands on their calendar, and anyone else sees a confirmation that the channel is connected.
Existing channels are not reconnected or refreshed. Channels that need an API key, an instance URL, a wallet or the browser extension are added from the Postiz dashboard.
If the URL cannot be created, the result contains output.errors explaining why.
`
        : `
Use this when the user wants to add (connect) a new social media channel to Postiz: an account, a profile, a page or a business page, for example a Facebook Page, a LinkedIn Page or Google My Business.
It returns the URL of a Postiz page. The user opens it in a browser, reads what connecting the channel means, and continues to the platform to sign in and approve the access.
The channel is added only after the user completes that page, and is listed with the other integrations afterwards. The URL works for one hour.
For ${multiple}, set allowMultiple to true when the user wants to add several pages, accounts or locations with one sign-in: they can then pick more than one there, up to the channels left in the plan, so list the integrations afterwards to see which were added. Without it one is picked.
With a redirectUrl the browser is sent to that address once the channel is connected, or with the reason when connecting fails, and the Postiz page names that website before the user continues. Without it a user who is signed in to Postiz lands on their calendar, and anyone else sees a confirmation that the channel is connected.
It cannot reconnect or refresh an existing channel. Platforms that need an API key, an instance URL, a wallet or the browser extension are added from the Postiz dashboard instead.
If the URL cannot be created, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        platform: z
          .string()
          .describe(
            `platform identifier (${this.linkable(platform).join(', ')})`
          ),
        redirectUrl: z
          .string()
          .optional()
          .describe(
            platform
              ? 'An http(s) URL, without a #fragment, the browser is sent to once the connection finishes, with "added" (the platform identifier) and "msg" (a short status text) added to its query string, or "failed" (the platform identifier) and "msg" (the reason) when it failed. It is an address given by the user or by the application they are in.'
              : 'An http(s) URL, without a #fragment, the browser is sent to once the connection finishes, with "added" (the platform identifier) and "msg" (a short status text) added to its query string, or "failed" (the platform identifier) and "msg" (the reason) when it failed. Use it only when the user or the application they are in gave an address to return to.'
          ),
        allowMultiple: z
          .boolean()
          .optional()
          .describe(
            platform
              ? multiple
                ? `Lets one sign-in add several pages, accounts or locations (${multiple}). Defaults to false.`
                : 'Has no effect for these channels'
              : 'Lets one sign-in add several pages, accounts or locations (Facebook, Instagram, LinkedIn Page, Google My Business). Other platforms ignore it. Defaults to false.'
          ),
      }),
      outputSchema: z.object({
        output: z
          .object({
            url: z.string(),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        if (!onPlatform(platform, inputData.platform)) {
          return { output: { errors: 'Integration not allowed' } };
        }

        try {
          return {
            output: await this._integrationService.createConnectLink(
              organizationId,
              inputData.platform,
              inputData.redirectUrl,
              inputData.allowMultiple
            ),
          };
        } catch (err) {
          // a platform that cannot be connected with a link, or a redirect URL
          // that is refused
          if (err instanceof HttpException) {
            return { output: { errors: err.message } };
          }
          throw err;
        }
      },
    });
  }
}
