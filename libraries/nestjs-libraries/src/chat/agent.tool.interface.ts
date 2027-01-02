import type { ToolAction } from '@mastra/core/tools';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';

export type ToolReturn = ToolAction<any, any, any, any, any, any>;

export interface AgentToolInterface {
  name: string;
  // needs an MCP host (e.g. renders a ui:// widget), so the in-app agent doesn't get it
  mcpOnly?: boolean;
  // a tool of a feature this install has not configured is left out everywhere
  available?(platform?: SocialPlatform): boolean;
  // a self-hosted instance without it can still connect through the cloud
  // relay, calling it there asks to update the instance
  optionalOnSelfHosted?: boolean;
  // also served by the MCP endpoints of a single platform: run() gets that
  // platform and must refuse the channels and posts of any other one (see
  // onPlatform). A tool without it is left out of those endpoints
  perPlatform?: boolean;
  // tools that exist only on the endpoints of a single platform, by name
  platformTools?(platform: SocialPlatform): Record<string, ToolReturn>;
  run(platform?: SocialPlatform): ToolReturn;
}
