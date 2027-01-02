import { getAuth } from '@gitroom/nestjs-libraries/chat/async.storage';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';

export const checkAuth = (
  inputData: any,
  context: any
) => {
  const auth = getAuth();
  const authInfo = context?.mcp?.extra?.authInfo || auth;
  if (authInfo && context?.requestContext) {
    (context.requestContext as any).set(
      'organization',
      JSON.stringify(authInfo)
    );
    (context.requestContext as any).set('ui', 'false');
  }
};

// Whether a tool may touch a channel (or a post of a channel) of this provider:
// always, unless it runs on the MCP endpoint of a single platform
export const onPlatform = (
  platform: SocialPlatform | undefined,
  providerIdentifier?: string
) =>
  !platform ||
  (!!providerIdentifier && platform.providers.includes(providerIdentifier));
