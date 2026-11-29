import { timer } from '@gitroom/helpers/utils/timer';
import { Integration } from '@prisma/client';
import {
  AnalyticsBreakdown,
  AuthTokenDetails,
  PendingCheckResponse,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { lowerCase, upperFirst } from 'lodash';
import { ApplicationFailure } from '@temporalio/activity';
import { setHeartbeatDetails } from '@gitroom/nestjs-libraries/temporal/temporal.heartbeat';
import {
  getSsrfSafeAxios,
  getSsrfSafeDispatcher,
} from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import sharp from 'sharp';
import { createReadStream, readFileSync, statSync } from 'fs';
import { resolve, sep } from 'path';
import { Readable } from 'stream';
import { logger } from '@gitroom/nestjs-libraries/sentry/logger';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';

const RATE_LIMIT_HEADERS = {
  rate_limit_remaining: [
    'x-rate-limit-remaining',
    'x-ratelimit-remaining',
    'ratelimit-remaining',
  ],
  rate_limit_limit: ['x-rate-limit-limit', 'x-ratelimit-limit', 'ratelimit-limit'],
  rate_limit_reset: [
    'x-rate-limit-reset',
    'x-ratelimit-reset',
    'ratelimit-reset',
    'retry-after',
  ],
};

const readRateLimits = (headers: Headers) => {
  const found: Record<string, string> = {};

  for (const [attribute, names] of Object.entries(RATE_LIMIT_HEADERS)) {
    for (const name of names) {
      const value = headers?.get?.(name);
      if (value) {
        found[attribute] = value;
        break;
      }
    }
  }

  return found;
};

// Media reads answer headers in well under a second and the chunk sizes the
// providers ask for finish in under two, with the slowest healthy read we
// measured at about eleven, so two minutes is only ever reached by a stalled
// transfer.
const MEDIA_READ_TIMEOUT = 120_000;

// AbortSignal.timeout rejects with a TimeoutError, which undici may surface
// directly or wrap as the cause of the fetch rejection.
const isReadTimeout = (err: any) =>
  err?.name === 'TimeoutError' || err?.cause?.name === 'TimeoutError';

export const stripQuery = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch (err) {
    return url.split('?')[0];
  }
};

export type ValidityMedia = {
  path: string;
  thumbnail?: string;
  alt?: string;
};

// Temporal serializes the whole ApplicationFailure (message + details) into the
// workflow history and ships it over gRPC, which has a hard frame limit (4MB by
// default). Provider error messages/bodies can be huge (full HTML error pages,
// base64 media echoed back, stack traces), so we cap every string that goes into
// the failure to keep the history small and avoid "GRPC Message too large".
const MAX_FAILURE_MESSAGE = 2_000;
const MAX_FAILURE_FIELD = 4_000;

export function truncateForTemporal(value: any, max: number): string {
  if (value === null || value === undefined) {
    return '';
  }

  const str = typeof value === 'string' ? value : safeStringify(value);
  if (str.length <= max) {
    return str;
  }

  return `${str.slice(0, max)}… [truncated ${str.length - max} chars]`;
}

export class RefreshToken extends ApplicationFailure {
  constructor(identifier: string, json: string, body: BodyInit, message = '') {
    super(
      truncateForTemporal(message, MAX_FAILURE_MESSAGE),
      'refresh_token',
      true,
      [
        {
          identifier,
          json: truncateForTemporal(json, MAX_FAILURE_FIELD),
          body: truncateForTemporal(body, MAX_FAILURE_FIELD),
        },
      ]
    );
  }
}

// A `disconnect` error means the platform will keep rejecting this channel no
// matter how many times the token is refreshed (e.g. TikTok's daily active
// user cap): the channel must be disconnected so the user re-connects it,
// possibly through another provider (see MIGRATE_PROVIDERS).
export class Disconnect extends ApplicationFailure {
  constructor(identifier: string, json: string, body: BodyInit, message = '') {
    super(
      truncateForTemporal(message, MAX_FAILURE_MESSAGE),
      'disconnect',
      true,
      [
        {
          identifier,
          json: truncateForTemporal(json, MAX_FAILURE_FIELD),
          body: truncateForTemporal(body, MAX_FAILURE_FIELD),
        },
      ]
    );
  }
}

// The platform already accepted the post (it is live) but a follow-up mutation
// on it failed (e.g. YouTube rejected the thumbnail after the upload): the post
// still ends in ERROR, yet its platform id / URL must survive so the user can
// reach the live post instead of re-publishing it. The post activity records
// them and rethrows as BadBody, like Disconnect.
export class PublishedWithError extends ApplicationFailure {
  constructor(
    identifier: string,
    public readonly postDbId: string,
    public readonly releaseId: string,
    public readonly releaseURL: string,
    message = ''
  ) {
    super(
      truncateForTemporal(message, MAX_FAILURE_MESSAGE),
      'published_with_error',
      true,
      [{ identifier, postDbId, releaseId, releaseURL }]
    );
  }
}

export function rangeReadFailure(response: {
  status: number;
  statusText: string;
  ok: boolean;
}) {
  return JSON.stringify({
    status: response.status,
    statusText: response.statusText,
    ok: response.ok,
  });
}

export class BadBody extends ApplicationFailure {
  constructor(identifier: string, json: string, body: BodyInit, message = '') {
    super(truncateForTemporal(message, MAX_FAILURE_MESSAGE), 'bad_body', true, [
      {
        identifier,
        json: truncateForTemporal(json, MAX_FAILURE_FIELD),
        body: truncateForTemporal(body, MAX_FAILURE_FIELD),
      },
    ]);
  }
}

export class NotEnoughScopes {
  constructor(
    public message = 'Not enough scopes, when choosing a provider, please add all the scopes'
  ) {}
}

function safeStringify(obj: any) {
  const seen = new WeakSet();

  return JSON.stringify(obj, (key, value) => {
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) {
        return '[Circular]';
      }
      seen.add(value);
    }
    return value;
  });
}

export abstract class SocialAbstract {
  abstract identifier: string;
  maxConcurrentJob = 1;

  public handleErrors(
    body: string,
    status: number
  ):
    | {
        type: 'refresh-token' | 'bad-body' | 'retry' | 'disconnect';
        value: string;
      }
    | undefined {
    return undefined;
  }

  /**
   * When a provider is migrated to another one (MIGRATE_PROVIDERS env), the two
   * apps return different app-scoped ids, so a reconnect is matched to the
   * existing channel by profile instead. Override when a provider pair needs a
   * different matching rule.
   */
  public migrationMatch(
    auth: Pick<AuthTokenDetails, 'id' | 'username'>,
    integration: Omit<Integration, 'token' | 'refreshToken'>
  ): boolean {
    return !!auth.username && auth.username === integration.profile;
  }

  /**
   * Server-side replacement for the old client-side `checkValidity`.
   * Validates the media attached to a post (and its comments) against the
   * provider rules. Returns `true` when valid, or an error message string.
   *
   * `posts` mirrors the client shape: the outer array is the main post followed
   * by each comment, the inner array is the media items for that entry.
   *
   * Note: video-duration validations that used to run in the browser are not
   * re-implemented here (no ffmpeg dependency). Image-dimension checks use sharp.
   */
  async checkValidity(
    posts: Array<ValidityMedia[]>,
    settings: any,
    additionalSettings: any[]
  ): Promise<string | true> {
    return true;
  }

  /**
   * Providers that return a `pending` PostResponse from `post` / `comment` must
   * override this with a single, read-only status check (no loops, no timers) -
   * the polling loop lives in the post workflow, where a retry is harmless.
   *
   * The defaults throw so a provider that returns `pending` without overriding
   * fails loudly on the first test post instead of silently completing with a
   * bogus releaseURL. They are unreachable for providers that never return
   * `pending`.
   */
  public async checkPostStatus(
    accessToken: string,
    pendingData: any,
    integration: Integration
  ): Promise<PendingCheckResponse> {
    // 'Unknown Error' keeps this developer guard out of the user-facing
    // post.error (changeState only surfaces curated bad_body messages)
    throw new BadBody(
      this.identifier,
      '{"error":"checkPostStatus is not implemented for this provider"}',
      '{}',
      'Unknown Error'
    );
  }

  /** Runs the mutations left after `checkPostStatus` returns `ready`. Same contract as `checkPostStatus`. */
  public async finalizePost(
    accessToken: string,
    pendingData: any,
    integration: Integration
  ): Promise<PendingCheckResponse> {
    throw new BadBody(
      this.identifier,
      '{"error":"finalizePost is not implemented for this provider"}',
      '{}',
      'Unknown Error'
    );
  }

  // axios flavor of the SSRF-safe dispatcher that `this.fetch` applies - for
  // providers that need axios (form-data / stream uploads). Never call plain
  // axios with a user-influenced URL.
  protected getSsrfSafeAxios() {
    return getSsrfSafeAxios();
  }

  // A platform's { key: count } split of a metric as a breakdown group, for
  // AnalyticsData.breakdowns. Keys are renamed with `names` (keyed in
  // lowercase) or sentence cased. The parts keep a fixed order, so each keeps
  // its chart color on every card: the named ones first, in `names` order
  // and 0 when missing, then the rest in the platform's order. Past 6 parts
  // the smallest fold into "Other" (the chart has 6 colors). Nothing above 0
  // gives no group.
  protected toBreakdown(
    label: string,
    values: Record<string, number | string> | undefined,
    names: Record<string, string> = {}
  ): AnalyticsBreakdown[] {
    const totals = new Map<string, number>();
    for (const name of Object.values(names)) {
      totals.set(name, 0);
    }
    for (const [key, total] of Object.entries(values || {})) {
      const name = names[key.toLowerCase()] || upperFirst(lowerCase(key));
      totals.set(name, (totals.get(name) || 0) + (Number(total) || 0));
    }

    let parts = [...totals].map(([name, total]) => ({ label: name, total }));
    if (!parts.some((p) => p.total > 0)) {
      return [];
    }

    if (parts.length > 6) {
      // a part already named "Other" joins the folded one
      const keep = parts
        .filter((p) => p.label !== 'Other')
        .sort((a, b) => b.total - a.total)
        .slice(0, 5)
        .map((p) => p.label);
      parts = [
        ...parts.filter((p) => keep.includes(p.label)),
        {
          label: 'Other',
          total: parts
            .filter((p) => !keep.includes(p.label))
            .reduce((all, p) => all + p.total, 0),
        },
      ];
    }

    return [
      {
        label,
        values: parts.map((p) => ({ label: p.label, total: String(p.total) })),
      },
    ];
  }

  protected assetBoolean(value: boolean | string) {
    if (typeof value === 'string') {
      return value.toLowerCase() === 'true';
    }
    return value || false;
  }

  /** Reads the pixel dimensions of an image via sharp (works for http or local paths). */
  protected async getImageDimensions(
    path: string
  ): Promise<{ width: number; height: number }> {
    // Stored media paths are relative (e.g. "uploads/x.png"); resolve them to a
    // fetchable URL the same way posts.service.updateMedia does.
    const url =
      path?.indexOf('http') === -1
        ? `${process.env.FRONTEND_URL}/${path}`
        : path;
    setHeartbeatDetails(`read media ${stripQuery(url)}`);
    const { width = 0, height = 0 } = await sharp(
      await this.readOrFetch(url)
    ).metadata();
    return { width, height };
  }

  // Reads the whole media into memory: used for images, which the providers
  // hand straight to sharp. Lives here rather than in a helper so it can
  // classify a stall like the ranged reads below do.
  protected async readOrFetch(path: string, retried = false): Promise<Buffer> {
    if (path.indexOf('http') !== 0) {
      return readFileSync(this.localMediaPath(path));
    }

    try {
      return (
        // the media path is user-influenced, so it goes through the same
        // SSRF-safe client as every other outbound media read
        await this.getSsrfSafeAxios()({
          url: path,
          method: 'GET',
          responseType: 'arraybuffer',
          // Same stall as the ranged reads: headers arrive fast and the body
          // then stops, and without a deadline the read never settles and
          // holds the activity's worker slot. Images are a few MB and arrive
          // in about a second.
          signal: AbortSignal.timeout(MEDIA_READ_TIMEOUT),
        })
      ).data;
    } catch (err: any) {
      // axios reports an aborted signal as a canceled request
      if (err?.code !== 'ERR_CANCELED' && !isReadTimeout(err)) {
        throw err;
      }

      if (!retried) {
        return this.readOrFetch(path, true);
      }

      throw new BadBody(
        '',
        JSON.stringify({ timeoutMs: MEDIA_READ_TIMEOUT, path: stripQuery(path) }),
        Buffer.from('{}'),
        'We could not read the media for this post, so it was not published'
      );
    }
  }

  // Resolves the total byte size of the media without loading it into memory:
  // a HEAD request for remote URLs, statSync for local files.
  protected async mediaSize(path: string, identifier = ''): Promise<number> {
    if (path.indexOf('http') === 0) {
      // the media path is user-influenced, keep the SSRF-safe dispatcher that
      // this.fetch applies to every other outbound request. identity encoding
      // so content-length matches the bytes a later GET actually streams
      // (fetch transparently decompresses encoded bodies).
      setHeartbeatDetails(`media size ${stripQuery(path)}`);
      const head = await fetch(path, {
        method: 'HEAD',
        headers: { 'accept-encoding': 'identity' },
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      const length = Number(head.headers.get('content-length'));
      // A failed HEAD can still carry a content-length (of the error body),
      // and a zero/NaN size would poison chunk-count math downstream.
      if (!head.ok || !Number.isFinite(length) || length <= 0) {
        throw new BadBody(
          identifier,
          '{}',
          Buffer.from('{}'),
          'Could not determine the media size for upload'
        );
      }
      return length;
    }

    return statSync(this.localMediaPath(path, identifier)).size;
  }

  // Media that isn't a remote url is read from the worker's disk. The stored
  // path is user-influenced, so only a file inside UPLOAD_DIRECTORY is ever
  // opened: resolve() collapses any `..` segments before the comparison, the
  // same check the frontend /api/uploads route makes.
  protected localMediaPath(path: string, identifier = '') {
    const base = process.env.UPLOAD_DIRECTORY
      ? resolve(process.env.UPLOAD_DIRECTORY)
      : '';
    const filePath = resolve(path);
    if (!base || !filePath.startsWith(base + sep)) {
      throw new BadBody(
        identifier,
        JSON.stringify({ path }),
        Buffer.from('{}'),
        'The media for this post is not in the upload directory, so it was not published'
      );
    }

    return filePath;
  }

  // Reads a single [start, end] byte range into memory. Used by providers whose
  // chunked-upload APIs require a Buffer per segment: only one small chunk is
  // resident at a time, never the whole file.
  protected async mediaChunk(
    path: string,
    start: number,
    end: number,
    identifier = '',
    retried = false
  ): Promise<Buffer> {
    if (path.indexOf('http') === 0) {
      setHeartbeatDetails(
        `media chunk ${start}-${end} ${stripQuery(path)}`
      );
      try {
        const response = await fetch(path, {
          headers: {
            Range: `bytes=${start}-${end}`,
            'accept-encoding': 'identity',
          },
          dispatcher: getSsrfSafeDispatcher(),
          // The store answers the headers in well under a second and then
          // stops mid-body. Without a deadline that read never settles, and
          // the activity keeps its worker slot until the process restarts: a
          // startToCloseTimeout fails the activity on the server but does not
          // stop the function, which nothing here subscribes to cancellation
          // to notice. Healthy reads of these chunk sizes finish in under 2s.
          signal: AbortSignal.timeout(MEDIA_READ_TIMEOUT),
        } as any);
        // Anything but 206 means the server ignored the Range header: buffering
        // response.body here would silently load the whole file into memory and
        // upload corrupted chunks.
        if (response.status !== 206) {
          await response.body?.cancel().catch(() => {});
          throw new BadBody(
            identifier,
            rangeReadFailure(response),
            Buffer.from('{}'),
            `Media server did not honor the range request (status ${response.status})`
          );
        }
        return Buffer.from(await response.arrayBuffer());
      } catch (err) {
        if (!isReadTimeout(err)) {
          throw err;
        }

        // A stall is transient and nothing has been sent to the platform yet,
        // so read the same range once more before giving up.
        if (!retried) {
          return this.mediaChunk(path, start, end, identifier, true);
        }

        // BadBody rather than a retryable error: the read already retried
        // itself, and repeating the publish would re-read the same media and
        // re-upload everything already sent while holding the provider's
        // queue slot. The message is what the user is shown.
        throw new BadBody(
          identifier,
          JSON.stringify({ timeoutMs: MEDIA_READ_TIMEOUT, start, end }),
          Buffer.from('{}'),
          'We could not read the media for this post, so it was not published'
        );
      }
    }

    const filePath = this.localMediaPath(path, identifier);
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      createReadStream(filePath, { start, end })
        .on('data', (chunk) => chunks.push(chunk as Buffer))
        .on('end', () => resolve(Buffer.concat(chunks)))
        .on('error', reject);
    });
  }

  // Opens the media as a Node stream. The media path is user-influenced, so
  // remote URLs go through the same SSRF-safe dispatcher as every other
  // outbound request - never fetch these with plain axios/fetch.
  protected async mediaStream(
    path: string,
    identifier = ''
  ): Promise<Readable> {
    if (path.indexOf('http') !== 0) {
      return createReadStream(this.localMediaPath(path, identifier));
    }

    // identity encoding so the streamed byte count matches the size mediaSize
    // reported - a decompressed body would overflow any declared length.
    const response = await fetch(path, {
      headers: { 'accept-encoding': 'identity' },
      dispatcher: getSsrfSafeDispatcher(),
    } as any);

    if (!response.ok || !response.body) {
      throw new BadBody(
        identifier,
        '{}',
        Buffer.from('{}'),
        'Could not read the media for upload'
      );
    }

    return Readable.fromWeb(response.body as any);
  }

  // Streamed request bodies can't be replayed by this.fetch's retry, so
  // providers wrap streamed uploads in a factory that rebuilds the request
  // (re-opening its source streams) on every attempt. Errors carrying a
  // `response` (axios errors, or a thrown { response: { status, data } })
  // go through the same retry and handleErrors classification rules as
  // this.fetch; anything else is rethrown untouched so Temporal keeps its
  // usual retry behavior.
  protected async runStreamedUpload<T>(
    func: () => Promise<T>,
    identifier = '',
    totalRetries = 0
  ): Promise<T> {
    try {
      return await func();
    } catch (err: any) {
      if (!err?.response) {
        throw err;
      }

      const status = err.response.status || 500;
      const data = err.response.data;
      // '|| {}' / "|| '{}'" match this.fetch, which never hands handleErrors
      // an empty string.
      const json =
        (typeof data === 'string' ? data : safeStringify(data || {})) || '{}';
      const handleError = this.handleErrors(json, status);

      if (
        totalRetries <= 2 &&
        (status === 429 ||
          (status === 500 && !handleError) ||
          handleError?.type === 'retry' ||
          json.includes('rate_limit_exceeded') ||
          json.includes('Rate limit'))
      ) {
        await timer(5000);
        return this.runStreamedUpload(func, identifier, totalRetries + 1);
      }

      if (handleError?.type === 'disconnect') {
        throw new Disconnect(identifier, json, '{}', handleError?.value);
      }

      if (
        (status === 401 &&
          (handleError?.type === 'refresh-token' || !handleError)) ||
        handleError?.type === 'refresh-token'
      ) {
        throw new RefreshToken(identifier, json, '{}', handleError?.value);
      }

      throw new BadBody(
        identifier,
        json,
        '{}',
        handleError?.value || 'Unknown Error'
      );
    }
  }

  @DashboardFunction()
  public async mention(
    token: string,
    d: { query: string },
    id: string,
    integration: Integration
  ): Promise<
    | { id: string; label: string; image: string; doNotCache?: boolean }[]
    | { none: true }
  > {
    return { none: true };
  }

  async runInConcurrent<T>(
    func: (...args: any[]) => Promise<T>,
    ignoreConcurrency?: boolean
  ) {
    let globalErr = {};
    let value: any;
    try {
      value = await func();
    } catch (err) {
      // Already classified by the provider (e.g. mediaSize/mediaChunk): keep
      // its message instead of re-wrapping it as 'Unknown Error'.
      if (
        err instanceof BadBody ||
        err instanceof RefreshToken ||
        err instanceof Disconnect
      ) {
        throw err;
      }
      const handle = this.handleErrors(safeStringify(err), 200);
      value = { err: true, value: 'Unknown Error', ...(handle || {}) };
      globalErr = err;
    }

    if (value && value?.err && value?.value) {
      if (value.type === 'refresh-token') {
        throw new RefreshToken(
          '',
          safeStringify({}),
          {} as any,
          value.value || ''
        );
      }
      if (value.type === 'disconnect') {
        throw new Disconnect(
          '',
          safeStringify(globalErr),
          {} as any,
          value.value || ''
        );
      }
      throw new BadBody(
        '',
        safeStringify(globalErr),
        {} as any,
        value.value || ''
      );
    }

    return value;
  }

  async fetch(
    url: string,
    options: RequestInit = {},
    identifier = '',
    totalRetries = 0,
    ignoreConcurrency = false,
    message = ''
  ): Promise<Response> {
    // A platform that accepts the connection and then goes silent leaves the
    // activity with nothing logged until startToCloseTimeout. Record the call
    // first so the timeout failure names it. Query string is dropped - some
    // providers carry access_token there and details are stored by Temporal.
    setHeartbeatDetails(`fetch ${stripQuery(url)}`);

    const request = await fetch(url, {
      ...options,
      // @ts-ignore - undici-only option, not in the lib.dom RequestInit type
      dispatcher: (options as any).dispatcher ?? getSsrfSafeDispatcher(),
    });

    if (request.status === 200 || request.status === 201) {
      return request;
    }

    let json = '{}';
    try {
      json = await request.text();
    } catch (err) {
      json = '{}';
    }

    const base = {
      provider: this.identifier,
      integration_identifier: identifier,
      request_path: stripQuery(url),
      response_status: request.status,
      retry_attempt: totalRetries,
      ...readRateLimits(request.headers),
    };

    if (totalRetries > 2) {
      logger.error('provider_request_failed', {
        ...base,
        outcome: 'retries_exhausted',
        reason: message || 'Unknown Error',
      });
      // Include the platform's actual response body so the failure is
      // diagnosable, instead of an empty '{}'.
      throw new BadBody(identifier, json, options.body || '{}', message);
    }

    const handleError = this.handleErrors(json || '{}', request.status);

    if (
      request.status === 429 ||
      (request.status === 500 && !handleError) ||
      json.includes('rate_limit_exceeded') ||
      json.includes('Rate limit')
    ) {
      logger.warn('provider_rate_limited', {
        ...base,
        outcome: 'retry',
        reason: handleError?.value || 'Unknown Error',
      });
      await timer(5000);
      return this.fetch(
        url,
        options,
        identifier,
        totalRetries + 1,
        ignoreConcurrency,
        handleError?.value || 'Unknown Error'
      );
    }

    if (handleError?.type === 'retry') {
      logger.warn('provider_request_retried', {
        ...base,
        outcome: 'retry',
        reason: handleError?.value || 'Unknown Error',
      });
      await timer(5000);
      return this.fetch(
        url,
        options,
        identifier,
        totalRetries + 1,
        ignoreConcurrency,
        handleError?.value || 'Unknown Error'
      );
    }

    if (handleError?.type === 'disconnect') {
      logger.error('provider_request_failed', {
        ...base,
        outcome: 'disconnect',
        reason: handleError?.value || 'Unknown Error',
      });
      throw new Disconnect(
        identifier,
        json,
        options.body!,
        handleError?.value
      );
    }

    if (
      (request.status === 401 &&
        (handleError?.type === 'refresh-token' || !handleError)) ||
      handleError?.type === 'refresh-token'
    ) {
      logger.error('provider_request_failed', {
        ...base,
        outcome: 'refresh_token',
        reason: handleError?.value || 'Unknown Error',
      });
      throw new RefreshToken(
        identifier,
        json,
        options.body!,
        handleError?.value
      );
    }

    logger.error('provider_request_failed', {
      ...base,
      outcome: 'bad_body',
      reason: handleError?.value || 'Unknown Error',
    });
    throw new BadBody(
      identifier,
      json,
      options.body!,
      handleError?.value || 'Unknown Error'
    );
  }

  checkScopes(required: string[], got: string | string[]) {
    if (Array.isArray(got)) {
      if (!required.every((scope) => got.includes(scope))) {
        throw new NotEnoughScopes();
      }

      return true;
    }

    const newGot = decodeURIComponent(got);

    const splitType = newGot.indexOf(',') > -1 ? ',' : ' ';
    const gotArray = newGot.split(splitType);
    if (!required.every((scope) => gotArray.includes(scope))) {
      throw new NotEnoughScopes();
    }

    return true;
  }
}
