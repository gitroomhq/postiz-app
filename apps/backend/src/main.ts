import { initializeSentry } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
initializeSentry('backend', true);
import compression from 'compression';

import { loadSwagger } from '@gitroom/helpers/swagger/load.swagger';
import { json, raw, Request } from 'express';
import { Runtime } from '@temporalio/worker';
Runtime.install({ shutdownSignals: [] });

process.env.TZ = 'UTC';

import cookieParser from 'cookie-parser';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { PostValidationExceptionFilter } from '@gitroom/backend/api/routes/posts.validation.exception';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { ConfigurationChecker } from '@gitroom/helpers/configuration/configuration.checker';
import { startMcp } from '@gitroom/nestjs-libraries/chat/start.mcp';
import { trustedOrigins } from '@gitroom/backend/services/auth/auth.middleware';
import { hasMoreArrayItemsThan } from '@gitroom/helpers/utils/array.items.limit';

async function start() {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    // by request: the origins that may call depend on the path
    cors: (req: Request, callback) =>
      callback(null, {
        ...(!process.env.NOT_SECURED ? { credentials: true } : {}),
        allowedHeaders: [
          'Content-Type',
          'Authorization',
          'auth',
          'showorg',
          'impersonate',
          'x-postiz-org',
          'x-postiz-include-deleted',
          'x-copilotkit-runtime-client-gql-version',
        ],
        exposedHeaders: [
          'reload',
          'onboarding',
          'activate',
          'x-copilotkit-runtime-client-gql-version',
          ...(process.env.NOT_SECURED ? ['auth', 'showorg', 'impersonate'] : []),
        ],
        origin: trustedOrigins(req.url.split('?')[0]),
      }),
  });

  // Nothing the API serves may be shown inside another site's frame: the
  // Swagger page calls the API from the API's own origin with the visitor's
  // cookie, so an invisible frame could collect a signed-in user's clicks
  app.use((req: any, res: any, next: any) => {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  await startMcp(app);

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
    })
  );

  // CopilotKit only looks for "application/json" anywhere in the content
  // type, so text/plain;application/json would reach the agent from any site
  // as a simple request: the visitor's cookie, no CORS preflight. A real JSON
  // content type makes the browser ask CORS first
  app.use('/copilot/{*splat}', (req: any, res: any, next: any) => {
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ message: 'Expected application/json' });
    }
    next();
  });

  app.use(['/copilot/{*splat}', '/posts'], (req: any, res: any, next: any) => {
    json({ limit: '50mb' })(req, res, next);
  });

  // Refused before CopilotKit validates it, see MAX_REQUEST_ARRAY_ITEMS.
  // Attachments are strings and don't count.
  app.use('/copilot/{*splat}', (req: any, res: any, next: any) => {
    if (hasMoreArrayItemsThan(req.body)) {
      return res.status(413).json({ message: 'Too many items in the request' });
    }
    next();
  });

  // Meta delivers many comments in one automation webhook: the bytes are
  // kept as they came, the signature is checked over them and only then they
  // are parsed. Keep parsers wrapped like the one above: a json or urlencoded
  // parser registered directly makes Nest skip its global one.
  app.use('/public/automations', (req: any, res: any, next: any) => {
    raw({ type: '*/*', limit: '5mb' })(req, res, (err?: any) => {
      if (!err && Buffer.isBuffer(req.body)) {
        req.rawBody = req.body;
      }
      next(err);
    });
  });

  app.use(cookieParser());
  app.use(compression());
  app.useGlobalFilters(new SubscriptionExceptionFilter());
  app.useGlobalFilters(new PostValidationExceptionFilter());
  app.useGlobalFilters(new HttpExceptionFilter());

  loadSwagger(app);

  const port = process.env.PORT || 3000;

  try {
    await app.listen(port);

    // Keep idle connections open longer than the load balancer does (AWS ALB
    // idle timeout is 900s). Node's default of 5s lets the backend close a
    // connection the ALB is about to reuse, which the ALB returns as a 502.
    const server = app.getHttpServer();
    server.keepAliveTimeout = 905_000;
    server.headersTimeout = 906_000;

    console.log('Backend started successfully on port ' + port);

    checkConfiguration(); // Do this last, so that users will see obvious issues at the end of the startup log without having to scroll up.

    Logger.log(`🚀 Backend is running on: http://localhost:${port}`);
  } catch (e) {
    Logger.error(`Backend failed to start on port ${port}`, e);
  }
}

function checkConfiguration() {
  const checker = new ConfigurationChecker();
  checker.readEnvFromProcess();
  checker.check();

  if (checker.hasIssues()) {
    for (const issue of checker.getIssues()) {
      Logger.warn(issue, 'Configuration issue');
    }

    Logger.warn('Configuration issues found: ' + checker.getIssuesCount());
  } else {
    Logger.log('Configuration check completed without any issues');
  }
}

start();
