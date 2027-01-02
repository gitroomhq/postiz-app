import { INestApplication } from '@nestjs/common';
import { adsEnabled } from '@gitroom/helpers/utils/ads.enabled';
import { Request, Response } from 'express';
import { MastraService } from '@gitroom/nestjs-libraries/chat/mastra.service';
import { LoadToolsService } from '@gitroom/nestjs-libraries/chat/load.tools.service';
import { AppResource, MCPServer, MCPServerResources } from '@mastra/mcp';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import {
  OAuthService,
  selfHostedRelayEnabled,
} from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';
import { runWithContext } from './async.storage';
import { createOAuthMiddleware } from './oauth-middleware';
import { UPLOAD_WIDGET_URI, uploadWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/upload.widget';
import { CLIPPING_WIDGET_URI, clippingWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/clipping.widget';
import { ANALYTICS_WIDGET_URI, analyticsWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/analytics.widget';
import { POSTS_WIDGET_URI, postsWidgetHtml } from '@gitroom/nestjs-libraries/chat/ui/posts.widget';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { McpRelayService } from '@gitroom/nestjs-libraries/chat/mcp.relay.service';
const fixAcceptHeader = (req: Request) => {
  const value = 'application/json, text/event-stream';
  req.headers.accept = value;
  const idx = req.rawHeaders.findIndex((h) => h.toLowerCase() === 'accept');
  if (idx !== -1) {
    req.rawHeaders[idx + 1] = value;
  } else {
    req.rawHeaders.push('Accept', value);
  }
};

// 2026-07-28 clients hold a subscriptions/listen stream open for the whole
// session, and the tool list never changes - the stream ends once the
// subscription had time to be acknowledged
const endListenStream = (req: Request, res: Response) => {
  if (req.headers['mcp-method'] !== 'subscriptions/listen') {
    return;
  }

  const timer = setTimeout(() => res.end(), 10000);
  res.on('close', () => clearTimeout(timer));
};

const openAiOAuthClientId = process.env.OPENAI_OAUTH_CLIENT_ID?.trim();
const enableOidcEmailClaims = Boolean(openAiOAuthClientId);
// The static app HubSpot agents connect with, see OAuthService
const hubspotOAuthClientId = process.env.HUBSPOT_OAUTH_CLIENT_ID?.trim();
const oauthScopes = [
  ...(enableOidcEmailClaims ? ['openid', 'email'] : []),
  'mcp:read',
  'mcp:write',
];

// A widget without preferredDisplayMode stays in the conversation. Claude
// reads it from _meta.ui (its own extension: the widget moves to the side
// panel), ChatGPT from _meta["openai/ui"], see withOpenAiMeta
type WidgetMeta = NonNullable<AppResource['meta']> & {
  preferredDisplayMode?: 'fullscreen';
};

export const startMcp = async (app: INestApplication) => {
  const mastraService = app.get(MastraService, { strict: false });
  const organizationService = app.get(OrganizationService, { strict: false });
  const oauthService = app.get(OAuthService, { strict: false });
  const loadToolsService = app.get(LoadToolsService, { strict: false });
  const mcpRelayService = app.get(McpRelayService, { strict: false });
  const integrationManager = app.get(IntegrationManager, { strict: false });

  // platform: the one of a single-platform endpoint, see oauthResources
  const resolveAuth = async (token: string, platform?: string) => {
    if (token.startsWith('pos_')) {
      const authorization = await oauthService.getOrgByOAuthToken(
        token,
        platform
      );
      if (!authorization) return null;
      // the app and the person behind the agent, kept on what it changes
      // (ads); tools only read the organization's id
      return {
        ...authorization.organization,
        mcpAgent: {
          // what an admin lets this agent do with ads is kept per app
          id: authorization.oauthAppId,
          name: authorization.oauthApp.name,
          userId: authorization.userId,
        },
      };
    }
    return organizationService.getOrgByApiKey(token);
  };

  // PublicAuthMiddleware refuses an organization without a subscription. The
  // keyed endpoints below take the same API key and also serve the agent
  // (ask_postiz), so they refuse it too
  const noSubscription = (org: { subscription?: unknown }) =>
    !!process.env.STRIPE_SECRET_KEY && !org.subscription;

  // psh_ tokens: a self-hosted Postiz this server relays to (McpRelayService)
  const resolveSelfHosted = (token: string) =>
    oauthService.getSelfHostedByAccessToken(token);

  const mastra = await mastraService.mastra();
  const agent = mastra.getAgent('postiz');
  const agentTools = await agent.listTools();
  const tools = {
    ...agentTools,
    // tools that only make sense inside an MCP host (ui:// widgets)
    ...(await loadToolsService.loadTools(true)),
  };

  // The Claude connector directory does not accept AI media generation tools,
  // so the directory-facing endpoint hides them. Direct connections
  // (/mcp, /mcp/:id, /sse/:id) and the ChatGPT app keep the full toolset.
  // The ads tools wait for the ad networks' permission reviews and for the
  // directories' own review: the directory-facing endpoints (Claude and
  // ChatGPT) leave them out, direct connections get them when ADS_ENABLED
  const adsTools = [
    'adAccountsListTool',
    'adsConnectTool',
    'adsCapabilitiesTool',
    'adsResultsTool',
    'adCampaignsListTool',
    'adsTargetingSearchTool',
    'adChangeProposeTool',
    'promotePostTool',
    'adCampaignCreateTool',
    'adCreateTool',
    'adChangesListTool',
    'adSpendLimitTool',
  ];
  const without = <T extends Record<string, unknown>>(
    source: T,
    hidden: string[]
  ) =>
    Object.fromEntries(
      Object.entries(source).filter(([name]) => !hidden.includes(name))
    ) as T;

  const claudeHiddenTools = [
    ...adsTools,
    'generateImageTool',
    'generateVideoTool',
    'videoStatusTool',
    'generateVideoOptions',
    'videoFunctionTool',
    // clipping renders new videos (AI picked cuts, burned-in captions)
    'clippingTool',
    'clippingStatusTool',
    'clippingWidgetTicketTool',
  ];
  const withoutClaudeHidden = <T extends Record<string, unknown>>(source: T) =>
    without(source, claudeHiddenTools);
  const claudeTools = withoutClaudeHidden(tools);

  const backendUrl = process.env.NEXT_PUBLIC_OVERRIDE_BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL;
  // this runs before the backend listens: a bucket url that doesn't parse only
  // costs the widget its thumbnails, never the boot
  let storageOrigin: string | undefined;
  try {
    storageOrigin = new URL(UploadFactory.createStorage().publicUrl!('')).origin;
  } catch (err) {}
  // the platform icons are served by the app
  const frontendOrigin = new URL(process.env.FRONTEND_URL!).origin;

  // MCP Apps widgets (ui:// resources). They run in the host's sandboxed iframe,
  // which can only reach the domains listed in the csp
  const appResources: Record<string, AppResource & { html: string; meta: WidgetMeta }> = {
    [UPLOAD_WIDGET_URI]: {
      name: 'Upload Media',
      description: 'Upload an image or video from the device to the media library',
      html: uploadWidgetHtml(backendUrl!),
      meta: {
        csp: { connectDomains: [new URL(backendUrl!).origin] },
        // the "Copy link" button of the uploaded media
        permissions: { clipboardWrite: {} },
        prefersBorder: true,
        preferredDisplayMode: 'fullscreen',
      },
    },
    [ANALYTICS_WIDGET_URI]: {
      name: 'Analytics',
      description: 'The analytics of a channel or of a post, as tiles and a chart',
      html: analyticsWidgetHtml(process.env.FRONTEND_URL!),
      meta: {
        // the platform icon of a post comes from the app
        csp: { resourceDomains: [frontendOrigin] },
        prefersBorder: true,
        preferredDisplayMode: 'fullscreen',
      },
    },
    [POSTS_WIDGET_URI]: {
      name: 'Posts',
      description: 'Posts listed or just created, by day, with a link to their preview',
      html: postsWidgetHtml(process.env.FRONTEND_URL!),
      meta: {
        // the platform icons come from the app, the pictures of the posts and
        // of the channels from wherever the storage serves files; a channel
        // picture on Cloudflare Images is kept there (IntegrationService)
        csp: {
          resourceDomains: [
            frontendOrigin,
            ...(storageOrigin && storageOrigin !== frontendOrigin ? [storageOrigin] : []),
            'https://imagedelivery.net',
          ],
        },
        // no frame: the widget is transparent and its tiles take the host's
        // colors, so it sits in the conversation like the host's own cards
        prefersBorder: false,
        // created posts open big; postsListTool shares the widget, so a list
        // opens big too, also the lookup before an edit or post analytics
        preferredDisplayMode: 'fullscreen',
      },
    },
    ...(UploadFactory.clippingEnabled()
      ? {
          [CLIPPING_WIDGET_URI]: {
            name: 'Video Clipping',
            description: 'Progress of a video clipping and the clips it made',
            html: clippingWidgetHtml(backendUrl!),
            meta: {
              csp: {
                connectDomains: [new URL(backendUrl!).origin],
                // the thumbnails of the clips live wherever the storage serves files
                ...(storageOrigin ? { resourceDomains: [storageOrigin] } : {}),
              },
              // the "Copy link" button of a clip
              permissions: { clipboardWrite: {} },
              prefersBorder: true,
              preferredDisplayMode: 'fullscreen',
            },
          },
        }
      : {}),
  };

  // ChatGPT reads its own widget settings from _meta["openai/ui"] of the
  // resources/read item, and appResources can only write _meta.ui. The same
  // widgets are registered again as plain resources with both keys: Mastra
  // serves a uri from `resources` before the one from `appResources` (which
  // stays: it is what advertises the MCP Apps extension).
  // Without an openai/ui ChatGPT opens a widget inline; with one it picks
  // fullscreen unless the preference says otherwise, so a widget that stays
  // in the conversation gets none
  const withOpenAiMeta = (widgets: typeof appResources): MCPServerResources => ({
    listResources: async () =>
      Object.entries(widgets).map(([uri, widget]) => ({
        uri,
        name: widget.name,
        description: widget.description,
        // the MCP Apps mime type appResources uses
        mimeType: 'text/html;profile=mcp-app',
        _meta: {
          ui: widget.meta,
          ...(widget.meta.preferredDisplayMode
            ? { 'openai/ui': { preferredDisplayMode: widget.meta.preferredDisplayMode } }
            : {}),
        },
      })),
    getResourceContent: async ({ uri }) => ({ text: widgets[uri].html }),
  });
  const openAiResources = withOpenAiMeta(appResources);

  const serverConfig = {
    name: 'Postiz MCP',
    version: '1.0.0',
    tools,
    agents: { postiz: agent },
    appResources,
    resources: openAiResources,
  };

  const server = new MCPServer({ ...serverConfig, protocolVersion: '2026-07-28' });

  // The directory-facing servers don't register the agent - it would be
  // exposed as an annotation-less catch-all ask_postiz tool, which the
  // ChatGPT and Claude directory reviews reject
  const oauthServer = new MCPServer({
    name: 'Postiz MCP',
    version: '1.0.0',
    protocolVersion: '2026-07-28',
    tools,
    appResources,
    resources: openAiResources,
  });

  // the ChatGPT app submission's endpoints, without the ads tools
  const chatgptServer = new MCPServer({
    name: 'Postiz MCP',
    version: '1.0.0',
    protocolVersion: '2026-07-28',
    tools: without(tools, adsTools),
    appResources,
    resources: openAiResources,
  });

  // An ads-only server for agents that manage ads (fewer tools to choose
  // from): the ads tools and what they need (posts to promote, the media
  // library). Same OAuth as the others, never listed in a directory, only
  // where ads are on.
  const adsServer = new MCPServer({
    name: 'Postiz Ads MCP',
    version: '1.0.0',
    protocolVersion: '2026-07-28',
    tools: Object.fromEntries(
      Object.entries(tools).filter(([name]) =>
        [...adsTools, 'postsListTool', 'mediaListTool', 'integrationList'].includes(
          name
        )
      )
    ) as typeof tools,
  });

  // a widget of a hidden tool is hidden with it, and ChatGPT never connects
  // here, so the widgets keep only their _meta.ui (no openAiResources)
  const { [CLIPPING_WIDGET_URI]: hiddenWidget, ...claudeAppResources } = appResources;

  const claudeOauthServer = new MCPServer({
    name: 'Postiz MCP',
    version: '1.0.0',
    protocolVersion: '2026-07-28',
    tools: claudeTools,
    appResources: claudeAppResources,
  });

  // Self-hosted connections, built from the agent tools so the ui:// widgets
  // (which upload to this server) are left out
  let selfHostedServer: MCPServer | undefined;
  let chatgptSelfHostedServer: MCPServer | undefined;
  let claudeSelfHostedServer: MCPServer | undefined;
  if (selfHostedRelayEnabled()) {
    const selfHostedTools = mcpRelayService.tools(agentTools);
    selfHostedServer = new MCPServer({
      name: 'Postiz MCP',
      version: '1.0.0',
      protocolVersion: '2026-07-28',
      tools: selfHostedTools,
    });
    chatgptSelfHostedServer = new MCPServer({
      name: 'Postiz MCP',
      version: '1.0.0',
      protocolVersion: '2026-07-28',
      tools: without(selfHostedTools, adsTools),
    });
    claudeSelfHostedServer = new MCPServer({
      name: 'Postiz MCP',
      version: '1.0.0',
      protocolVersion: '2026-07-28',
      tools: withoutClaudeHidden(selfHostedTools),
    });
  }

  // Two RFC 8414 path-based issuers backed by the same endpoints and code.
  // /mcp-oauth-chatgpt is what the ChatGPT app submission points at: it does
  // not advertise a registration_endpoint, so the OpenAI builder defaults to
  // the pre-defined client credentials instead of DCR (a fresh path, because
  // OpenAI kept serving its cached copy of the old /mcp-oauth metadata).
  // /mcp-oauth-dynamic keeps DCR for Claude, Cursor and every other
  // self-registering client.
  // HubSpot agents follow the 2025-03-26 MCP authorization spec: they read the
  // metadata from the domain root of the MCP url (no path issuer), connect with
  // a pre-registered client instead of DCR and require the refresh_token
  // grant, so the root is answered only when that client is configured
  const authorizationServers: Record<string, { issuer: string; registration: boolean; refresh: boolean }> = {
    '/mcp-oauth-chatgpt': {
      issuer: new URL('/mcp-oauth-chatgpt', process.env.NEXT_PUBLIC_BACKEND_URL!).toString(),
      registration: false,
      refresh: false,
    },
    '/mcp-oauth-dynamic': {
      issuer: new URL('/mcp-oauth-dynamic', process.env.NEXT_PUBLIC_BACKEND_URL!).toString(),
      registration: true,
      refresh: false,
    },
    ...(hubspotOAuthClientId
      ? {
          '/': {
            issuer: new URL(process.env.NEXT_PUBLIC_BACKEND_URL!).origin,
            registration: false,
            refresh: true,
          },
        }
      : {}),
  };

  const authorizationServerMetadata = (server: { issuer: string; registration: boolean; refresh: boolean }) => ({
    // RFC 8414: metadata served at /.well-known/oauth-authorization-server/<path>
    // belongs to the path-based issuer <backend>/<path>
    issuer: server.issuer,
    authorization_endpoint: `${process.env.FRONTEND_URL}/oauth/authorize`,
    token_endpoint: `${backendUrl}/oauth/token`,
    ...(server.registration && {
      registration_endpoint: `${backendUrl}/oauth/register`,
    }),
    ...(enableOidcEmailClaims && {
      userinfo_endpoint: `${backendUrl}/oauth/userinfo`,
    }),
    response_types_supported: ['code'],
    grant_types_supported: server.refresh
      ? ['authorization_code', 'refresh_token']
      : ['authorization_code'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: oauthScopes,
  });

  // Every OAuth-protected MCP path is its own RFC 9728 protected resource
  // (the token endpoint ignores the RFC 8707 resource param, so the issuers
  // above cover all of them)
  const createResourceMiddleware = (mcpPath: string, authorizationServer: string, platform?: string) =>
    createOAuthMiddleware({
      oauth: {
        resource: new URL(mcpPath, process.env.NEXT_PUBLIC_BACKEND_URL!).toString(),
        authorizationServers: [authorizationServers[authorizationServer].issuer],
        scopesSupported: oauthScopes,
        validateToken: async (token: string) => {
          const org = token.startsWith('psh_')
            ? await resolveSelfHosted(token)
            : await resolveAuth(token, platform);
          if (!org) {
            return { valid: false, error: 'invalid_token', errorDescription: 'Invalid API Key or OAuth token' };
          }
          return { valid: true, subject: token };
        },
      },
      mcpPath,
    });

  const oauthResources: Record<
    string,
    {
      middleware: ReturnType<typeof createOAuthMiddleware>;
      mcpServer: MCPServer;
      selfHostedServer?: MCPServer;
      platform?: string;
    }
  > = {
    // ChatGPT app submission (pre-defined client credentials, no DCR)
    '/mcp-oauth-chatgpt': { middleware: createResourceMiddleware('/mcp-oauth-chatgpt', '/mcp-oauth-chatgpt'), mcpServer: chatgptServer, selfHostedServer: chatgptSelfHostedServer },
    // Former ChatGPT path, kept for connectors that were created against it
    '/mcp-oauth': { middleware: createResourceMiddleware('/mcp-oauth', '/mcp-oauth-dynamic'), mcpServer: chatgptServer, selfHostedServer: chatgptSelfHostedServer },
    // Claude connector directory submission
    '/mcp-oauth-claude': { middleware: createResourceMiddleware('/mcp-oauth-claude', '/mcp-oauth-dynamic'), mcpServer: claudeOauthServer, selfHostedServer: claudeSelfHostedServer },
    // Clients that register themselves through DCR (/oauth/register) - not
    // directory-reviewed, so they get the full toolset (media generation included)
    '/mcp-oauth-dynamic': { middleware: createResourceMiddleware('/mcp-oauth-dynamic', '/mcp-oauth-dynamic'), mcpServer: oauthServer, selfHostedServer },
    // Agents that only manage ads (ADS_ENABLED), not directory-reviewed
    ...(adsEnabled()
      ? { '/mcp-oauth-ads': { middleware: createResourceMiddleware('/mcp-oauth-ads', '/mcp-oauth-dynamic'), mcpServer: adsServer } }
      : {}),
  };

  // The same two endpoints for every platform (/mcp-oauth-dynamic-linkedin,
  // /mcp-oauth-claude-linkedin): scheduling and analytics of its channels only.
  // The tools are built for the platform, and one that can't be limited to it
  // (media generation, clipping) is left out, so both serve the same tools.
  // No self-hosted server: an instance can't limit a connection to a platform
  for (const platform of integrationManager.getPlatforms()) {
    const platformServer = new MCPServer({
      name: `Postiz MCP - ${platform.name}`,
      version: '1.0.0',
      protocolVersion: '2026-07-28',
      tools: {
        ...(await loadToolsService.loadTools(false, platform)),
        ...(await loadToolsService.loadTools(true, platform)),
      },
      appResources: claudeAppResources,
      resources: withOpenAiMeta(claudeAppResources),
    });

    // Its own issuer: clients register once per issuer, and a client holds one
    // token per organization, so connecting a second platform with the same
    // registration would disconnect the first one
    const issuerPath = `/mcp-oauth-dynamic-${platform.identifier}`;
    authorizationServers[issuerPath] = {
      issuer: new URL(issuerPath, process.env.NEXT_PUBLIC_BACKEND_URL!).toString(),
      registration: true,
      refresh: false,
    };

    for (const path of ['/mcp-oauth-dynamic', '/mcp-oauth-claude']) {
      const mcpPath = `${path}-${platform.identifier}`;
      oauthResources[mcpPath] = {
        middleware: createResourceMiddleware(mcpPath, issuerPath, platform.identifier),
        mcpServer: platformServer,
        platform: platform.identifier,
      };
    }
  }

  if (process.env.OPENAI_APP_CHALLANGE) {
    app.use('/.well-known/openai-apps-challenge', (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/plain');
      res.send(process.env.OPENAI_APP_CHALLANGE);
    });
  }

  // Muse connector verification: the challenge token is both the last path
  // segment and the value of the plain-text file
  const museChallenge = process.env.MUSE_CHALLENGE?.trim();
  if (museChallenge) {
    app.use('/.well-known/muse-challenge', (req: Request, res: Response, next: () => void) => {
      if (req.path !== `/${museChallenge}`) {
        next();
        return;
      }

      res.setHeader('Content-Type', 'text/plain');
      res.send(`muse-challenge=${museChallenge}`);
    });
  }

  app.use('/.well-known/oauth-protected-resource', async (req: Request, res: Response, next: () => void) => {
    // Only the paths in oauthResources are OAuth-protected.
    // Answering discovery on any other path (including the root, which clients
    // fall back to) makes them demand OAuth for /mcp/:id too
    const resource = oauthResources[req.path];
    if (!resource) {
      next();
      return;
    }

    const url = new URL('/.well-known/oauth-protected-resource', process.env.NEXT_PUBLIC_BACKEND_URL);
    await resource.middleware(req, res, url);
  });

  app.use('/.well-known/oauth-authorization-server', async (req: Request, res: Response, next: () => void) => {
    const server = authorizationServers[req.path];
    if (!server) {
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.writeHead(204);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'max-age=3600');
    res.json(authorizationServerMetadata(server));
  });

  app.use('/.well-known/openid-configuration', async (req: Request, res: Response, next: () => void) => {
    const server = authorizationServers[req.path];
    // the root issuer is HubSpot's, which never gets email claims
    if (!server || !enableOidcEmailClaims || req.path === '/') {
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.writeHead(204);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'max-age=3600');
    res.json({
      ...authorizationServerMetadata(server),
      subject_types_supported: ['public'],
      claims_supported: ['sub', 'email', 'email_verified'],
    });
  });

  app.use(Object.keys(oauthResources), async (req: Request, res: Response, next: () => void) => {
    // Skip if this is the /mcp/:id route
    if (req.path !== '/' && req.path !== '') {
      next();
      return;
    }

    // baseUrl is the mount path that matched, e.g. /mcp-oauth-claude (Express
    // matches any letter case)
    const mcpPath = req.baseUrl.toLowerCase();
    const { middleware, mcpServer, selfHostedServer, platform } = oauthResources[mcpPath];
    const url = new URL(mcpPath, process.env.NEXT_PUBLIC_BACKEND_URL);

    const result = await middleware(req, res, url);
    if (!result.proceed) return;

    const token = result.tokenValidation?.subject;
    // a self-hosted connection has no organization here
    const selfHosted = token!.startsWith('psh_');
    const relay = selfHosted ? await resolveSelfHosted(token!) : undefined;
    const auth = selfHosted ? undefined : await resolveAuth(token!, platform);
    if (!auth && !(relay && selfHostedServer)) {
      res.status(401).json({ error: 'invalid_token', error_description: 'Could not resolve organization' });
      return;
    }

    endListenStream(req, res);
    fixAcceptHeader(req);
    await runWithContext({ requestId: token!, auth, relay: relay || undefined }, async () => {
      await (relay ? selfHostedServer! : mcpServer).startHTTP({
        url: url,
        httpPath: url.pathname,
        options: {
          serverless: true,
        },
        req,
        res,
      });
    });
  });

  app.use('/mcp', async (req: Request, res: Response, next: () => void) => {
    // Skip if this is the /mcp/:id route
    if (req.path !== '/' && req.path !== '') {
      next();
      return;
    }

    // @ts-ignore
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
      return;
    }

    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      res.status(401).send('Missing Authorization header');
      return;
    }

    // @ts-ignore
    req.auth = await resolveAuth(token);
    // @ts-ignore
    if (!req.auth) {
      res.status(401).send('Invalid API Key or OAuth token');
      return;
    }

    // @ts-ignore
    if (noSubscription(req.auth)) {
      res.status(402).send('No subscription found');
      return;
    }

    const url = new URL('/mcp', process.env.NEXT_PUBLIC_BACKEND_URL);

    endListenStream(req, res);
    fixAcceptHeader(req);
    // @ts-ignore
    await runWithContext({ requestId: token, auth: req.auth }, async () => {
      await server.startHTTP({
        url,
        httpPath: url.pathname,
        options: {
          serverless: true,
        },
        req,
        res,
      });
    });
  });

  app.use('/mcp/:id', async (req: Request, res: Response) => {
    // @ts-ignore
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
      return;
    }

    // @ts-ignore
    req.auth = await organizationService.getOrgByApiKey(req.params.id);
    // @ts-ignore
    if (!req.auth) {
      res.status(400).send('Invalid API Key');
      return;
    }

    // @ts-ignore
    if (noSubscription(req.auth)) {
      res.status(402).send('No subscription found');
      return;
    }

    const url = new URL(
      `/mcp/${req.params.id}`,
      process.env.NEXT_PUBLIC_BACKEND_URL
    );

    endListenStream(req, res);
    fixAcceptHeader(req);
    await runWithContext(
      // @ts-ignore
      { requestId: req.params.id, auth: req.auth },
      async () => {
        await server.startHTTP({
          url,
          httpPath: url.pathname,
          options: {
            serverless: true,
          },
          req,
          res,
        });
      }
    );
  });

  app.use(['/sse/:id', '/message/:id'], async (req: Request, res: Response) => {
    // @ts-ignore
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
      return;
    }

    // @ts-ignore
    req.auth = await organizationService.getOrgByApiKey(req.params.id);
    // @ts-ignore
    if (!req.auth) {
      res.status(400).send('Invalid API Key');
      return;
    }

    // @ts-ignore
    if (noSubscription(req.auth)) {
      res.status(402).send('No subscription found');
      return;
    }

    const url = new URL(req.originalUrl, process.env.NEXT_PUBLIC_BACKEND_URL);

    await runWithContext(
      // @ts-ignore
      { requestId: req.params.id, auth: req.auth },
      async () => {
        await new MCPServer(serverConfig).startSSE({
          url,
          ssePath: `/sse/${req.params.id}`,
          messagePath: `/message/${req.params.id}`,
          req,
          res,
        });
      }
    );
  });
};
