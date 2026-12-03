import * as Sentry from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import { capitalize } from 'lodash';
import { redactLogAttributes } from '@gitroom/helpers/utils/redact.log.attributes';

export const setSentryUserContext = (params: {
  userId?: string;
  email?: string;
  orgId?: string;
  paymentId?: string | null;
}) => {
  try {
    if (params.userId) {
      Sentry.setUser({
        id: params.userId,
        ...(params.email ? { email: params.email } : {}),
      });
      Sentry.setTag('user.id', params.userId);
    } else {
      Sentry.setUser(null);
    }
    if (params.email) {
      // 'user' itself is a reserved tag key - Sentry discards it if set directly
      Sentry.setTag('user.email', params.email);
    }
    if (params.orgId) {
      Sentry.setTag('organization', params.orgId);
      Sentry.setTag('organization.id', params.orgId);
    }
    if (params.paymentId?.startsWith('cus_')) {
      Sentry.setTag('stripe.customer_id', params.paymentId);
    }
  } catch (err) {
    /* never let telemetry break a request */
  }
};

// Some platforms (Meta among them) take the access token in the query string,
// and Sentry records request urls in breadcrumbs, spans, events and logs.
// A recorded query string can start with the parameter and can be encoded,
// a token response is JSON, and JSON logged inside an object arrives escaped.
const secretNames =
  'access_token|refresh_token|client_secret|fb_exchange_token|input_token|hub\\.verify_token';
const secretParams = new RegExp(
  String.raw`((?:^|[?&\s/#;"]|%3[Ff]|%26)(?:${secretNames})(?:=|%3[Dd]))(?:[^&#\s"'%\\]|%(?!2[36])[0-9A-Fa-f]{2})*`,
  'gi'
);
const secretJson = new RegExp(
  String.raw`(\\{0,7}"(?:${secretNames})\\{0,7}"\s*:\s*\\{0,7}")[^"\\]*`,
  'gi'
);
// a secret kept under its own key ({ access_token: '...' })
const secretKey = new RegExp(`^(?:${secretNames})$`, 'i');

const isPlain = (value: any) =>
  Array.isArray(value) ||
  (!!value &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));

// Returns a scrubbed copy where something changed, never writes into the
// objects it gets: Sentry hands over its own internals and the arguments the
// app passed to console.*. Only plain objects and arrays are walked.
export const scrubSecrets = <T>(
  value: T,
  depth = 0,
  budget = { left: 10000 }
): T => {
  if (--budget.left < 0) {
    return value;
  }
  if (typeof value === 'string') {
    return value
      .replace(secretParams, '$1[Filtered]')
      .replace(secretJson, '$1[Filtered]') as T;
  }
  if (depth > 6 || !isPlain(value)) {
    return value;
  }

  const source = value as any;
  const keys = Array.isArray(source)
    ? source.slice(0, 500).map((_, i) => i)
    : Object.keys(source).slice(0, 500);
  let copy: any;
  for (const key of keys) {
    // the SDK's own state is never sent, and every span of a transaction
    // already went through beforeSendSpan (they would use up the budget)
    if (
      key === 'sdkProcessingMetadata' ||
      (depth === 0 && key === 'spans' && source.type === 'transaction')
    ) {
      continue;
    }
    const item = source[key];
    const scrubbed =
      typeof key === 'string' &&
      secretKey.test(key) &&
      (typeof item === 'string' || typeof item === 'number')
        ? '[Filtered]'
        : scrubSecrets(item, depth + 1, budget);
    if (scrubbed !== item) {
      copy = copy || (Array.isArray(source) ? [...source] : { ...source });
      copy[key] = scrubbed;
    }
  }
  return (copy || value) as T;
};

// The arguments console.* got are stored as they are and only turned into
// strings after beforeSendLog, at any depth: every object is turned into what
// will be sent first, and that is scrubbed
const asSentValue = (value: any) => {
  if (!value || typeof value !== 'object') {
    return value;
  }
  try {
    return Array.isArray(value)
      ? JSON.parse(JSON.stringify(value))
      : JSON.stringify(value) ?? '';
  } catch (err) {
    return Array.isArray(value) ? value : '';
  }
};

// a typed attribute ({ value, unit }) keeps its shape
const asSent = (value: any) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).includes('value')
    ? {
        value: asSentValue(value.value),
        ...(typeof value.unit === 'string' ? { unit: value.unit } : {}),
      }
    : asSentValue(value);

const scrubbedLog = (log: any) => {
  try {
    return scrubSecrets({
      ...log,
      // Sentry.logger.fmt gives a String object, sent as its text
      ...(log.message && typeof log.message === 'object'
        ? { message: String(log.message) }
        : {}),
      ...(log.attributes
        ? {
            attributes: redactLogAttributes(
              Object.fromEntries(
                Object.entries(log.attributes).map(([key, value]) => {
                  try {
                    return [key, asSent(value)];
                  } catch (err) {
                    return [key, ''];
                  }
                })
              )
            ),
          }
        : {}),
    });
  } catch (err) {
    return log;
  }
};

// a scrub that fails must never drop what Sentry was about to send
const scrubbed = <T>(value: T): T => {
  try {
    return scrubSecrets(value);
  } catch (err) {
    return value;
  }
};

// the hooks every recorded url, log and event goes through before sending
export const sentryScrubHooks = {
  beforeBreadcrumb: (breadcrumb: any) => scrubbed(breadcrumb),
  beforeSendSpan: (span: any) => scrubbed(span),
  beforeSend: (event: any) => scrubbed(event),
  beforeSendTransaction: (event: any) => scrubbed(event),
  beforeSendLog: (log: any) => scrubbedLog(log),
};

export const initializeSentry = (appName: string, allowLogs = false) => {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) {
    return null;
  }

  try {
    Sentry.init({
      initialScope: {
        tags: {
          service: appName,
          component: 'nestjs',
        },
        contexts: {
          app: {
            name: `Postiz ${capitalize(appName)}`,
          },
        },
      },
      environment:
        process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
      release: process.env.NEXT_PUBLIC_APP_VERSION || undefined,
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      spotlight: process.env.SENTRY_SPOTLIGHT === '1',
      sendDefaultPii: true,
      integrations: [
        // Add our Profiling integration
        nodeProfilingIntegration(),
        Sentry.consoleLoggingIntegration({
          levels: ['log', 'info', 'warn', 'error', 'debug', 'assert', 'trace'],
        }),
        // AI calls are traced for timing and errors only; prompts and outputs are users' content and stay out.
        Sentry.openAIIntegration({
          recordInputs: false,
          recordOutputs: false,
        }),
      ],
      tracesSampler: ({
        name,
        attributes,
        normalizedRequest,
        inheritOrSampleWith,
      }) => {
        const path = String(
          normalizedRequest?.url ||
            attributes?.['http.target'] ||
            attributes?.['url.path'] ||
            name ||
            ''
        );
        const method = String(
          normalizedRequest?.method ||
            attributes?.['http.request.method'] ||
            attributes?.['http.method'] ||
            ''
        );
        // MCP stream GETs are declined with 405; never trace them
        if (
          method === 'GET' &&
          /^(https?:\/\/[^/]+)?\/mcp(\/|-oauth|\?|$)/.test(path)
        ) {
          return 0;
        }
        if (name?.startsWith('prisma:')) {
          return 0;
        }
        return inheritOrSampleWith(
          path.includes('/public/v1/analytics/') ? 0.01 : 0.5
        );
      },
      ignoreSpans: [
        /^prisma:(client:serialize|engine:(query|serialize|response_json_serialization|connection))$/,
        { op: 'db', name: /^(BEGIN|COMMIT|DEALLOCATE ALL)$/ },
        { op: 'middleware.express' },
      ],
      enableLogs: true,
      // no token leaves through a recorded url
      ...sentryScrubHooks,
      beforeSendLog: (log: any) => {
        const scrubbedLogRecord = sentryScrubHooks.beforeSendLog(log);
        scrubbedLogRecord.attributes = redactLogAttributes({
          ...(scrubbedLogRecord.attributes || {}),
          service: appName,
          component: 'nestjs',
        });
        return scrubbedLogRecord;
      },
      beforeSend(event: any) {
        const scrubbedEvent = sentryScrubHooks.beforeSend(event);
        scrubbedEvent.tags = {
          ...(scrubbedEvent.tags || {}),
          service: appName,
          component: 'nestjs',
        };
        return scrubbedEvent;
      },

      // Profiling
      profileSessionSampleRate:
        process.env.NODE_ENV === 'development' ? 1.0 : 0.4,
      profileLifecycle: 'trace',
    });
  } catch (err) {
    console.log(err);
  }
  return true;
};
