import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { TemporalService } from 'nestjs-temporal-core';
import { ApplicationFailure, TypedSearchAttributes } from '@temporalio/common';
import { AdChangeAction, AdChangeStatus, AdRiskClass } from '@prisma/client';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { timer } from '@gitroom/helpers/utils/timer';
import { adsEnabledForOrganization } from '@gitroom/helpers/utils/ads.enabled';
import { AdsRepository } from '@gitroom/nestjs-libraries/database/prisma/ads/ads.repository';
import { AdsProviderManager } from '@gitroom/nestjs-libraries/services/ads/ads.provider.manager';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAdSpec,
  AdsBoostSpec,
  AdsBudget,
  AdsCampaign,
  AdsSchedule,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsConversionSpec,
  AdsCreated,
  AdsCreativeSpec,
  AdsDateRange,
  AdsEntity,
  AdsEntityChange,
  AdsGoal,
  AdsLevel,
  AdsLookalikeSpec,
  AdsMetrics,
  AdsPostSource,
  AdsProviderAbstract,
  AdsProviderError,
  AdsResults,
  AdsTargeting,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';
import { adsTaskQueue } from '@gitroom/nestjs-libraries/temporal/ads.queues';
import {
  AdsAdDto,
  AdsAgentAccessDto,
  AdsBatchStatusDto,
  AdsBoostDto,
  AdsBudgetChangeDto,
  AdsCampaignDto,
  AdsChangesQueryDto,
  AdsCreativeDto,
  AdsConnectDto,
  AdsDateRangeDto,
  AdsDuplicateDto,
  AdsEntitiesDto,
  AdsKillSwitchDto,
  AdsLeadsQueryDto,
  AdsLibraryQueryDto,
  AdsLookalikeDto,
  AdsPreviewDto,
  AdsProposalDto,
  AdsReachDto,
  AdsResultsQueryDto,
  AdsSpendLimitDto,
  AdsStatusChangeDto,
  AdsTargetingDto,
  AdsTargetingSearchDto,
  AdsUpdateDto,
} from '@gitroom/nestjs-libraries/dtos/ads/ads.dto';

dayjs.extend(utc);
dayjs.extend(timezone);

// who asks for a change: a person in the app, or an agent through MCP
export interface AdsAuthor {
  // the person, or the one who connected the agent (empty on an API key)
  userId?: string;
  agent: boolean;
  // ADMIN or SUPERADMIN of the organization
  admin: boolean;
  // the agent's app (OAuthApp.id, "api-key" on an API key) and name, and
  // why it asks (shown to whoever approves it)
  agentId?: string;
  agentName?: string;
  reason?: string;
  // when it was asked: pause everything used since takes back what the
  // asking approves
  at?: Date;
}

// What a refusal is, for the page and agents to act on without reading the
// message: the same request can work later (RATE_LIMITED), needs another
// value (INVALID, GOAL_UNAVAILABLE with validValues), a person (FORBIDDEN,
// ACCESS, PROTECTED), or a new connection (TOKEN_EXPIRED)
export type AdsErrorCode =
  | 'ADS_DISABLED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ACCESS'
  | 'PROTECTED'
  | 'DAILY_CAP'
  | 'TOKEN_EXPIRED'
  | 'NOT_WAITING'
  | 'CHANGED_SINCE'
  | 'KEY_REUSED'
  | 'INVALID'
  | 'GOAL_UNAVAILABLE'
  | 'NOT_SUPPORTED'
  | 'OVER_LIMIT'
  | 'RATE_LIMITED'
  | 'POLICY'
  | 'PERMISSION'
  // pause everything was used while it was being approved
  | 'STOPPED'
  | 'UNAVAILABLE';

// One problem the account check found, with what to do about it as a change
// adChangeProposeTool (and the page) takes as it is
export interface AdsFinding {
  // checkId:entityId, stored on the change that answers it
  id: string;
  checkId: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  // what was found, in plain words, with the numbers
  detail: string;
  entity?: { level: AdsLevel; id: string; name: string };
  evidence: Array<{
    metric: string;
    value: number;
    compareTo?: number;
    window: string;
  }>;
  // what it spends a day while the problem lasts (the range's average, or
  // the daily budget), in the ad account's currency: findings are ranked by
  // it
  atStake?: number;
  suggestedChange?: {
    action: 'PAUSE' | 'SET_BUDGET';
    level: AdsLevel;
    entityId: string;
    budgetType?: 'DAILY' | 'LIFETIME';
    amount?: number;
    // the budget it was worked out from: sent back with it, a budget
    // changed since is refused instead of moved the wrong way
    from?: number;
  };
  // the fix is a new creative: the page offers to write a new post
  refreshCreative?: boolean;
}

export type AdsCheckStatus =
  | 'pass'
  | 'fail'
  | 'unknown'
  | 'not_applicable'
  | 'too_early';

export type AdsRiskClass = AdRiskClass;

// what a change does, stored on it as JSON
export interface AdsChangePayload {
  level?: AdsLevel;
  entityId?: string;
  entityName?: string;
  // the campaign of an ad set, the ad set of an ad (protected entities)
  parentId?: string;
  change?: AdsEntityChange;
  boost?: Omit<AdsBoostSpec, 'source'> & { postId: string };
  campaign?: AdsCampaignSpec;
  // a new ad in an existing ad set (entityName is the ad set's)
  ad?: AdsAdSpec;
  // a paused copy of entityId at level
  duplicate?: { name: string };
  lookalike?: AdsLookalikeSpec;
  activate?: boolean;
  // the post, once it is published
  source?: AdsPostSource;
  // the target when the change was proposed, it must still look like that
  before?: {
    status: string;
    dailyBudget?: number;
    nextDailyBudget?: number;
    lifetimeBudget?: number;
    name?: string;
    stopTime?: string | null;
  };
}

// what the spend limit is checked against
export interface AdsSpend {
  daily?: number;
  lifetime?: number;
  increasePercent?: number;
  // what it adds to the ad account's running daily budgets
  addedDaily?: number;
  // what a new lifetime budget (or a raise of one) adds to the month
  addedLifetime?: number;
}

@Injectable()
export class AdsService {
  // the longest range of results one request may ask for
  static readonly maxRangeDays = 366;
  // the network's numbers are kept for a while: every view and range would
  // ask for them again, and the ad networks limit how often they're asked
  // (locally too: a developer's own ad account has the same limits)
  static readonly cacheSeconds = 900;
  // after the network said "too many requests", the same read waits this
  // long: a network keeps throttling an ad account that keeps asking
  static readonly rateLimitSeconds = 60;
  // the longest a read waits for the same read another request started
  static readonly loadingSeconds = 30;

  // the ads the top ads are ranked among, the most spent first
  static readonly topAdsCount = 30;

  // a proposal waits this long for someone to approve it
  static readonly approvalDays = 14;
  // the agent id of everything on an API key or the AI chat in Postiz (no
  // OAuth app)
  static readonly keyAgent = 'api-key';
  // a boost can wait this long for its post to be published
  static readonly scheduledPostDays = 90;
  // statuses a change can still move from
  static readonly openStatuses: AdChangeStatus[] = [
    'WAITING_FOR_POST',
    'PROPOSED',
    'APPROVED',
    'APPLYING',
  ];
  static readonly closedStatuses: AdChangeStatus[] = [
    'APPLIED',
    'REJECTED',
    'WITHDRAWN',
    'EXPIRED',
    'DRIFTED',
    'FAILED',
  ];

  // edits within the learning phase, an agent's changes a day
  static readonly impactDays = 7;
  // a proposal reminds the admins this long before it expires
  static readonly reminderDays = 2;
  // the share of an account's spend a check needs before it judges an ad
  static readonly checkMinShare = 0.02;
  static readonly checkMinImpressions = 1000;

  // what the account check looks at, and how much each problem weighs
  static readonly checks: Record<
    string,
    { severity: 'high' | 'medium' | 'low'; title: string }
  > = {
    CREATIVE_FATIGUE: {
      severity: 'medium',
      title: 'Ads people have seen too often',
    },
    ZERO_RESULT_SPEND: {
      severity: 'high',
      title: 'Ads spending without results',
    },
    CPA_OVER_TARGET: {
      severity: 'high',
      title: 'Campaigns above your cost per result',
    },
    ROAS_UNDER_TARGET: {
      severity: 'high',
      title: 'Campaigns under your return on ad spend',
    },
    LEARNING_LIMITED: {
      severity: 'medium',
      title: 'Spend stuck in limited learning',
    },
    BUDGET_LIMITED: {
      severity: 'low',
      title: 'Campaigns that run out of budget',
    },
    REJECTED_ADS: { severity: 'high', title: 'Ads the network rejected' },
    SPEND_CONCENTRATION: {
      severity: 'low',
      title: 'Most of the spend on one or two ads',
    },
    PACING: { severity: 'medium', title: "The month's budget pace" },
    SPEND_ANOMALY: { severity: 'medium', title: 'An unusual day of spend' },
  };

  // The author of an agent's change, from the MCP auth: the app and the
  // person who connected it (only OAuth connections know them). An agent on
  // an API key has no app: it is "api-key".
  static agentAuthor(organization: any, reason?: string): AdsAuthor {
    return {
      agent: true,
      admin: false,
      userId: organization?.mcpAgent?.userId || undefined,
      agentId: organization?.mcpAgent?.id || AdsService.keyAgent,
      agentName: organization?.mcpAgent?.name?.slice(0, 100) || undefined,
      reason: reason?.trim().slice(0, 500) || undefined,
      at: new Date(),
    };
  }

  // A refusal the page shows as before (message) and agents read as data
  static error(
    status: number,
    code: AdsErrorCode,
    message: string,
    extra: { retryable?: boolean; validValues?: string[] } = {}
  ) {
    return new HttpException(
      {
        message,
        code,
        retryable: !!extra.retryable,
        ...(extra.validValues ? { validValues: extra.validValues } : {}),
      },
      status
    );
  }

  // One refusal of a batch (several changes, approvals, ad accounts) as
  // data: anything unexpected is UNAVAILABLE, so one failure never stops
  // the rest
  static errorOf(err: unknown) {
    if (err instanceof AdsProviderError) {
      err = AdsService.providerError(err);
    }
    if (!(err instanceof HttpException)) {
      return {
        code: 'UNAVAILABLE' as AdsErrorCode,
        message: 'It could not be done, please try again',
      };
    }
    const { code, message } = AdsService.errorBody(err);
    return { code, message };
  }

  // A refusal as data (what the page reads from the response body), for
  // what isn't an HTTP response: a batch's results, an MCP tool's answer
  static errorBody(err: unknown): {
    code: AdsErrorCode;
    message: string;
    retryable: boolean;
    validValues?: string[];
  } {
    if (!(err instanceof HttpException)) {
      throw err;
    }
    const response = err.getResponse() as
      | string
      | {
          message?: string | string[];
          code?: AdsErrorCode;
          retryable?: boolean;
          validValues?: string[];
        };
    const body = typeof response === 'string' ? {} : response;
    const message =
      typeof response === 'string'
        ? response
        : Array.isArray(body.message)
        ? body.message.join(', ')
        : body.message || err.message;
    const status = err.getStatus();
    return {
      code:
        body.code ||
        (status === 404
          ? 'NOT_FOUND'
          : status === 403
          ? 'FORBIDDEN'
          : status === 503
          ? 'UNAVAILABLE'
          : 'INVALID'),
      message,
      retryable: !!body.retryable || status === 503,
      ...(body.validValues ? { validValues: body.validValues } : {}),
    };
  }

  // the refusal when ads aren't on for the organization
  static disabledError() {
    return AdsService.error(
      404,
      'ADS_DISABLED',
      'Ads are not available for this account yet'
    );
  }

  private storage = UploadFactory.createStorage();

  constructor(
    private _adsRepository: AdsRepository,
    private _adsProviderManager: AdsProviderManager,
    private _integrationManager: IntegrationManager,
    private _notificationService: NotificationService,
    private _temporalService: TemporalService
  ) {}

  getProviders(orgId: string) {
    this.checkEnabled(orgId);
    return this._adsProviderManager.getProviders().map((p) => ({
      identifier: p.identifier,
      name: p.name,
      // the channels whose posts it promotes
      channels: this.channelsOf(p.identifier),
    }));
  }

  async generateAuthUrl(orgId: string, identifier: string) {
    this.checkEnabled(orgId);
    const provider = this.getProvider(identifier);
    const { url, state, codeVerifier } = await provider.generateAuthUrl();

    // the connect page sends the state back, it has to come from the same
    // organization and the same network
    await ioRedis.set(
      `ads-login:${state}`,
      JSON.stringify({
        organizationId: orgId,
        provider: identifier,
        codeVerifier,
      }),
      'EX',
      3600
    );

    return { url };
  }

  async connect(
    orgId: string,
    identifier: string,
    author: AdsAuthor,
    body: AdsConnectDto
  ) {
    this.checkEnabled(orgId);
    this.checkAdmin(author);
    const provider = this.getProvider(identifier);

    // a login is used once, even by two requests at the same moment
    const saved = await ioRedis.getdel(`ads-login:${body.state}`);

    const login = saved ? JSON.parse(saved) : null;
    if (
      !login ||
      login.organizationId !== orgId ||
      login.provider !== identifier
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        'The connection expired, please connect again'
      );
    }

    const details = await this.call(() =>
      provider.authenticate({
        code: body.code,
        codeVerifier: login.codeVerifier,
      })
    );

    return this._adsRepository.upsertConnection(orgId, identifier, {
      ...details,
      picture: (await this.copyPicture(details.picture)) || '',
    });
  }

  getConnections(orgId: string) {
    this.checkEnabled(orgId);
    return this._adsRepository.getConnections(orgId);
  }

  async deleteConnection(orgId: string, id: string, author: AdsAuthor) {
    this.checkEnabled(orgId);
    this.checkAdmin(author);
    if (!(await this._adsRepository.deleteConnection(orgId, id))) {
      throw AdsService.error(404, 'NOT_FOUND', 'Connection not found');
    }
    return { success: true };
  }

  // the ad accounts the connection can see, and which are managed already
  async availableAccounts(orgId: string, connectionId: string) {
    this.checkEnabled(orgId);
    const { connection, provider } = await this.connection(orgId, connectionId);

    const [accounts, managed] = await Promise.all([
      this.call(() => provider.adAccounts(connection.token), connection.id),
      this._adsRepository.getProviderExternalIds(orgId, connection.provider),
    ]);

    const managedIds = new Set(managed.map((m) => m.externalId));
    return accounts.map((account) => ({
      ...account,
      selected: managedIds.has(account.id),
    }));
  }

  async selectAccounts(
    orgId: string,
    connectionId: string,
    author: AdsAuthor,
    ids: string[]
  ) {
    this.checkEnabled(orgId);
    this.checkAdmin(author);
    const { connection, provider } = await this.connection(orgId, connectionId);

    // the details come from the network, never from the request
    const accounts = await this.call(
      () => provider.adAccounts(connection.token),
      connection.id
    );
    const chosen = accounts.filter((account) => ids.includes(account.id));
    const pictures = Object.fromEntries(
      await Promise.all(
        chosen.map(async (account) => [
          account.id,
          await this.accountPicture(provider, connection.token, account),
        ])
      )
    );

    await this._adsRepository.upsertAdAccounts(
      orgId,
      connection.id,
      connection.provider,
      chosen,
      pictures
    );
    // the ones unticked in the list stop being managed
    await this._adsRepository.deleteAdAccounts(
      orgId,
      connection.provider,
      accounts
        .filter((account) => !ids.includes(account.id))
        .map((account) => account.id)
    );

    return { selected: chosen.length };
  }

  getAdAccounts(orgId: string) {
    this.checkEnabled(orgId);
    return this._adsRepository.getAdAccounts(orgId);
  }

  async deleteAdAccount(orgId: string, id: string, author: AdsAuthor) {
    this.checkEnabled(orgId);
    this.checkAdmin(author);
    if (!(await this._adsRepository.deleteAdAccount(orgId, id))) {
      throw AdsService.error(404, 'NOT_FOUND', 'Ad account not found');
    }
    return { success: true };
  }

  // The numbers of the ad account, or of one campaign, ad set or ad, split
  // by a breakdown when asked, per day or per week. Every row carries the
  // currency, and fetchedAt says how old the network's numbers are.
  async results(orgId: string, adAccountId: string, query: AdsResultsQueryDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(query);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const { metrics } = provider.capabilities();

    if (!!query.level !== !!query.entityId) {
      throw AdsService.error(
        400,
        'INVALID',
        'level and entityId go together: the campaign, ad set or ad to read'
      );
    }
    if (query.entityId && !metrics.entityResults) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network gives the numbers of the whole ad account only, use the campaigns list for each one'
      );
    }
    if (query.breakdown && !metrics.breakdowns.includes(query.breakdown)) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network can not split the numbers that way',
        { validValues: metrics.breakdowns }
      );
    }

    const options = {
      ...(query.level && query.entityId
        ? { level: query.level, entityId: query.entityId }
        : {}),
      ...(query.breakdown ? { breakdown: query.breakdown } : {}),
    };
    const { value, fetchedAt } = await this.cachedAt(
      `ads:results:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}:${query.level || ''}:${query.entityId || ''}:${
        query.breakdown || ''
      }`,
      () =>
        this.call(
          () => provider.results(connection.token, account, dates, options),
          connection.id
        )
    );

    const results = AdsService.withCurrency(value, account.currency);
    return {
      ...results,
      ...(query.timeIncrement === 'week'
        ? { daily: AdsService.weekly(results.daily), timeIncrement: 'week' }
        : {}),
      fetchedAt,
    };
  }

  async campaigns(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    return (await this.campaignsAt(orgId, adAccountId, range)).value;
  }

  private async campaignsAt(
    orgId: string,
    adAccountId: string,
    range: AdsDateRangeDto
  ) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    const { value, fetchedAt } = await this.cachedAt(
      `ads:campaigns:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}`,
      () =>
        this.call(
          () => provider.campaigns(connection.token, account, dates),
          connection.id
        )
    );
    return {
      value: value.map((row) => AdsService.rowCurrency(row, account.currency)),
      fetchedAt,
    };
  }

  // the ad sets of a campaign, or the ads of an ad set; without a parent,
  // every ad set or ad of the ad account where the network lists them so
  async entities(orgId: string, adAccountId: string, query: AdsEntitiesDto) {
    return (await this.entitiesAt(orgId, adAccountId, query)).value;
  }

  private async entitiesAt(
    orgId: string,
    adAccountId: string,
    query: AdsEntitiesDto
  ) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(query);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (!query.parentId && !provider.capabilities().listWithoutParent) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        `This ad network lists ${provider
          .capabilities()
          .levels[query.level].toLowerCase()}s of one ${provider
          .capabilities()
          .levels[
            query.level === 'AD' ? 'ADSET' : 'CAMPAIGN'
          ].toLowerCase()} at a time, give its id as parentId`
      );
    }

    const { value, fetchedAt } = await this.cachedAt(
      `ads:entities:${orgId}:${account.id}:${await this.version(account.id)}:${
        query.level
      }:${query.parentId || ''}:${dates.from}:${dates.to}`,
      () =>
        this.call(
          () =>
            provider.entities(
              connection.token,
              account,
              query.level,
              query.parentId || undefined,
              dates
            ),
          connection.id
        )
    );
    return {
      value: value.map((row) => AdsService.rowCurrency(row, account.currency)),
      fetchedAt,
    };
  }

  // the ads that spent the most in the range, with what they show
  async topAds(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    return (await this.topAdsAt(orgId, adAccountId, range)).value;
  }

  private async topAdsAt(
    orgId: string,
    adAccountId: string,
    range: AdsDateRangeDto
  ) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    const { value, fetchedAt } = await this.cachedAt(
      `ads:top:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}`,
      () =>
        this.call(
          () =>
            provider.topAds(
              connection.token,
              account,
              dates,
              AdsService.topAdsCount
            ),
          connection.id
        )
    );
    return {
      value: value.map((row) => AdsService.rowCurrency(row, account.currency)),
      fetchedAt,
    };
  }

  // One page of campaigns, ad sets or ads for an agent: filtered, sorted and
  // cut into pages here, over the list the network gave (cached), so a big
  // ad account never fills an agent's context. Ads without a parent are the
  // whole account's (or the ones that spent the most, where the network
  // can't list them all).
  async list(
    orgId: string,
    adAccountId: string,
    query: AdsDateRangeDto & {
      level: AdsLevel;
      parentId?: string;
      status?: 'ACTIVE' | 'PAUSED' | 'NOT_ARCHIVED' | 'ALL';
      sort?: 'spend' | 'results' | 'costPerResult' | 'ctr' | 'cpc' | 'name';
      limit?: number;
      cursor?: string;
      includeCreative?: boolean;
    }
  ) {
    this.checkEnabled(orgId);
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    const range = { from: query.from, to: query.to };

    const loaded: { value: AdsEntity[]; fetchedAt: string } =
      query.level === 'CAMPAIGN'
        ? await this.campaignsAt(orgId, adAccountId, range).then(
            ({ value, fetchedAt }) => ({
              value: value.map(
                (campaign: AdsCampaign): AdsEntity => ({
                  ...campaign,
                  level: 'CAMPAIGN',
                })
              ),
              fetchedAt,
            })
          )
        : query.parentId || capabilities.listWithoutParent
        ? await this.entitiesAt(orgId, adAccountId, {
            ...range,
            level: query.level,
            parentId: query.parentId,
          })
        : query.level === 'AD'
        ? await this.topAdsAt(orgId, adAccountId, range)
        : await this.entitiesAt(orgId, adAccountId, {
            ...range,
            level: query.level,
          });

    const status = query.status || 'NOT_ARCHIVED';
    const filtered = loaded.value.filter((row) =>
      status === 'ALL'
        ? true
        : status === 'NOT_ARCHIVED'
        ? row.status !== 'ARCHIVED' &&
          row.delivery?.state !== 'ARCHIVED' &&
          row.delivery?.state !== 'DELETED'
        : status === 'ACTIVE'
        ? (row.delivery?.switch ?? (row.status === 'ACTIVE' ? 'ON' : 'OFF')) ===
          'ON'
        : (row.delivery?.switch ?? (row.status === 'ACTIVE' ? 'ON' : 'OFF')) ===
          'OFF'
    );

    // a ratio means little on a few impressions: those go last
    const sort = query.sort || 'spend';
    const enough = (row: AdsEntity) =>
      (row.metrics?.impressions || 0) >= AdsService.checkMinImpressions;
    const sorted = [...filtered].sort((a, b) => {
      if (sort === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (sort === 'spend' || sort === 'results') {
        return (b.metrics?.[sort] || 0) - (a.metrics?.[sort] || 0);
      }
      if (enough(a) !== enough(b)) {
        return enough(a) ? -1 : 1;
      }
      const av = a.metrics?.[sort];
      const bv = b.metrics?.[sort];
      if (av === undefined || bv === undefined) {
        return av === undefined ? 1 : -1;
      }
      // a higher CTR is better, a lower cost is
      return sort === 'ctr' ? bv - av : av - bv;
    });

    const limit = Math.min(Math.max(query.limit || 25, 1), 100);
    const offset = Math.max(Number(query.cursor) || 0, 0);
    const items = sorted.slice(offset, offset + limit).map((row) => {
      const { creative, ...rest } = row;
      // what an ad shows goes to agents only when asked: its words, its
      // button and link, and a small picture, never the full image
      return query.includeCreative && creative
        ? {
            ...rest,
            creative: {
              text: creative.text,
              headline: creative.headline,
              callToAction: creative.callToAction,
              link: creative.link,
              thumbnail: creative.thumbnail,
              url: creative.url,
              video: creative.video,
              cards: creative.cards,
            },
          }
        : rest;
    });

    return {
      currency: account.currency,
      level: query.level,
      levelName: capabilities.levels[query.level],
      items,
      total: sorted.length,
      ...(offset + limit < sorted.length
        ? { nextCursor: String(offset + limit) }
        : {}),
      fetchedAt: loaded.fetchedAt,
    };
  }

  async capabilities(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { provider, account } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    return {
      ...capabilities,
      currency: account.currency,
      // the decimals budgets take in this currency (0 for JPY, 3 for KWD)
      currencyDecimals: AdsService.decimals(account.currency),
      // the smallest daily budget in the ad account's own currency, when
      // Postiz knows it (the network converts its USD minimum otherwise)
      ...(capabilities.minimumDailyBudgetUsd && account.currency === 'USD'
        ? {
            minimumDailyBudget: {
              amount: capabilities.minimumDailyBudgetUsd,
              currency: 'USD',
            },
          }
        : {}),
    };
  }

  // who the ads of a new campaign can run as
  async identities(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    return this.cached(`ads:identities:${orgId}:${account.id}`, () =>
      this.call(
        () => provider.identities(connection.token, account),
        connection.id
      )
    );
  }

  async searchTargeting(
    orgId: string,
    adAccountId: string,
    query: AdsTargetingSearchDto
  ) {
    this.checkEnabled(orgId);
    const q = query.q.trim();
    // saved audiences are few: an empty search lists them all
    if (q.length < 2 && query.type !== 'audience') {
      return [];
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (
      query.type === 'audience' &&
      !provider.capabilities().targeting.audiences
    ) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network does not target saved audiences through Postiz'
      );
    }
    return this.call(
      () => provider.searchTargeting(connection.token, account, query.type, q),
      connection.id
    );
  }

  // What changed on the network in the range, by whoever changed it (a
  // person in the network's own manager, its automation, Postiz)
  async history(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (!provider.capabilities().history || !provider.history) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        "This ad network doesn't share its change history through Postiz"
      );
    }
    return this.cached(
      `ads:history:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}`,
      () =>
        this.call(
          () => provider.history!(connection.token, account, dates),
          connection.id
        )
    );
  }

  // the network's own drawing of an ad, existing or new, in one placement
  async preview(orgId: string, adAccountId: string, body: AdsPreviewDto) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    if (!provider.preview || !capabilities.previews.length) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        "This ad network doesn't draw previews through Postiz"
      );
    }
    if (!capabilities.previews.some((p) => p.id === body.placement)) {
      throw AdsService.error(400, 'INVALID', 'Unknown placement', {
        validValues: capabilities.previews.map((p) => p.id),
      });
    }
    if (!!body.adId === !!body.creative) {
      throw AdsService.error(
        400,
        'INVALID',
        'Give the ad to draw (adId) or a new one (creative), one of them'
      );
    }
    if (body.creative && capabilities.previewNewAds === false) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network only draws ads that exist, give adId'
      );
    }
    const creative = body.creative
      ? await this.creative(orgId, capabilities, body.creative)
      : undefined;
    return this.call(
      () =>
        provider.preview!(connection.token, account, {
          placement: body.placement,
          ...(body.adId ? { adId: body.adId } : {}),
          ...(creative ? { creative } : {}),
        }),
      connection.id
    );
  }

  // how many people the audience could reach
  async reachEstimate(orgId: string, adAccountId: string, body: AdsReachDto) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    if (!capabilities.reachEstimate || !provider.reachEstimate) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        "This ad network doesn't estimate reach through Postiz"
      );
    }
    AdsService.checkTargeting(capabilities, body.targeting);
    return this.cached(
      `ads:reach:${orgId}:${account.id}:${createHash('sha256')
        .update(JSON.stringify(body))
        .digest('hex')}`,
      () =>
        this.call(
          () =>
            provider.reachEstimate!(connection.token, account, {
              targeting: body.targeting,
              goal: body.goal as AdsGoal,
              ...(body.budget ? { budget: body.budget } : {}),
            }),
          connection.id
        )
    );
  }

  async audiences(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (!provider.capabilities().audiences.read || !provider.audiences) {
      return [];
    }
    return this.cached(
      `ads:audiences:${orgId}:${account.id}:${await this.version(account.id)}`,
      () =>
        this.call(
          () => provider.audiences!(connection.token, account),
          connection.id
        )
    );
  }

  // the lead forms and how many filled them: never what people filled in
  async leadForms(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (!provider.capabilities().conversions.leadForms || !provider.leadForms) {
      return [];
    }
    return this.cached(
      `ads:leadforms:${orgId}:${account.id}:${await this.version(account.id)}`,
      () =>
        this.call(
          () => provider.leadForms!(connection.token, account),
          connection.id
        )
    );
  }

  // The filled forms of one lead form as a CSV, for an admin in the app
  // only: people's own details, never cached and never given to agents
  async leadsCsv(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    query: AdsLeadsQueryDto
  ) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can download leads'
      );
    }
    const dates = this.checkRange(query);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (!provider.capabilities().conversions.leadForms || !provider.leads) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        "This ad network doesn't share leads through Postiz"
      );
    }
    const leads = await this.call(
      () => provider.leads!(connection.token, account, query.formId, dates),
      connection.id
    );

    const columns = [
      'id',
      'createdAt',
      ...[
        ...new Set(
          leads.flatMap((lead) =>
            Object.keys(lead).filter(
              (key) => key !== 'id' && key !== 'createdAt'
            )
          )
        ),
      ].sort(),
    ];
    // a cell that starts like a formula is read as text by spreadsheets
    const cell = (value?: string) => {
      const text = String(value ?? '');
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    return [
      columns.map(cell).join(','),
      ...leads.map((lead) =>
        columns.map((column) => cell(lead[column])).join(',')
      ),
    ].join('\n');
  }

  async conversionEvents(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (
      !provider.capabilities().conversions.events ||
      !provider.conversionEvents
    ) {
      return [];
    }
    return this.cached(
      `ads:events:${orgId}:${account.id}:${await this.version(account.id)}`,
      () =>
        this.call(
          () => provider.conversionEvents!(connection.token, account),
          connection.id
        )
    );
  }

  // ads others run, from the network's public library
  async adLibrary(
    orgId: string,
    adAccountId: string,
    query: AdsLibraryQueryDto
  ) {
    this.checkEnabled(orgId);
    const { connection, provider } = await this.adAccount(orgId, adAccountId);
    if (!provider.capabilities().adLibrary || !provider.adLibrary) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        "This ad network's ad library is not available through Postiz"
      );
    }
    const q = query.q.trim();
    if (q.length < 2) {
      return [];
    }
    return this.cached(
      `ads:library:${provider.identifier}:${query.country}:${createHash(
        'sha256'
      )
        .update(q.toLowerCase())
        .digest('hex')}`,
      () =>
        this.call(
          () =>
            provider.adLibrary!(connection.token, {
              q,
              country: query.country,
            }),
          connection.id
        )
    );
  }

  // The account check: the problems the numbers show, each with the change
  // that answers it (findingId on the proposal). Judged on the range given;
  // a check without the data it needs says unknown, never pass.
  async checkAccount(
    orgId: string,
    adAccountId: string,
    range: AdsDateRangeDto
  ) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    const [results, campaigns, ads, limit] = await Promise.all([
      this.results(orgId, adAccountId, range),
      this.campaigns(orgId, adAccountId, range),
      capabilities.listWithoutParent
        ? this.entities(orgId, adAccountId, { ...range, level: 'AD' })
        : this.topAds(orgId, adAccountId, range),
      this._adsRepository.getSpendLimit(orgId, account.id),
    ]);
    const adSets = capabilities.listWithoutParent
      ? await this.entities(orgId, adAccountId, { ...range, level: 'ADSET' })
      : null;

    const total = results.totals.spend || 0;
    const days = dayjs(dates.to).diff(dayjs(dates.from), 'day') + 1;
    const window = `${dates.from} to ${dates.to}`;
    const money = (amount: number) =>
      AdsService.money(amount, account.currency);
    const share = (spend = 0) => (total ? spend / total : 0);
    const enough = (row: { metrics?: AdsMetrics }) =>
      (row.metrics?.impressions || 0) >= AdsService.checkMinImpressions &&
      share(row.metrics?.spend) >= AdsService.checkMinShare;
    const ref = (level: AdsLevel, row: { id: string; name: string }) => ({
      level,
      id: row.id,
      name: row.name,
    });
    const running = <T extends AdsEntity | AdsCampaign>(row: T) =>
      (row.delivery?.switch ?? (row.status === 'ACTIVE' ? 'ON' : 'OFF')) ===
      'ON';

    type Check = {
      id: string;
      severity: 'high' | 'medium' | 'low';
      title: string;
      status: AdsCheckStatus;
      why?: string;
      findings: AdsFinding[];
    };
    const finding = (
      checkId: string,
      entity: { level: AdsLevel; id: string; name: string } | undefined,
      rest: Omit<AdsFinding, 'id' | 'checkId' | 'severity' | 'title' | 'entity'>
    ): AdsFinding => ({
      id: `${checkId}:${entity?.id || 'account'}`,
      checkId,
      severity: AdsService.checks[checkId].severity,
      title: AdsService.checks[checkId].title,
      ...(entity ? { entity } : {}),
      ...rest,
    });
    const check = (
      id: string,
      status: AdsCheckStatus,
      findings: AdsFinding[] = [],
      why?: string
    ): Check => ({
      id,
      ...AdsService.checks[id],
      status: findings.length ? 'fail' : status,
      ...(why ? { why } : {}),
      findings,
    });

    if ((results.totals.impressions || 0) < AdsService.checkMinImpressions) {
      return {
        currency: account.currency,
        range: dates,
        fetchedAt: results.fetchedAt,
        checks: Object.keys(AdsService.checks).map((id) =>
          check(
            id,
            'too_early',
            [],
            `Fewer than ${AdsService.checkMinImpressions} impressions in the range: too early to judge`
          )
        ),
      };
    }

    const checks: Check[] = [];

    // the same people saw the ad too often: it gets fewer clicks
    const withFrequency = ads.filter(
      (ad) => ad.metrics?.frequency !== undefined
    );
    checks.push(
      check(
        'CREATIVE_FATIGUE',
        withFrequency.length ? 'pass' : 'unknown',
        withFrequency
          .filter(
            (ad) => enough(ad) && running(ad) && ad.metrics!.frequency! > 3.5
          )
          .map((ad) =>
            finding('CREATIVE_FATIGUE', ref('AD', ad), {
              detail: `People saw "${ad.name}" ${ad.metrics!.frequency!.toFixed(
                1
              )} times on average: a new picture or text gets attention back`,
              evidence: [
                {
                  metric: 'frequency',
                  value: ad.metrics!.frequency!,
                  compareTo: 3.5,
                  window,
                },
              ],
              atStake: ad.metrics!.spend / days,
              refreshCreative: true,
            })
          ),
        withFrequency.length
          ? undefined
          : "This ad network doesn't share how often people saw an ad"
      )
    );

    // spend without a single result
    const withResults = ads.filter((ad) => ad.metrics?.results !== undefined);
    const typical =
      results.totals.costPerResult ??
      (results.totals.results ? total / results.totals.results : undefined);
    checks.push(
      check(
        'ZERO_RESULT_SPEND',
        withResults.length ? 'pass' : 'unknown',
        withResults
          .filter(
            (ad) =>
              running(ad) &&
              ad.metrics!.results === 0 &&
              ad.metrics!.spend >=
                Math.max(
                  total * AdsService.checkMinShare,
                  (typical || 0) * 3
                ) &&
              ad.metrics!.spend > 0
          )
          .map((ad) =>
            finding('ZERO_RESULT_SPEND', ref('AD', ad), {
              detail: `"${ad.name}" spent ${money(
                ad.metrics!.spend
              )} without a result${
                typical
                  ? `, ${money(typical)} brings one elsewhere in this account`
                  : ''
              }`,
              evidence: [
                { metric: 'spend', value: ad.metrics!.spend, window },
                { metric: 'results', value: 0, window },
              ],
              atStake: ad.metrics!.spend / days,
              ...(capabilities.adStatus
                ? {
                    suggestedChange: {
                      action: 'PAUSE' as const,
                      level: 'AD' as AdsLevel,
                      entityId: ad.id,
                    },
                  }
                : {}),
            })
          ),
        withResults.length
          ? undefined
          : "This ad network doesn't share results per ad"
      )
    );

    // a lower daily budget for what costs too much, where it holds one
    const lower = (campaign: AdsCampaign) =>
      campaign.dailyBudget
        ? {
            suggestedChange: {
              action: 'SET_BUDGET' as const,
              level: 'CAMPAIGN' as AdsLevel,
              entityId: campaign.id,
              budgetType: 'DAILY' as const,
              amount: AdsService.round(
                campaign.dailyBudget.amount * 0.8,
                account.currency
              ),
              from: campaign.dailyBudget.amount,
            },
          }
        : {};

    checks.push(
      limit?.targetCpa
        ? check(
            'CPA_OVER_TARGET',
            'pass',
            campaigns
              .filter(
                (campaign) =>
                  running(campaign) &&
                  enough(campaign) &&
                  (campaign.metrics?.results || 0) >= 3 &&
                  (campaign.metrics?.costPerResult || 0) >
                    limit.targetCpa! * 1.3
              )
              .map((campaign) =>
                finding('CPA_OVER_TARGET', ref('CAMPAIGN', campaign), {
                  detail: `A result of "${campaign.name}" costs ${money(
                    campaign.metrics!.costPerResult!
                  )}, your target is ${money(limit.targetCpa!)}`,
                  evidence: [
                    {
                      metric: 'costPerResult',
                      value: campaign.metrics!.costPerResult!,
                      compareTo: limit.targetCpa!,
                      window,
                    },
                  ],
                  atStake:
                    campaign.dailyBudget?.amount ??
                    (campaign.metrics?.spend || 0) / days,
                  ...lower(campaign),
                })
              )
          )
        : check(
            'CPA_OVER_TARGET',
            'not_applicable',
            [],
            'Set a target cost per result in the spend limit'
          )
    );

    checks.push(
      limit?.targetRoas
        ? check(
            'ROAS_UNDER_TARGET',
            campaigns.some((campaign) => campaign.metrics?.roas !== undefined)
              ? 'pass'
              : 'unknown',
            campaigns
              .filter(
                (campaign) =>
                  running(campaign) &&
                  enough(campaign) &&
                  campaign.metrics?.roas !== undefined &&
                  campaign.metrics.roas < limit.targetRoas! * 0.7
              )
              .map((campaign) =>
                finding('ROAS_UNDER_TARGET', ref('CAMPAIGN', campaign), {
                  detail: `"${
                    campaign.name
                  }" returns ${campaign.metrics!.roas!.toFixed(
                    2
                  )} for each 1 spent, your target is ${limit.targetRoas}`,
                  evidence: [
                    {
                      metric: 'roas',
                      value: campaign.metrics!.roas!,
                      compareTo: limit.targetRoas!,
                      window,
                    },
                  ],
                  atStake:
                    campaign.dailyBudget?.amount ??
                    (campaign.metrics?.spend || 0) / days,
                  ...lower(campaign),
                })
              )
          )
        : check(
            'ROAS_UNDER_TARGET',
            'not_applicable',
            [],
            'Set a target return on ad spend in the spend limit'
          )
    );

    // the network can't finish learning with this budget or audience
    const learning = (adSets || []).filter((adSet) => adSet.delivery?.learning);
    checks.push(
      check(
        'LEARNING_LIMITED',
        learning.length ? 'pass' : 'unknown',
        learning
          .filter(
            (adSet) => running(adSet) && adSet.delivery.learning === 'LIMITED'
          )
          .map((adSet) =>
            finding('LEARNING_LIMITED', ref('ADSET', adSet), {
              detail: `"${adSet.name}" gets too few results for the ad network to learn who to show it to: a bigger budget, a wider audience or merging it with another helps`,
              evidence: [
                {
                  metric: 'results',
                  value: adSet.metrics?.results || 0,
                  window,
                },
              ],
              atStake: (adSet.metrics?.spend || 0) / days,
            })
          ),
        learning.length
          ? undefined
          : "This ad network doesn't say when it is learning"
      )
    );

    // spends its whole budget every day while it costs what it should
    checks.push(
      check(
        'BUDGET_LIMITED',
        'pass',
        campaigns
          .filter(
            (campaign) =>
              running(campaign) &&
              campaign.dailyBudget &&
              enough(campaign) &&
              (campaign.metrics?.spend || 0) >=
                campaign.dailyBudget.amount * days * 0.95 &&
              (!limit?.targetCpa ||
                (campaign.metrics?.costPerResult !== undefined &&
                  campaign.metrics.costPerResult <= limit.targetCpa))
          )
          .map((campaign) =>
            finding('BUDGET_LIMITED', ref('CAMPAIGN', campaign), {
              detail: `"${
                campaign.name
              }" spent its whole daily budget of ${money(
                campaign.dailyBudget!.amount
              )} every day${
                limit?.targetCpa ? ' at or under your target cost' : ''
              }: it could get more with more budget`,
              evidence: [
                {
                  metric: 'spend',
                  value: campaign.metrics!.spend,
                  compareTo: campaign.dailyBudget!.amount * days,
                  window,
                },
              ],
              suggestedChange: {
                action: 'SET_BUDGET',
                level: 'CAMPAIGN',
                entityId: campaign.id,
                budgetType: 'DAILY',
                amount: AdsService.round(
                  campaign.dailyBudget!.amount * 1.2,
                  account.currency
                ),
                from: campaign.dailyBudget!.amount,
              },
            })
          )
      )
    );

    checks.push(
      check(
        'REJECTED_ADS',
        'pass',
        ads
          .filter((ad) => ad.delivery?.state === 'REJECTED')
          .map((ad) =>
            finding('REJECTED_ADS', ref('AD', ad), {
              detail: `The ad network rejected "${ad.name}"${
                ad.delivery.text ? `: ${ad.delivery.text}` : ''
              }`,
              evidence: [],
              refreshCreative: true,
            })
          )
      )
    );

    // one or two ads take nearly everything: nothing else gets tested
    const bySpend = [...ads].sort(
      (a, b) => (b.metrics?.spend || 0) - (a.metrics?.spend || 0)
    );
    const top = bySpend[0];
    checks.push(
      check(
        'SPEND_CONCENTRATION',
        'pass',
        bySpend.length >= 4 && top && share(top.metrics?.spend) > 0.6
          ? [
              finding('SPEND_CONCENTRATION', ref('AD', top), {
                detail: `"${top.name}" took ${Math.round(
                  share(top.metrics?.spend) * 100
                )}% of the spend: the other ads barely run, so they are never really tested`,
                evidence: [
                  {
                    metric: 'spendShare',
                    value: share(top.metrics?.spend),
                    compareTo: 0.6,
                    window,
                  },
                ],
              }),
            ]
          : []
      )
    );

    // the month's spend against its budget
    if (limit?.monthlyBudget) {
      const today = dayjs.utc();
      const month = await this.results(orgId, adAccountId, {
        from: today.startOf('month').format('YYYY-MM-DD'),
        to: today.format('YYYY-MM-DD'),
      }).catch(() => null);
      const expected =
        (limit.monthlyBudget * today.date()) / today.daysInMonth();
      const spent = month?.totals.spend;
      checks.push(
        check(
          'PACING',
          month ? 'pass' : 'unknown',
          spent !== undefined &&
            expected &&
            Math.abs(spent - expected) / expected > 0.2
            ? [
                finding('PACING', undefined, {
                  detail: `${money(spent)} spent this month, ${money(
                    Math.round(expected)
                  )} was expected by today for a month's budget of ${money(
                    limit.monthlyBudget
                  )}: ${spent > expected ? 'ahead of' : 'behind'} the pace`,
                  evidence: [
                    {
                      metric: 'spend',
                      value: spent,
                      compareTo: expected,
                      window: 'this month',
                    },
                  ],
                }),
              ]
            : []
        )
      );
    } else {
      checks.push(
        check(
          'PACING',
          'not_applicable',
          [],
          "Set a month's budget in the spend limit"
        )
      );
    }

    // a day that spent far more than the week before it
    const daily = results.daily;
    const last = daily[daily.length - 1];
    const before = daily
      .slice(-8, -1)
      .map((day) => day.spend)
      .sort((a, b) => a - b);
    const median = before.length ? before[Math.floor(before.length / 2)] : 0;
    checks.push(
      check(
        'SPEND_ANOMALY',
        before.length >= 7 ? 'pass' : 'unknown',
        before.length >= 7 && last && median > 0 && last.spend > median * 2
          ? [
              finding('SPEND_ANOMALY', undefined, {
                detail: `${last.date} spent ${money(
                  last.spend
                )}, more than twice the usual ${money(median)} a day`,
                evidence: [
                  {
                    metric: 'spend',
                    value: last.spend,
                    compareTo: median,
                    window: last.date,
                  },
                ],
              }),
            ]
          : [],
        before.length >= 7 ? undefined : 'Needs at least 8 days in the range'
      )
    );

    return {
      currency: account.currency,
      range: dates,
      fetchedAt: results.fetchedAt,
      checks: checks.sort(
        (a, b) =>
          (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1) ||
          ['high', 'medium', 'low'].indexOf(a.severity) -
            ['high', 'medium', 'low'].indexOf(b.severity)
      ),
    };
  }

  // a suggested budget rounded the way the currency counts
  static round(amount: number, currency: string) {
    const factor = Math.pow(10, AdsService.decimals(currency));
    return Math.max(1 / factor, Math.round(amount * factor) / factor);
  }

  // the organization's published posts the ad network can promote
  async boostablePosts(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account } = await this.adAccount(orgId, adAccountId);
    const posts = await this._adsRepository.getPublishedPosts(
      orgId,
      this.channelsOf(account.provider)
    );
    return posts.map((post) => ({
      ...post,
      content: post.content.slice(0, 500),
    }));
  }

  // Newest first, a page at a time: nextCursor is the time to ask before.
  // Each change says what it targets (to link it to its row), what it
  // changes from and to, and who asked and approved by name.
  async getChanges(orgId: string, query: AdsChangesQueryDto) {
    this.checkEnabled(orgId);
    const take = query.limit || 100;
    const changes = await this._adsRepository.getChanges(orgId, {
      adAccountId: query.adAccountId,
      status:
        query.status === 'open'
          ? AdsService.openStatuses
          : query.status === 'closed'
          ? AdsService.closedStatuses
          : undefined,
      take: take + 1,
      before:
        query.before && dayjs(query.before).isValid()
          ? dayjs(query.before).toDate()
          : undefined,
      agent:
        query.actor === 'agent'
          ? true
          : query.actor === 'person'
          ? false
          : undefined,
      action: query.action as AdChangeAction | undefined,
      riskClass: query.riskClass as AdRiskClass | undefined,
      groupId: query.groupId,
      from: query.from ? dayjs.utc(query.from).toDate() : undefined,
      to: query.to ? dayjs.utc(query.to).add(1, 'day').toDate() : undefined,
    });
    const page = changes.slice(0, take);

    const names = await this._adsRepository.getUserNames(orgId, [
      ...new Set(
        page
          .flatMap((change) => [
            change.createdById,
            change.approvedById,
            change.rejectedById,
          ])
          .filter((id): id is string => !!id)
      ),
    ]);

    return {
      changes: page.map((change) => AdsService.describeChange(change, names)),
      ...(changes.length > take
        ? { nextCursor: page[page.length - 1].createdAt.toISOString() }
        : {}),
    };
  }

  async getChange(orgId: string, id: string) {
    this.checkEnabled(orgId);
    const change = await this._adsRepository.getChange(orgId, id);
    if (!change) {
      throw AdsService.error(404, 'NOT_FOUND', 'Change not found');
    }
    const { organizationId: _org, ...rest } = change;
    const names = await this._adsRepository.getUserNames(
      orgId,
      [rest.createdById, rest.approvedById, rest.rejectedById].filter(
        (userId): userId is string => !!userId
      )
    );
    return AdsService.describeChange(rest, names);
  }

  // One change as the page and agents read it: the stored JSON parsed, the
  // checksum (internal) left out, names instead of ids
  static describeChange<
    T extends {
      payload: string;
      checksum?: string;
      result?: string | null;
      spend?: string | null;
      warnings?: string | null;
      impact?: string | null;
      status: AdChangeStatus;
      updatedAt: Date;
      createdById?: string | null;
      approvedById?: string | null;
      rejectedById?: string | null;
    }
  >(change: T, names: Record<string, string>) {
    const { payload, checksum: _checksum, ...rest } = change;
    const parse = <V>(value?: string | null): V | undefined => {
      if (!value) {
        return undefined;
      }
      try {
        return JSON.parse(value) as V;
      } catch (err) {
        return undefined;
      }
    };
    const details = parse<AdsChangePayload>(payload) || {};
    const entityId = details.entityId || details.ad?.adSetId;
    return {
      ...rest,
      result: parse<AdsCreated & { recovered?: boolean }>(change.result),
      spend: parse<AdsSpend>(change.spend),
      warnings: parse<string[]>(change.warnings) || [],
      impact: parse<{
        before: AdsMetrics;
        after: AdsMetrics;
        days: number;
        readAt: string;
      }>(change.impact),
      createdByName: change.createdById ? names[change.createdById] : undefined,
      approvedByName: change.approvedById
        ? names[change.approvedById]
        : undefined,
      rejectedByName: change.rejectedById
        ? names[change.rejectedById]
        : undefined,
      target: entityId
        ? {
            level: details.level || ('ADSET' as AdsLevel),
            entityId,
            entityName: details.entityName,
          }
        : undefined,
      set: details.change,
      before: details.before,
      details,
      expiresAt:
        change.status === 'PROPOSED'
          ? dayjs(change.updatedAt).add(AdsService.approvalDays, 'day').toDate()
          : undefined,
    };
  }

  async getSpendLimit(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account } = await this.adAccount(orgId, adAccountId);
    const limit = await this._adsRepository.getSpendLimit(orgId, account.id);
    return {
      currency: account.currency,
      currencyDecimals: AdsService.decimals(account.currency),
      limit: limit
        ? {
            ...limit,
            protectedEntities: AdsService.protectedOf(limit),
          }
        : null,
    };
  }

  // The spend limit, caps and goals of the ad account. A field the request
  // leaves out keeps what it was, except the four of the first version
  // (the page always sends them: empty means no limit).
  async setSpendLimit(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsSpendLimitDto
  ) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin || !author.userId) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can change the spend limit'
      );
    }
    const { account } = await this.adAccount(orgId, adAccountId);
    const current = await this._adsRepository.getSpendLimit(orgId, account.id);
    const keep = <K extends keyof AdsSpendLimitDto>(
      key: K,
      fallback: unknown
    ) => (body[key] !== undefined ? body[key] ?? null : fallback ?? null);

    const saved = await this._adsRepository.upsertSpendLimit(
      orgId,
      account.id,
      author.userId,
      {
        maxDailyBudget: body.maxDailyBudget ?? null,
        maxLifetimeBudget: body.maxLifetimeBudget ?? null,
        maxIncreasePercent: body.maxIncreasePercent ?? null,
        agentApply: body.agentApply,
        maxAccountDailyBudget: keep(
          'maxAccountDailyBudget',
          current?.maxAccountDailyBudget
        ) as number | null,
        cooldownHours: keep('cooldownHours', current?.cooldownHours) as
          | number
          | null,
        protectedEntities:
          body.protectedEntities !== undefined
            ? JSON.stringify(
                (body.protectedEntities || []).map(({ level, id, name }) => ({
                  level,
                  id,
                  name,
                }))
              )
            : current?.protectedEntities ?? null,
        targetCpa: keep('targetCpa', current?.targetCpa) as number | null,
        targetRoas: keep('targetRoas', current?.targetRoas) as number | null,
        monthlyBudget: keep('monthlyBudget', current?.monthlyBudget) as
          | number
          | null,
        monthlyBudgetHard:
          body.monthlyBudgetHard ?? current?.monthlyBudgetHard ?? false,
        mainConversion: keep('mainConversion', current?.mainConversion) as
          | string
          | null,
      }
    );
    // the account check measures against the goals
    await this.bumpVersion(account.id);
    return { ...saved, protectedEntities: AdsService.protectedOf(saved) };
  }

  static protectedOf(limit?: { protectedEntities?: string | null } | null) {
    if (!limit?.protectedEntities) {
      return [] as Array<{ level: AdsLevel; id: string; name: string }>;
    }
    try {
      return JSON.parse(limit.protectedEntities) as Array<{
        level: AdsLevel;
        id: string;
        name: string;
      }>;
    } catch (err) {
      return [];
    }
  }

  // The AI agents connected to the organization and what each may do with
  // ads: one that was never set is STANDARD (the risk class rules)
  async getAgents(orgId: string) {
    this.checkEnabled(orgId);
    const { authorizations, access } = await this._adsRepository.getAgents(
      orgId
    );
    const byApp = new Map(access.map((row) => [row.oauthAppId, row]));
    const apps = new Map<string, { name: string; connectedAt: Date }>();
    for (const authorization of authorizations) {
      if (!apps.has(authorization.oauthAppId)) {
        apps.set(authorization.oauthAppId, {
          name: authorization.oauthApp.name,
          connectedAt: authorization.createdAt,
        });
      }
    }
    // agents without an OAuth app (an API key, the AI chat in Postiz) share
    // one row, so they can be limited too
    apps.set(AdsService.keyAgent, {
      name: 'API key and the Postiz AI chat',
      connectedAt: byApp.get(AdsService.keyAgent)?.updatedAt || new Date(0),
    });
    const since = dayjs().subtract(1, 'day').toDate();
    return Promise.all(
      [...apps.entries()].map(async ([oauthAppId, app]) => ({
        oauthAppId,
        name: app.name,
        connectedAt: app.connectedAt,
        level: byApp.get(oauthAppId)?.level || 'STANDARD',
        maxChangesPerDay: byApp.get(oauthAppId)?.maxChangesPerDay ?? null,
        changesToday: await this._adsRepository.countAgentChanges(
          orgId,
          oauthAppId,
          since
        ),
      }))
    );
  }

  async setAgentAccess(
    orgId: string,
    oauthAppId: string,
    author: AdsAuthor,
    body: AdsAgentAccessDto
  ) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin || !author.userId) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can change what an agent may do'
      );
    }
    const agent = (await this.getAgents(orgId)).find(
      (row) => row.oauthAppId === oauthAppId
    );
    if (!agent) {
      throw AdsService.error(404, 'NOT_FOUND', 'Agent not found');
    }
    return this._adsRepository.upsertAgentAccess(
      orgId,
      oauthAppId,
      author.userId,
      {
        name: agent.name.slice(0, 100),
        level: body.level,
        maxChangesPerDay: body.maxChangesPerDay ?? null,
      }
    );
  }

  // pause, resume or archive
  async proposeStatus(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsStatusChangeDto,
    groupId?: string
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'STATUS', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const entity = await this.call(
      () =>
        provider.entity(connection.token, account, body.level, body.entityId),
      connection.id
    );

    const capabilities = provider.capabilities();
    const label = capabilities.levels[body.level].toLowerCase();
    AdsService.checkSwitch(entity, body.status, label, capabilities);
    const undo = await this.checkUndo(orgId, body.undoOf, entity);

    const action =
      body.status === 'ACTIVE'
        ? 'ACTIVATE'
        : body.status === 'PAUSED'
        ? 'PAUSE'
        : 'ARCHIVE';
    const riskClass: AdsRiskClass =
      action === 'ACTIVATE'
        ? 'ADDS_SPEND'
        : action === 'PAUSE'
        ? 'REDUCES_SPEND'
        : 'DESTRUCTIVE';

    const verb =
      action === 'ACTIVATE'
        ? 'Turn on'
        : action === 'PAUSE'
        ? 'Pause'
        : capabilities.remove?.verb === 'delete'
        ? 'Delete'
        : 'Archive';

    const spend =
      action === 'ACTIVATE'
        ? await this.activationSpend(connection, account, provider, entity)
        : {
            daily: entity.dailyBudget?.amount,
            lifetime: entity.lifetimeBudget?.amount,
          };

    return this.propose(orgId, account, author, {
      action,
      riskClass,
      summary: `${undo}${verb} the ${label} "${entity.name}"`,
      spend,
      request: { ...body, checksum: repeat.checksum },
      groupId,
      undoOf: body.undoOf,
      ancestors: () => this.campaignOf(connection, account, provider, entity),
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
        ...(entity.parentId ? { parentId: entity.parentId } : {}),
        change: { status: body.status },
        before: AdsService.snapshot(entity),
      },
    });
  }

  async proposeBudget(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsBudgetChangeDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'BUDGET', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const entity = await this.call(
      () =>
        provider.entity(connection.token, account, body.level, body.entityId),
      connection.id
    );

    if (!(body.amount > 0) || body.level === ('AD' as string)) {
      throw AdsService.error(400, 'INVALID', 'Invalid budget');
    }
    AdsService.checkAmount(body.amount, account.currency);
    AdsService.checkMinimum(provider.capabilities(), account.currency, {
      type: body.type,
      amount: body.amount,
    });

    const current =
      body.type === 'DAILY' ? entity.dailyBudget : entity.lifetimeBudget;
    if (!current) {
      throw AdsService.error(
        400,
        'INVALID',
        `This ${provider
          .capabilities()
          .levels[
            body.level
          ].toLowerCase()} has no ${body.type.toLowerCase()} budget to change`
      );
    }
    // worked out from another budget (a suggestion read before someone
    // changed it): sent as it is, a cut could become a raise
    if (
      body.from !== undefined &&
      AdsService.round(current.amount, account.currency) !==
        AdsService.round(body.from, account.currency)
    ) {
      throw AdsService.error(
        409,
        'CHANGED_SINCE',
        `The budget is ${AdsService.money(
          current.amount,
          account.currency
        )} now, not ${AdsService.money(
          body.from,
          account.currency
        )}: check it again before changing it`
      );
    }
    // what it replaces (a daily budget set to start later, today's runs
    // until then) tells a raise from a cut; the caps count the most it may
    // spend a day (current)
    const replaced =
      AdsService.replacedBudget(entity, body.type === 'DAILY') || current;
    if (replaced.amount === body.amount) {
      throw AdsService.error(
        400,
        'INVALID',
        'The budget is already that amount'
      );
    }

    const increase = body.amount > replaced.amount;
    const label = provider.capabilities().levels[body.level].toLowerCase();
    const undo = await this.checkUndo(orgId, body.undoOf, entity);

    return this.propose(orgId, account, author, {
      action: 'SET_BUDGET',
      riskClass: increase ? 'ADDS_SPEND' : 'REDUCES_SPEND',
      summary: `${undo}Change the ${body.type.toLowerCase()} budget of the ${label} "${
        entity.name
      }" from ${AdsService.money(replaced.amount, account.currency)}${
        replaced.amount !== current.amount
          ? ` (set to start later, ${AdsService.money(
              current.amount,
              account.currency
            )} until then)`
          : ''
      } to ${AdsService.money(body.amount, account.currency)}`,
      spend: {
        ...(body.type === 'DAILY'
          ? {
              daily: body.amount,
              ...(increase
                ? { addedDaily: Math.max(0, body.amount - current.amount) }
                : {}),
            }
          : {
              lifetime: body.amount,
              ...(increase
                ? { addedLifetime: body.amount - current.amount }
                : {}),
            }),
        increasePercent: increase
          ? AdsService.percent(replaced.amount, body.amount)
          : undefined,
      },
      request: { ...body, checksum: repeat.checksum },
      undoOf: body.undoOf,
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
        ...(entity.parentId ? { parentId: entity.parentId } : {}),
        change:
          body.type === 'DAILY'
            ? { dailyBudget: body.amount }
            : { lifetimeBudget: body.amount },
        before: AdsService.snapshot(entity),
      },
    });
  }

  // A new name, end date or left-out locations of something that exists.
  // A later end (or none) keeps it spending: that adds spend; an earlier one
  // takes it away; a name or fewer places spend the same.
  async proposeUpdate(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsUpdateDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'UPDATE', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    const editable = capabilities.edit[body.level];
    const label = capabilities.levels[body.level].toLowerCase();

    const endTime = body.removeEndTime ? null : body.endTime;
    const change: AdsEntityChange = {
      ...(body.name !== undefined ? { name: body.name.trim() } : {}),
      ...(endTime !== undefined ? { endTime } : {}),
      ...(body.excludeLocations?.length
        ? { excludeLocations: body.excludeLocations }
        : {}),
    };
    if (!Object.keys(change).length) {
      throw AdsService.error(
        400,
        'INVALID',
        'Nothing to change: give a name, an end date or locations to leave out'
      );
    }
    if (change.name !== undefined && (!editable.name || !change.name)) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        change.name
          ? `The name of an ${label} can't be changed on this ad network`
          : 'The name is empty'
      );
    }
    if (change.endTime !== undefined && !editable.endTime) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        `The end date of an ${label} can't be changed on this ad network`
      );
    }
    if (change.excludeLocations && !editable.excludeLocations) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        `Locations can't be left out of an ${label} on this ad network`
      );
    }
    if (change.endTime && !dayjs(change.endTime).isAfter(dayjs())) {
      throw AdsService.error(400, 'INVALID', 'The end date has passed');
    }

    const entity = await this.call(
      () =>
        provider.entity(connection.token, account, body.level, body.entityId),
      connection.id
    );
    const undo = await this.checkUndo(orgId, body.undoOf, entity);

    const stop = entity.stopTime ? dayjs(entity.stopTime) : null;
    const longer =
      change.endTime !== undefined &&
      (change.endTime === null
        ? !!stop
        : !stop || dayjs(change.endTime).isAfter(stop));
    const shorter =
      change.endTime !== undefined &&
      !!change.endTime &&
      (!stop || dayjs(change.endTime).isBefore(stop));
    // a lifetime budget spends what is left of it sooner
    const sooner =
      shorter && change.endTime
        ? await this.shortenSpend(
            orgId,
            connection,
            account,
            provider,
            entity,
            change.endTime
          )
        : null;
    const riskClass: AdsRiskClass =
      longer || sooner
        ? 'ADDS_SPEND'
        : shorter && change.name === undefined && !change.excludeLocations
        ? 'REDUCES_SPEND'
        : 'NO_SPEND';

    const parts = [
      ...(change.name !== undefined ? [`rename it to "${change.name}"`] : []),
      ...(change.endTime !== undefined
        ? [
            change.endTime === null
              ? 'remove its end date'
              : `end it on ${dayjs(change.endTime)
                  .utc()
                  .format('YYYY-MM-DD HH:mm')} UTC`,
          ]
        : []),
      ...(change.excludeLocations
        ? [
            `leave out ${change.excludeLocations
              .map((location) => location.name)
              .join(', ')}`,
          ]
        : []),
    ];

    return this.propose(orgId, account, author, {
      action: 'UPDATE',
      riskClass,
      summary: `${undo}Change the ${label} "${entity.name}": ${parts.join(
        ', '
      )}`,
      spend:
        sooner ||
        (riskClass === 'ADDS_SPEND'
          ? await this.extendSpend(connection, account, provider, entity)
          : {}),
      request: { ...body, checksum: repeat.checksum },
      undoOf: body.undoOf,
      ancestors: () => this.campaignOf(connection, account, provider, entity),
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
        ...(entity.parentId ? { parentId: entity.parentId } : {}),
        change,
        before: AdsService.snapshot(entity),
      },
    });
  }

  // A paused copy next to the original: it spends nothing until turned on
  async proposeDuplicate(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsDuplicateDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'DUPLICATE', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    if (!body.name.trim()) {
      throw AdsService.error(400, 'INVALID', 'The name of the copy is empty');
    }
    if (!capabilities.duplicate || !provider.duplicate) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network has no copy of a campaign, ad set or ad through Postiz'
      );
    }
    const entity = await this.call(
      () =>
        provider.entity(connection.token, account, body.level, body.entityId),
      connection.id
    );
    const label = capabilities.levels[body.level].toLowerCase();

    return this.propose(orgId, account, author, {
      action: 'DUPLICATE',
      riskClass: 'NO_SPEND',
      summary: `Copy the ${label} "${
        entity.name
      }" as "${body.name.trim()}", created paused`,
      spend: {},
      request: { ...body, checksum: repeat.checksum },
      ancestors: () => this.campaignOf(connection, account, provider, entity),
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
        ...(entity.parentId ? { parentId: entity.parentId } : {}),
        duplicate: { name: body.name.trim() },
      },
    });
  }

  // A lookalike of a saved audience: it costs nothing until an ad uses it
  async proposeLookalike(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsLookalikeDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'LOOKALIKE', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    if (
      !provider.capabilities().audiences.lookalike ||
      !provider.createLookalike ||
      !provider.audiences
    ) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'Lookalike audiences can not be made on this ad network through Postiz'
      );
    }
    const audiences = await this.call(
      () => provider.audiences!(connection.token, account),
      connection.id
    );
    const source = audiences.find((a) => a.id === body.sourceAudienceId);
    if (!source) {
      throw AdsService.error(
        400,
        'INVALID',
        'The audience to copy was not found in this ad account',
        { validValues: audiences.map((a) => a.id).slice(0, 50) }
      );
    }

    return this.propose(orgId, account, author, {
      action: 'CREATE_AUDIENCE',
      riskClass: 'NO_SPEND',
      summary: `Make the ${
        body.percent
      }% lookalike audience "${body.name.trim()}" of "${source.name}" in ${
        body.country
      }`,
      spend: {},
      request: { ...body, checksum: repeat.checksum },
      payload: {
        entityName: source.name,
        lookalike: {
          name: body.name.trim(),
          sourceAudienceId: source.id,
          country: body.country,
          percent: body.percent,
        },
      },
    });
  }

  // Several campaigns, ad sets or ads paused or turned on at once: one
  // change each, proposed together (one groupId), approved together
  async proposeBatchStatus(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsBatchStatusDto
  ) {
    this.checkEnabled(orgId);
    const groupId = makeId(20);
    // the batches of one click are asked when the first one was (earlier
    // only holds more for a person)
    const asked = body.askedAt ? new Date(body.askedAt) : undefined;
    const by =
      asked && author.at && asked.getTime() < author.at.getTime()
        ? { ...author, at: asked }
        : author;
    const changes: Awaited<ReturnType<AdsService['proposeStatus']>>[] = [];
    const errors: Array<{ entityId: string; code: string; message: string }> =
      [];
    for (const entityId of [...new Set(body.entityIds)]) {
      try {
        changes.push(
          await this.proposeStatus(
            orgId,
            adAccountId,
            by,
            {
              level: body.level,
              entityId,
              status: body.status,
              reason: body.reason,
            },
            groupId
          )
        );
      } catch (err) {
        errors.push({ entityId, ...AdsService.errorOf(err) });
      }
    }
    return { groupId, askedAt: by.at, changes, errors };
  }

  // Pause everything running on one ad account, or on all of them: what
  // Postiz launched (scope postiz) or every campaign (scope all). Pausing
  // only takes spend away, so it is applied at once.
  async killSwitch(orgId: string, author: AdsAuthor, body: AdsKillSwitchDto) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin || !author.userId) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can pause everything at once'
      );
    }
    const accounts = (await this._adsRepository.getAdAccounts(orgId)).filter(
      (account) => !body.adAccountId || account.id === body.adAccountId
    );
    if (body.adAccountId && !accounts.length) {
      throw AdsService.error(404, 'NOT_FOUND', 'Ad account not found');
    }

    const groupId = makeId(20);
    const today = dayjs.utc().format('YYYY-MM-DD');
    const paused: Array<{ adAccountId: string; changeId: string }> = [];
    const errors: Array<{
      adAccountId: string;
      entityId?: string;
      entityName?: string;
      message: string;
    }> = [];

    let stopped = 0;
    for (const account of accounts) {
      try {
        // agents' changes that add spend wait for a person for a day,
        // whatever this finds running
        await this._adsRepository.markStopped(orgId, account.id);
        // what was approved to add spend would turn things on again after
        // the pause: it is stopped first
        const { rejected, applying } =
          await this._adsRepository.rejectPendingSpend(
            orgId,
            account.id,
            author.userId,
            AdsService.stoppedNote
          );
        stopped += rejected.length + applying;
        for (const id of rejected) {
          await this.wake(orgId, id).catch(() => undefined);
        }

        // read fresh: what runs now, not 15 minutes ago
        await this.bumpVersion(account.id);
        const campaigns = await this.campaigns(orgId, account.id, {
          from: today,
          to: today,
        });
        const launched =
          body.scope === 'postiz'
            ? await this.launchedBy(orgId, account.id)
            : undefined;
        const running = campaigns.filter(
          (campaign) =>
            (campaign.delivery?.switch ??
              (campaign.status === 'ACTIVE' ? 'ON' : 'OFF')) === 'ON' &&
            (!launched || launched.has(campaign.id))
        );
        for (const campaign of running) {
          try {
            const change = await this.proposeStatus(
              orgId,
              account.id,
              author,
              {
                level: 'CAMPAIGN',
                entityId: campaign.id,
                status: 'PAUSED',
                reason: AdsService.stoppedReason,
              },
              groupId
            );
            paused.push({ adAccountId: account.id, changeId: change.id });
          } catch (err) {
            errors.push({
              adAccountId: account.id,
              entityId: campaign.id,
              entityName: campaign.name,
              message: AdsService.errorOf(err).message,
            });
          }
        }
      } catch (err) {
        errors.push({
          adAccountId: account.id,
          message: AdsService.errorOf(err).message,
        });
      }
    }

    return { groupId, paused, stopped, errors };
  }

  // the campaigns Postiz created on the ad account (boosts, new campaigns,
  // copies)
  private async launchedBy(orgId: string, adAccountId: string) {
    const actions: AdChangeAction[] = [
      'BOOST_POST',
      'CREATE_CAMPAIGN',
      'DUPLICATE',
    ];
    const applied: Array<{ result: string | null }> = [];
    let before: Date | undefined;
    while (true) {
      const page = await this._adsRepository.getAppliedChanges(
        orgId,
        adAccountId,
        { actions, before }
      );
      applied.push(...page);
      before = page[page.length - 1]?.appliedAt || undefined;
      if (page.length < AdsRepository.appliedPage || !before) {
        break;
      }
    }
    // and the ones being turned on right now (finishCreate writes what it
    // made before it turns anything on)
    applied.push(
      ...(await this._adsRepository.getMadeWhileApplying(
        orgId,
        adAccountId,
        actions
      ))
    );
    const ids = new Set<string>();
    for (const change of applied) {
      try {
        const created: AdsCreated = JSON.parse(change.result || '{}');
        for (const entity of created.entities || []) {
          if (entity.level === 'CAMPAIGN') {
            ids.add(entity.id);
          }
        }
      } catch (err) {}
    }
    return ids;
  }

  // promote a Postiz post, published already or once it is
  async proposeBoost(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsBoostDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'BOOST', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    AdsService.checkGoal(capabilities.boost.goals, body.goal, 'a boost');
    if (!capabilities.boost.link && (body.link || body.callToAction)) {
      throw AdsService.error(
        400,
        'INVALID',
        'A promoted post on this ad network keeps its own link and button, leave link and callToAction out'
      );
    }
    AdsService.checkLink(body.link);
    this.checkLaunch(body, capabilities, account.currency);
    AdsService.checkConversion(capabilities, body.goal, body.conversion);

    const post = await this._adsRepository.getPost(orgId, body.postId);
    if (
      !post ||
      !this.channelsOf(account.provider).includes(
        post.integration.providerIdentifier
      )
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        'This post can not be promoted with this ad account'
      );
    }

    // published: the network's post is known now; scheduled: once published
    let source: AdsPostSource | undefined;
    if (post.state === 'PUBLISHED') {
      source = this.sourceOf(post);
      if (!source) {
        throw AdsService.error(400, 'INVALID', 'This post can not be promoted');
      }
    } else if (
      post.state !== 'QUEUE' ||
      dayjs(post.publishDate).isAfter(
        dayjs().add(AdsService.scheduledPostDays, 'day')
      )
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        'Only a published post or one scheduled in the next 90 days can be promoted'
      );
    }

    const preview = post.content
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);

    return this.propose(orgId, account, author, {
      action: 'BOOST_POST',
      riskClass: body.activate ? 'ADDS_SPEND' : 'NO_SPEND',
      summary: `Promote the ${
        post.integration.name
      } post "${preview}" with ${AdsService.money(
        body.budget.amount,
        account.currency
      )} ${body.budget.type === 'DAILY' ? 'a day' : 'in total'}${
        body.activate ? '' : ', created paused'
      }${source ? '' : ', once the post is published'}`,
      spend: AdsService.launchSpend(body, provider, account.currency),
      postId: post.id,
      waitForPost: !source,
      request: { ...body, checksum: repeat.checksum },
      payload: {
        boost: {
          name: body.name,
          goal: body.goal as AdsGoal,
          budget: body.budget,
          schedule: body.schedule,
          targeting: body.targeting,
          ...(body.link ? { link: body.link } : {}),
          ...(body.callToAction ? { callToAction: body.callToAction } : {}),
          declarations: body.declarations,
          ...(body.conversion ? { conversion: body.conversion } : {}),
          postId: post.id,
        },
        activate: body.activate,
        ...(source ? { source } : {}),
      },
    });
  }

  async proposeCampaign(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsCampaignDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'CAMPAIGN', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    if (!capabilities.createCampaign) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'New campaigns can not be created on this ad network yet'
      );
    }
    AdsService.checkGoal(capabilities.goals, body.goal, 'a new campaign');
    this.checkLaunch(body, capabilities, account.currency);
    AdsService.checkConversion(capabilities, body.goal, body.conversion);
    const creative = await this.creative(orgId, capabilities, body.creative);

    return this.propose(orgId, account, author, {
      action: 'CREATE_CAMPAIGN',
      riskClass: body.activate ? 'ADDS_SPEND' : 'NO_SPEND',
      summary: `Create the campaign "${body.name}" with ${AdsService.money(
        body.budget.amount,
        account.currency
      )} ${body.budget.type === 'DAILY' ? 'a day' : 'in total'}${
        body.activate ? '' : ', created paused'
      }`,
      spend: AdsService.launchSpend(body, provider, account.currency),
      request: { ...body, checksum: repeat.checksum },
      payload: {
        campaign: {
          name: body.name,
          goal: body.goal as AdsGoal,
          budget: body.budget,
          schedule: body.schedule,
          targeting: body.targeting,
          declarations: body.declarations,
          ...(body.conversion ? { conversion: body.conversion } : {}),
          creative,
        },
        activate: body.activate,
      },
    });
  }

  // the creative of a new ad, with its media from the library in the order
  // asked, checked against what the network takes before anyone approves it
  private async creative(
    orgId: string,
    capabilities: AdsCapabilities,
    body: AdsCreativeDto
  ): Promise<AdsCreativeSpec> {
    for (const link of [body.link, ...(body.cards || []).map((c) => c.link)]) {
      AdsService.checkLink(link);
    }
    const found = body.media.length
      ? await this._adsRepository.getMedia(orgId, [...new Set(body.media)])
      : [];
    const byId = new Map(found.map((m) => [m.id, m]));
    if (body.media.some((id) => !byId.has(id))) {
      throw AdsService.error(400, 'INVALID', 'The media was not found');
    }
    const media = body.media.map((id, index) => {
      const m = byId.get(id)!;
      const card = body.cards?.[index];
      return {
        type: m.type === 'video' ? ('video' as const) : ('image' as const),
        url: m.path,
        ...(m.thumbnail ? { thumbnail: m.thumbnail } : {}),
        ...(card?.headline ? { headline: card.headline } : {}),
        ...(card?.link ? { link: card.link } : {}),
      };
    });

    const { required, types, max } = capabilities.media;
    if (required && !media.length) {
      throw AdsService.error(
        400,
        'INVALID',
        types.includes('video')
          ? 'Add an image or a video to the ad'
          : 'Add an image to the ad'
      );
    }
    if (media.length > Math.max(max, 1)) {
      throw AdsService.error(
        400,
        'INVALID',
        max > 1
          ? `An ad on this ad network takes up to ${max} pictures`
          : 'An ad on this ad network takes one picture or video'
      );
    }
    if (media.some((m) => !types.includes(m.type))) {
      throw AdsService.error(
        400,
        'INVALID',
        'A new ad on this ad network takes an image, not a video'
      );
    }
    if (media.length > 1 && media.some((m) => m.type === 'video')) {
      throw AdsService.error(
        400,
        'INVALID',
        'A carousel is made of pictures: a video is one ad on its own'
      );
    }
    if (body.cards?.length && body.cards.length !== media.length) {
      throw AdsService.error(
        400,
        'INVALID',
        'Give one card for each picture, in the same order'
      );
    }
    const fields = capabilities.creativeFields;
    if (fields && !fields.headline && body.headline) {
      throw AdsService.error(
        400,
        'INVALID',
        'An ad on this ad network has no headline, leave it out'
      );
    }
    if (fields && !fields.description && body.description) {
      throw AdsService.error(
        400,
        'INVALID',
        'An ad on this ad network has no description, leave it out'
      );
    }
    // checked here too, so an agent's ad is refused before it is applied
    const { text, headline } = capabilities.textLimits;
    if (text && (body.text || '').length > text) {
      throw AdsService.error(
        400,
        'INVALID',
        `The text of an ad on this ad network is up to ${text} characters`
      );
    }
    if (
      headline &&
      [body.headline, ...(body.cards || []).map((card) => card.headline)].some(
        (value) => (value || '').length > headline
      )
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        `The headline of an ad on this ad network is up to ${headline} characters`
      );
    }
    if (
      body.callToAction &&
      !capabilities.callToActions.includes(body.callToAction)
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        capabilities.callToActions.length
          ? 'This button is not available on this ad network'
          : 'This ad network has no button to choose',
        { validValues: capabilities.callToActions }
      );
    }

    return {
      identityId: body.identityId,
      text: body.text,
      headline: body.headline,
      description: body.description,
      link: body.link,
      callToAction: body.callToAction,
      media,
    };
  }

  // a new ad in an ad set that already exists: the ad set keeps its budget,
  // schedule and audience, only the ad is new
  async proposeAd(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsAdDto
  ) {
    this.checkEnabled(orgId);
    const repeat = await this.repeatOf(orgId, 'AD', adAccountId, body);
    if (repeat.change) {
      return repeat.change;
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    if (!capabilities.createAd) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'Ads can not be added to an existing ad set on this ad network yet'
      );
    }

    const adSet = await this.call(
      () => provider.entity(connection.token, account, 'ADSET', body.adSetId),
      connection.id
    );
    if (adSet.status === 'ARCHIVED') {
      throw AdsService.error(400, 'INVALID', 'This ad set is archived');
    }

    const creative = await this.creative(orgId, capabilities, body.creative);

    // without a status of its own, an ad added to a running ad set runs at
    // once: that spends like turning it on
    const runsAtOnce = !capabilities.adStatus && adSet.status !== 'PAUSED';
    const activate = capabilities.adStatus && body.activate;
    const label = capabilities.levels.ADSET.toLowerCase();

    return this.propose(orgId, account, author, {
      action: 'CREATE_AD',
      riskClass: activate || runsAtOnce ? 'ADDS_SPEND' : 'NO_SPEND',
      summary: `Add the ad "${body.name}" to the ${label} "${adSet.name}"${
        activate
          ? ''
          : runsAtOnce
          ? ', it runs as soon as it is added'
          : capabilities.adStatus
          ? ', created paused'
          : ''
      }`,
      spend: await this.adSetSpend(connection, account, provider, adSet),
      request: { ...body, checksum: repeat.checksum },
      payload: {
        entityName: adSet.name,
        ...(adSet.parentId ? { parentId: adSet.parentId } : {}),
        ad: {
          name: body.name,
          adSetId: adSet.id,
          creative,
        },
        activate,
        // the ad set when it was proposed, it must still look like that
        before: AdsService.snapshot(adSet),
      },
    });
  }

  async approveChange(orgId: string, id: string, author: AdsAuthor) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin || !author.userId) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can approve changes'
      );
    }
    const change = await this._adsRepository.getChange(orgId, id);
    if (!change) {
      throw AdsService.error(404, 'NOT_FOUND', 'Change not found');
    }

    // a boost waiting for its post is approved now, applied once published
    const from =
      change.status === 'WAITING_FOR_POST' ? change.status : 'PROPOSED';
    const to = from === 'WAITING_FOR_POST' ? from : 'APPROVED';
    const moved =
      (from !== 'WAITING_FOR_POST' || !change.approvedAt) &&
      (await this._adsRepository.moveChange(id, [from], {
        status: to,
        approvedById: author.userId,
        approvedAt: new Date(),
      }));

    if (!moved) {
      throw AdsService.error(
        409,
        'NOT_WAITING',
        'This change is not waiting for approval anymore'
      );
    }

    // pause everything was used while it was being approved: the approval
    // is taken back (read once it is written, as in propose)
    if (
      change.riskClass === 'ADDS_SPEND' &&
      (await this.stoppedSince(orgId, change.adAccountId, author.at))
    ) {
      await this._adsRepository.moveChange(id, [to], {
        status: from,
        approvedById: null,
        approvedAt: null,
      });
      throw AdsService.error(
        409,
        'STOPPED',
        'Pause everything was used while this was being approved: approve it again if it should still run'
      );
    }

    // the workflow waits for the signal: without it the approval would only
    // be seen when the wait runs out, so it is taken back
    try {
      await this.wake(orgId, id);
    } catch (err) {
      await this._adsRepository.moveChange(id, [to], {
        status: from,
        approvedById: null,
        approvedAt: null,
      });
      throw AdsService.error(
        503,
        'UNAVAILABLE',
        'The approval could not be sent, please try again',
        { retryable: true }
      );
    }
    return this.getChange(orgId, id);
  }

  // Approves several at once (a batch, or everything waiting): each one is
  // approved on its own, one that can't be says why
  async approveMany(orgId: string, ids: string[], author: AdsAuthor) {
    const approved: Awaited<ReturnType<AdsService['approveChange']>>[] = [];
    const errors: Array<{ id: string; code: string; message: string }> = [];
    for (const id of [...new Set(ids)]) {
      try {
        approved.push(await this.approveChange(orgId, id, author));
      } catch (err) {
        errors.push({ id, ...AdsService.errorOf(err) });
      }
    }
    return { approved, errors };
  }

  // an admin declines it (with a note for whoever asked), or whoever asked
  // takes it back. An admin declining their own agent's change decides it.
  async rejectChange(
    orgId: string,
    id: string,
    author: AdsAuthor,
    note?: string
  ) {
    this.checkEnabled(orgId);
    const change = await this._adsRepository.getChange(orgId, id);
    if (!change) {
      throw AdsService.error(404, 'NOT_FOUND', 'Change not found');
    }
    const ownChange = !!author.userId && change.createdById === author.userId;
    if (author.agent || (!author.admin && !ownChange) || !author.userId) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can reject changes'
      );
    }
    const withdrawn = ownChange && !(author.admin && change.createdByAgent);

    const moved = await this._adsRepository.moveChange(
      id,
      ['PROPOSED', 'WAITING_FOR_POST'],
      withdrawn
        ? {
            status: 'WITHDRAWN',
            error: 'Withdrawn',
            rejectedById: author.userId,
          }
        : {
            status: 'REJECTED',
            error: 'Rejected',
            rejectedById: author.userId,
            note: note?.trim().slice(0, 500) || null,
          }
    );
    if (!moved) {
      throw AdsService.error(
        409,
        'NOT_WAITING',
        'This change is not waiting for approval anymore'
      );
    }

    await this.wake(orgId, id).catch(() => undefined);
    return this.getChange(orgId, id);
  }

  // The workflow of a change asks what to do next. Only ids go through the
  // workflow: the change itself stays in the database.
  async nextStep(changeId: string): Promise<{
    step: 'WAIT' | 'APPLY' | 'IMPACT' | 'DONE';
    waitMs?: number;
    // the queue of the ad network, for the steps that call it
    taskQueue?: string;
  }> {
    const change = await this._adsRepository.getChangeById(changeId);
    if (!change) {
      return { step: 'DONE' };
    }
    const taskQueue = adsTaskQueue(change.provider);

    if (change.status === 'WAITING_FOR_POST') {
      return this.checkPost(change);
    }

    if (change.status === 'PROPOSED') {
      // from when it started waiting (a boost waits for its post first)
      const expires = dayjs(change.updatedAt).add(
        AdsService.approvalDays,
        'day'
      );
      if (dayjs().isAfter(expires)) {
        // approved at this very moment: read again
        const expired = await this._adsRepository.moveChange(
          changeId,
          ['PROPOSED'],
          {
            status: 'EXPIRED',
            error: `Not approved within ${AdsService.approvalDays} days`,
          }
        );
        return expired ? { step: 'DONE' } : { step: 'WAIT', waitMs: 1000 };
      }

      // the admins are reminded once, a little before it expires
      const remind = expires.subtract(AdsService.reminderDays, 'day');
      if (!change.remindedAt) {
        if (!dayjs().isBefore(remind)) {
          await this._adsRepository.updateChangeFollowUp(
            changeId,
            { remindedAt: new Date() },
            change.updatedAt
          );
          await this._notificationService
            .inAppNotification(
              change.organizationId,
              'An ad change expires soon',
              `"${change.summary}" expires in ${AdsService.reminderDays} days if no one approves it. Approve or reject it in Ads.`,
              true,
              true,
              'info'
            )
            .catch(() => undefined);
        } else {
          return { step: 'WAIT', waitMs: remind.diff(dayjs()) + 1000 };
        }
      }
      return { step: 'WAIT', waitMs: expires.diff(dayjs()) + 1000 };
    }

    // approved, or an update waiting to be sent again (refused for a
    // moment): it stays applying meanwhile, as what it sent may be made
    if (
      change.status === 'APPROVED' ||
      (change.status === 'APPLYING' &&
        AdsService.retryOf(change.result).waiting)
    ) {
      return { step: 'APPLY', taskQueue };
    }

    // a week after it was applied, its numbers are read again to show what
    // it did
    if (change.status === 'APPLIED' && !change.impact && change.appliedAt) {
      const readAt = dayjs(change.appliedAt).add(AdsService.impactDays, 'day');
      if (!AdsService.measurable(change.action)) {
        return { step: 'DONE' };
      }
      if (dayjs().isBefore(readAt)) {
        return { step: 'WAIT', waitMs: readAt.diff(dayjs()) + 60_000 };
      }
      return { step: 'IMPACT', taskQueue };
    }

    return { step: 'DONE' };
  }

  // what a change's numbers a week later say something about
  static measurable(action: AdChangeAction) {
    return [
      'PAUSE',
      'ACTIVATE',
      'SET_BUDGET',
      'UPDATE',
      'BOOST_POST',
      'CREATE_CAMPAIGN',
    ].includes(action);
  }

  // The numbers of what a change touched, the week before and the week
  // after it was applied (what it created: its first week), in the ad
  // account's days, from the day after it: the day it was applied is half
  // of each. A network that can't read one thing alone, or a refusal, leaves
  // it empty; a rate limit or an outage is thrown, so it is tried again
  // (closeChange leaves it empty once the tries ran out).
  async readImpact(changeId: string) {
    const change = await this._adsRepository.getChangeById(changeId);
    if (!change || change.status !== 'APPLIED' || !change.appliedAt) {
      return;
    }
    const empty = () =>
      this._adsRepository.updateChangeFollowUp(
        changeId,
        { impact: JSON.stringify({ unavailable: true }) },
        change.updatedAt
      );
    try {
      const { account, connection, provider } = await this.adAccount(
        change.organizationId,
        change.adAccountId
      );
      if (!provider.capabilities().metrics.entityResults) {
        await empty();
        return;
      }
      const payload: AdsChangePayload = JSON.parse(change.payload);
      let created: AdsCreated = { entities: [] };
      try {
        created = JSON.parse(change.result || '{}');
      } catch (err) {}
      const target =
        payload.entityId && payload.level
          ? { level: payload.level, entityId: payload.entityId }
          : created.entities?.find((entity) => entity.level === 'CAMPAIGN')
          ? {
              level: 'CAMPAIGN' as AdsLevel,
              entityId: created.entities.find(
                (entity) => entity.level === 'CAMPAIGN'
              )!.id,
            }
          : null;
      if (!target) {
        await empty();
        return;
      }

      const applied = account.timezoneName
        ? dayjs(change.appliedAt).tz(account.timezoneName)
        : dayjs.utc(change.appliedAt);
      const days = AdsService.impactDays;
      const range = (from: dayjs.Dayjs, to: dayjs.Dayjs) => ({
        from: from.format('YYYY-MM-DD'),
        to: to.format('YYYY-MM-DD'),
      });
      const isNew = !payload.entityId;
      const [before, after] = await Promise.all([
        isNew
          ? Promise.resolve(null)
          : provider.results(
              connection.token,
              account,
              range(applied.subtract(days, 'day'), applied.subtract(1, 'day')),
              target
            ),
        provider.results(
          connection.token,
          account,
          range(applied.add(1, 'day'), applied.add(days, 'day')),
          target
        ),
      ]);
      await this._adsRepository.updateChangeFollowUp(
        changeId,
        {
          impact: JSON.stringify({
            ...(before
              ? { before: { ...before.totals, currency: account.currency } }
              : {}),
            after: { ...after.totals, currency: account.currency },
            days,
            readAt: new Date().toISOString(),
          }),
        },
        change.updatedAt
      );
    } catch (err) {
      if (err instanceof AdsTokenError) {
        const account = await this._adsRepository.getAdAccount(
          change.organizationId,
          change.adAccountId
        );
        if (account) {
          await this._adsRepository.markRefreshNeeded(account.connectionId);
        }
      } else if (
        !(err instanceof AdsProviderError) ||
        err.retryable ||
        err.code === 'OTHER'
      ) {
        throw err;
      }
      await empty();
    }
  }

  // Applies an approved change on the network, then reads back what the
  // network now has. Runs once: a create is never sent twice. A create whose
  // answer was lost is looked for on the network before it is called failed.
  async applyChange(changeId: string) {
    const change = await this._adsRepository.getChangeById(changeId);
    // an update an earlier attempt left to be sent again: it stayed
    // applying (pause everything marks it, it is never called rejected or
    // not followed while what it sent may be made)
    const earlier = AdsService.retryOf(change?.result ?? null);
    const waiting = change?.status === 'APPLYING' && earlier.waiting;
    // approved by the spend limit's rule for agents, not by a person: an
    // admin may have turned the rule or the agent's access off since (a
    // boost waits up to 90 days for its post), it then waits for a person
    // (a waiting update too, while nothing it sent can have been made).
    // Read before the claim: a failure here is tried again, nothing claimed
    if (
      (change?.status === 'APPROVED' || (waiting && !earlier.made)) &&
      AdsService.byAgentRule(change) &&
      !(await this.agentStillApplies(change))
    ) {
      if (
        await this._adsRepository.moveChange(
          changeId,
          [change.status],
          {
            status: 'PROPOSED',
            approvedAt: null,
            ...(waiting ? { result: null } : {}),
          },
          waiting ? { result: change.result } : {}
        )
      ) {
        await this.notifyWaiting(change);
      }
      return;
    }
    // one change to an entity at a time: another one being applied (maybe
    // waiting to be sent again) goes first, so neither undoes the other. A
    // pause never waits
    if (change?.status === 'APPROVED' && (await this.heldBehind(change))) {
      return { retryInSeconds: AdsService.heldSeconds };
    }
    if (
      !change ||
      !(await (waiting
        ? this._adsRepository.moveChange(
            changeId,
            ['APPLYING'],
            {
              status: 'APPLYING',
              result: JSON.stringify({ ...earlier, waiting: false }),
            },
            { result: change.result }
          )
        : this._adsRepository.moveChange(changeId, ['APPROVED'], {
            status: 'APPLYING',
          })))
    ) {
      // an attempt before this one claimed it and never finished (its
      // worker stopped, or it failed after the claim): nothing is sent
      // again, the workflow closes it (closeChange looks for what was made
      // and tells the admins)
      if (change?.status === 'APPLYING') {
        throw ApplicationFailure.nonRetryable(
          'An earlier attempt did not finish applying this change'
        );
      }
      return;
    }
    const startedAt = new Date();

    const fail = async (status: 'FAILED' | 'DRIFTED', error: string) => {
      await this._adsRepository.moveChange(changeId, ['APPLYING'], {
        status,
        error,
      });
      await this.notifyFailure(change, error);
    };

    if (!adsEnabledForOrganization(change.organizationId)) {
      await fail('FAILED', 'Ads are not enabled');
      return;
    }

    const payload: AdsChangePayload = JSON.parse(change.payload);

    // what was approved is exactly what is applied
    if (
      AdsService.checksum(change.action, change.adAccountId, payload) !==
      change.checksum
    ) {
      await fail('FAILED', 'The change was modified after it was proposed');
      return;
    }

    let context: Awaited<ReturnType<AdsService['adAccount']>> | undefined;
    // a create sent to the network may have been made although its answer
    // was lost; one that never left (a check refused it) was not
    let sent = false;
    // what the network answered it made: an error after it (turning it on,
    // or the database) is not a lost answer
    let created: AdsCreated | undefined;
    // an update: once its own handling starts, it answers for every error
    const update = !!(payload.entityId && payload.level && payload.change);
    let updating = false;
    try {
      context = await this.adAccount(change.organizationId, change.adAccountId);
      const { account, connection, provider } = context;

      if (payload.entityId && payload.level && payload.change) {
        const { level, entityId } = payload;
        const wanted = payload.change;
        const turnsOn =
          change.riskClass === 'ADDS_SPEND' && wanted.status === 'ACTIVE';
        // A pause is wanted whatever changed meanwhile (a status the network
        // moves on its own, a raise applied first): it only stops spend
        const pauseOnly = AdsService.pauseOnly(wanted);
        // applied on the network: what it has now is kept (a read back that
        // fails, too many requests, never calls it failed)
        const applied = async (after?: AdsEntity, last = false) => {
          const read =
            after ||
            (await provider
              .entity(connection.token, account, level, entityId)
              .catch((): undefined => undefined));
          // pause everything was used while it was being applied: what it
          // turned on or brought back is paused (stopPauses)
          if (
            change.riskClass === 'ADDS_SPEND' &&
            AdsService.stopPauses(turnsOn, payload.before, read)
          ) {
            const stopped = await this.pauseIfStopped(
              changeId,
              context!,
              [{ level, id: entityId }],
              { retry: !last, onlyStopped: !turnsOn }
            );
            if (stopped) {
              await this.bumpVersion(account.id);
              await fail('FAILED', stopped);
              return;
            }
          }
          await this.bumpVersion(account.id);
          await this._adsRepository.moveChange(changeId, ['APPLYING'], {
            status: 'APPLIED',
            appliedAt: new Date(),
            error: null,
            result: JSON.stringify(
              read ? { after: AdsService.snapshot(read) } : {}
            ),
          });
        };

        // An update sets the same values however often it is sent: one the
        // network refused for a moment (too many requests, as when pause
        // everything sends many at once) or whose answer was lost is sent
        // again later, once a read shows the last one wasn't made. The
        // earlier attempts are kept on the change (earlier).
        let made = earlier.made;
        // when the first send that may have been made left
        let madeAt = earlier.madeAt;
        let sending = false;
        let sentAt = '';
        // The last send may have been made, and it was paused since (a
        // pause never waits for another change): sent again, it would undo
        // the pause. Nothing is sent, the admins check it. Another change
        // waits for this one (heldBehind).
        const overtaken = async (live?: AdsEntity) => {
          if (
            pauseOnly ||
            !made ||
            !(await this._adsRepository.getPauseOnSince(
              change.organizationId,
              change.adAccountId,
              entityId,
              new Date(
                new Date(madeAt || 0).getTime() -
                  AdsService.pauseMarginSeconds * 1000
              ),
              changeId
            ))
          ) {
            return false;
          }
          const stopped = turnsOn
            ? await this.pauseIfStopped(changeId, context!, [
                { level, id: entityId },
              ])
            : null;
          const error =
            stopped ||
            'It was paused by another change while this one was being applied: check it on the ad account, and propose it again if it is still needed';
          await this.bumpVersion(account.id);
          await this._adsRepository.moveChange(changeId, ['APPLYING'], {
            status: 'DRIFTED',
            error,
            result: JSON.stringify(
              live ? { now: AdsService.snapshot(live) } : {}
            ),
          });
          await this.notifyFailure(change, error);
          return true;
        };
        updating = true;
        try {
          const live = await provider.entity(
            connection.token,
            account,
            level,
            entityId
          );
          const reached = made
            ? AdsService.reached(live, wanted, payload.before)
            : false;
          if (reached) {
            await applied(live);
            return;
          }
          if (await overtaken(live)) {
            return;
          }
          // the last send wasn't made after all: sent again only while the
          // agents' rule that approved it still does (an admin may have
          // turned it off while it waited)
          if (
            made &&
            reached === false &&
            AdsService.byAgentRule(change) &&
            !(await this.agentStillApplies(change))
          ) {
            if (
              await this._adsRepository.moveChange(changeId, ['APPLYING'], {
                status: 'PROPOSED',
                approvedAt: null,
                result: null,
              })
            ) {
              await this.notifyWaiting(change);
            }
            return;
          }
          // changed on the network since it was proposed: it was approved
          // for something that isn't there anymore (a pause is sent
          // whatever). After a send that may have been made, only what it
          // doesn't set tells.
          if (
            !pauseOnly &&
            AdsService.drifted(live, payload.before, made ? wanted : undefined)
          ) {
            await this._adsRepository.moveChange(changeId, ['APPLYING'], {
              status: 'DRIFTED',
              error:
                'It was changed on the ad network after this was proposed, propose it again',
              result: JSON.stringify({ now: AdsService.snapshot(live) }),
            });
            await this.notifyFailure(
              change,
              'It was changed on the ad network after it was proposed'
            );
            return;
          }

          // an earlier end proposed while what holds its lifetime budget
          // was off (so it took nothing away) spends that budget sooner once
          // it runs: approved days later, it is checked as it is now
          if (
            change.riskClass !== 'ADDS_SPEND' &&
            wanted.endTime &&
            (!live.stopTime ||
              dayjs(wanted.endTime).isBefore(dayjs(live.stopTime)))
          ) {
            const sooner = await this.shortenSpend(
              change.organizationId,
              connection,
              account,
              provider,
              live,
              wanted.endTime
            );
            if (sooner) {
              await this.checkLimit(change.organizationId, account, sooner, {
                changeId,
              });
            }
          }

          if (change.riskClass === 'ADDS_SPEND') {
            await this.checkLimit(
              change.organizationId,
              account,
              wanted.dailyBudget !== undefined ||
                wanted.lifetimeBudget !== undefined
                ? {
                    daily: wanted.dailyBudget,
                    lifetime: wanted.lifetimeBudget,
                    increasePercent: AdsService.increase(live, wanted),
                    // the caps count the most it may spend a day
                    ...(wanted.dailyBudget !== undefined && live.dailyBudget
                      ? {
                          addedDaily: Math.max(
                            0,
                            wanted.dailyBudget - live.dailyBudget.amount
                          ),
                        }
                      : {}),
                    ...(wanted.lifetimeBudget !== undefined &&
                    live.lifetimeBudget
                      ? {
                          addedLifetime:
                            wanted.lifetimeBudget - live.lifetimeBudget.amount,
                        }
                      : {}),
                  }
                : wanted.status === 'ACTIVE'
                ? await this.activationSpend(
                    connection,
                    account,
                    provider,
                    live
                  )
                : wanted.endTime !== undefined
                ? await this.endSpend(
                    change.organizationId,
                    connection,
                    account,
                    provider,
                    live,
                    wanted.endTime
                  )
                : await this.entitySpend(connection, account, provider, live),
              { changeId }
            );
          }

          // pause everything was used since it was claimed, or the change
          // was closed meanwhile (this attempt outlived its time)
          const reason =
            change.riskClass === 'ADDS_SPEND'
              ? await this.stopReason(changeId)
              : null;
          if (reason === 'closed') {
            return;
          }
          if (reason === 'stopped') {
            await fail('FAILED', AdsService.stoppedNote);
            return;
          }
          sentAt = new Date().toISOString();
          // one adding spend is written maybe made before it leaves: an
          // attempt that dies after the send is paused by closeChange when
          // pause everything was used. Closed meanwhile, nothing is sent
          if (
            change.riskClass === 'ADDS_SPEND' &&
            !(await this._adsRepository.moveChange(changeId, ['APPLYING'], {
              status: 'APPLYING',
              result: JSON.stringify({
                retry: earlier.retry,
                made: true,
                madeAt: madeAt || sentAt,
                waiting: false,
              }),
            }))
          ) {
            return;
          }
          sending = true;
          await provider.updateEntity(
            connection.token,
            account,
            level,
            entityId,
            wanted
          );
          sending = false;
          made = true;
          madeAt = madeAt || sentAt;
          await applied();
          return;
        } catch (err) {
          if (!made && sending && AdsService.answerLost(err)) {
            made = true;
            madeAt = sentAt;
          }
          // tried again later by the workflow: the network's queue, shared
          // by every organization, isn't held while it waits. It stays
          // applying, marked waiting (nextStep applies it again)
          if (
            AdsService.transient(err) &&
            earlier.retry < AdsService.updateRetrySeconds.length
          ) {
            const released = await this._adsRepository.moveChange(
              changeId,
              ['APPLYING'],
              {
                status: 'APPLYING',
                result: JSON.stringify({
                  retry: earlier.retry + 1,
                  made,
                  madeAt,
                  waiting: true,
                }),
              }
            );
            return released
              ? {
                  retryInSeconds: AdsService.updateRetrySeconds[earlier.retry],
                }
              : undefined;
          }
          // maybe made: what the network has decides
          if (made) {
            const after = await provider
              .entity(connection.token, account, level, entityId)
              .catch((): undefined => undefined);
            const reached = after
              ? AdsService.reached(after, wanted, payload.before)
              : undefined;
            if (reached) {
              await applied(after, true);
              return;
            }
            if (await overtaken(after)) {
              return;
            }
            if (reached === undefined) {
              // maybe on (or brought back): pause everything used meanwhile
              // pauses it
              const stopped =
                change.riskClass === 'ADDS_SPEND' &&
                AdsService.stopPauses(turnsOn, payload.before, after)
                  ? await this.pauseIfStopped(
                      changeId,
                      context!,
                      [{ level, id: entityId }],
                      { onlyStopped: !turnsOn }
                    )
                  : null;
              await this.bumpVersion(account.id);
              await fail('FAILED', stopped || AdsService.unconfirmed);
              return;
            }
          }
          throw err;
        }
      }

      // a copy, created paused
      if (payload.duplicate && payload.entityId && payload.level) {
        if (!provider.duplicate) {
          await fail('FAILED', 'This ad network has no copy');
          return;
        }
        sent = true;
        const created = await provider.duplicate(
          connection.token,
          account,
          payload.level,
          payload.entityId,
          payload.duplicate
        );
        await this.bumpVersion(account.id);
        await this._adsRepository.moveChange(changeId, ['APPLYING'], {
          status: 'APPLIED',
          appliedAt: new Date(),
          error: null,
          result: JSON.stringify(created),
        });
        return;
      }

      // a lookalike audience
      if (payload.lookalike) {
        if (!provider.createLookalike) {
          await fail('FAILED', 'This ad network has no lookalike audiences');
          return;
        }
        const audience = await provider.createLookalike(
          connection.token,
          account,
          payload.lookalike
        );
        await this._adsRepository.moveChange(changeId, ['APPLYING'], {
          status: 'APPLIED',
          appliedAt: new Date(),
          error: null,
          result: JSON.stringify({ entities: [], audience }),
        });
        return;
      }

      if (payload.ad) {
        // the ad set changed since it was proposed: it was approved for an
        // ad set that isn't there anymore
        const adSet = await provider.entity(
          connection.token,
          account,
          'ADSET',
          payload.ad.adSetId
        );
        if (AdsService.drifted(adSet, payload.before)) {
          await this._adsRepository.moveChange(changeId, ['APPLYING'], {
            status: 'DRIFTED',
            error:
              'The ad set was changed on the ad network after this was proposed, propose it again',
            result: JSON.stringify({ now: AdsService.snapshot(adSet) }),
          });
          await this.notifyFailure(
            change,
            'The ad set was changed on the ad network after it was proposed'
          );
          return;
        }
        if (change.riskClass === 'ADDS_SPEND') {
          await this.checkLimit(
            change.organizationId,
            account,
            await this.adSetSpend(connection, account, provider, adSet),
            { changeId }
          );
          // one that runs as soon as it is added (no switch of its own):
          // pause everything used since it was claimed sends nothing
          const reason = await this.stopReason(changeId);
          if (reason === 'closed') {
            return;
          }
          if (reason === 'stopped') {
            await fail('FAILED', AdsService.stoppedNote);
            return;
          }
        }
        sent = true;
        created = await provider.createAd(
          connection.token,
          account,
          payload.ad
        );
      } else if (payload.boost) {
        if (payload.activate) {
          await this.checkLimit(
            change.organizationId,
            account,
            AdsService.launchSpend(payload.boost, provider, account.currency),
            { changeId }
          );
        }
        if (!payload.source) {
          await fail('FAILED', 'The post is not published');
          return;
        }
        const { postId, ...boost } = payload.boost;
        sent = true;
        created = await provider.boost(connection.token, account, {
          ...boost,
          source: payload.source,
        });
      } else if (payload.campaign) {
        if (payload.activate) {
          await this.checkLimit(
            change.organizationId,
            account,
            AdsService.launchSpend(
              payload.campaign,
              provider,
              account.currency
            ),
            { changeId }
          );
        }
        sent = true;
        created = await provider.createCampaign(
          connection.token,
          account,
          payload.campaign
        );
      } else {
        await fail('FAILED', 'Nothing to apply');
        return;
      }

      await this.finishCreate(changeId, change, payload, created, context);
    } catch (err) {
      // made, and maybe turned on already: the next attempt finds it
      // applying and closes it (closeChange), pausing what it made
      if (created) {
        throw err;
      }
      if (err instanceof AdsTokenError) {
        const account = await this._adsRepository.getAdAccount(
          change.organizationId,
          change.adAccountId
        );
        if (account) {
          await this._adsRepository.markRefreshNeeded(account.connectionId);
        }
      }

      // an update stopped before it was read (its account, a token
      // renewed): it waits like a refused send, and one an earlier attempt
      // may have made is never called failed for the wrong reason
      if (update && !updating) {
        if (
          AdsService.retryable(err) &&
          earlier.retry < AdsService.updateRetrySeconds.length
        ) {
          const released = await this._adsRepository.moveChange(
            changeId,
            ['APPLYING'],
            {
              status: 'APPLYING',
              result: JSON.stringify({
                retry: earlier.retry + 1,
                made: earlier.made,
                madeAt: earlier.madeAt,
                waiting: true,
              }),
            }
          );
          return released
            ? { retryInSeconds: AdsService.updateRetrySeconds[earlier.retry] }
            : undefined;
        }
        if (earlier.made) {
          await fail('FAILED', AdsService.unconfirmed);
          return;
        }
      }

      // the network may have made it before the answer was lost: what it
      // made is looked for by name before the change is called failed. A
      // refusal made nothing, and a create of the same name (another change)
      // must not be taken for it
      const recovered =
        context && sent && AdsService.answerLost(err)
          ? await this.reconcile(change, payload, startedAt, context)
          : null;
      if (recovered) {
        await this.finishCreate(
          changeId,
          change,
          payload,
          recovered,
          context!,
          {
            recovered: true,
          }
        );
        return;
      }

      await fail(
        'FAILED',
        err instanceof AdsProviderError || err instanceof HttpException
          ? err.message
          : err instanceof AdsTokenError
          ? 'The connection to the ad network expired, please connect it again'
          : 'The change could not be applied'
      );
    }
  }

  // everything is created paused: turned on from the ad up, so nothing
  // runs before all of it is ready (ads only where the network switches
  // them on their own, capabilities.adStatus). What was found after a lost
  // answer stays paused: a person checks it is the one before it spends.
  private async finishCreate(
    changeId: string,
    change: { organizationId: string; summary: string },
    payload: AdsChangePayload,
    created: AdsCreated,
    {
      account,
      connection,
      provider,
    }: Awaited<ReturnType<AdsService['adAccount']>>,
    extra: { recovered?: boolean } = {}
  ) {
    // pause everything was used while it was being made, or the change was
    // closed meanwhile (this attempt outlived its time): nothing is turned on
    const reason =
      payload.activate && !extra.recovered
        ? await this.stopReason(changeId)
        : null;
    if (reason === 'closed') {
      return;
    }
    const stopped = reason === 'stopped';
    let error: string | null = !payload.activate
      ? null
      : extra.recovered
      ? AdsService.recoveredPaused
      : stopped
      ? AdsService.stoppedPaused
      : null;
    const levels: AdsLevel[] = provider.capabilities().adStatus
      ? ['AD', 'ADSET', 'CAMPAIGN']
      : ['ADSET', 'CAMPAIGN'];
    if (payload.activate && !extra.recovered && !stopped) {
      // what was made is kept before anything is turned on: pause
      // everything (only what Postiz launched) finds it from then on. Not
      // applying anymore (closed meanwhile): nothing is turned on
      if (
        !(await this._adsRepository.moveChange(changeId, ['APPLYING'], {
          status: 'APPLYING',
          result: JSON.stringify(created),
        }))
      ) {
        return;
      }
      // the top of what was made: its campaign, or what it added to one
      const top = (['CAMPAIGN', 'ADSET', 'AD'] as AdsLevel[]).find((level) =>
        created.entities.some((entity) => entity.level === level)
      );
      try {
        for (const level of levels) {
          for (const entity of created.entities.filter(
            (e) => e.level === level
          )) {
            await provider.updateEntity(
              connection.token,
              account,
              level,
              entity.id,
              { status: 'ACTIVE' }
            );
          }
        }
      } catch (err) {
        error = `Created paused, it could not be turned on: ${
          err instanceof Error ? err.message : 'unknown error'
        }`;
        // a turn on whose answer was lost may have happened: the top is
        // paused again, so it is what it is said to be
        if (top && levels.includes(top)) {
          try {
            for (const entity of created.entities.filter(
              (item) => item.level === top
            )) {
              await provider.updateEntity(
                connection.token,
                account,
                top,
                entity.id,
                { status: 'PAUSED' }
              );
            }
          } catch (pauseErr) {
            // pause everything used meanwhile: tried again (the attempt
            // fails, closeChange pauses it until it can)
            if (
              AdsService.retryable(pauseErr) &&
              (await this.stopReason(changeId)) === 'stopped'
            ) {
              throw pauseErr;
            }
            error = `It could not be turned on, and may be partly on: check it on the ad network (${
              err instanceof Error ? err.message : 'unknown error'
            })`;
          }
        }
      }
      // pause everything used while it was being turned on: the top is
      // paused again
      // (refused for now, the attempt fails and closeChange pauses it)
      if (!error && top && levels.includes(top)) {
        error = await this.pauseIfStopped(
          changeId,
          { account, connection, provider },
          created.entities.filter((entity) => entity.level === top),
          { retry: true }
        );
      }
    }

    await this.bumpVersion(account.id);
    await this._adsRepository.moveChange(changeId, ['APPLYING'], {
      status: 'APPLIED',
      appliedAt: new Date(),
      error,
      result: JSON.stringify({ ...created, ...extra }),
    });
    // made but not running: the admins hear it, the page would show it
    // applied
    if (error) {
      await this.notifyFailure(change, error);
    }
  }

  // why pause everything rejected an approved change that adds spend, or
  // failed one being applied (marked stoppedAt) before it was sent
  static readonly stoppedNote = 'Stopped by pause everything';
  static readonly stoppedPaused =
    'Pause everything was used while it was being applied: it is paused';

  // why what is being applied must not turn anything on: pause everything
  // was used (its mark), or the change is not applying anymore (an attempt
  // that outlived its time, the next one closed it)
  private async stopReason(
    changeId: string
  ): Promise<'stopped' | 'closed' | null> {
    const row = await this._adsRepository.getChangeById(changeId);
    if (!row || row.status !== 'APPLYING') {
      return 'closed';
    }
    return row.stoppedAt ? 'stopped' : null;
  }

  // What was just turned on is paused again when pause everything was used
  // meanwhile. Pause everything writes its mark before it reads what runs,
  // so either it saw this on and paused it, or this sees the mark.
  private async pauseIfStopped(
    changeId: string,
    {
      account,
      connection,
      provider,
    }: Awaited<ReturnType<AdsService['adAccount']>>,
    entities: Array<{ level: AdsLevel; id: string }>,
    // a pause refused for now (too many requests, as pause everything
    // sends many) throws, so the attempt is tried again. onlyStopped: what
    // ran before this change (a raise, a later end) isn't paused because
    // the change was closed, only for pause everything
    options: { retry?: boolean; onlyStopped?: boolean } = {}
  ): Promise<string | null> {
    const reason = await this.stopReason(changeId);
    if (!reason || (options.onlyStopped && reason !== 'stopped')) {
      return null;
    }
    const why =
      reason === 'stopped'
        ? 'Pause everything was used while it was being applied'
        : 'It was turned on after the change was closed';
    try {
      for (const entity of entities) {
        await provider.updateEntity(
          connection.token,
          account,
          entity.level,
          entity.id,
          { status: 'PAUSED' }
        );
      }
      return reason === 'stopped'
        ? AdsService.stoppedPaused
        : `${why}: it is paused`;
    } catch (err) {
      // only a change still applying gets another attempt
      if (options.retry && reason === 'stopped' && AdsService.transient(err)) {
        throw err;
      }
      return `${why}, and it could not be paused again: pause it on the ad network (${
        err instanceof Error ? err.message : 'unknown error'
      })`;
    }
  }

  static readonly recoveredPaused =
    'Found on the ad network after its answer was lost: left paused, check it and turn it on';

  // An error that says nothing of whether the network made it: no answer
  // (a timeout, a dropped connection, a reply that couldn't be read) or a
  // failure the network marks transient. A refusal (invalid, policy,
  // permission, too many requests, an expired login) or a check of ours
  // made nothing.
  static answerLost(err: unknown) {
    if (err instanceof AdsTokenError || err instanceof HttpException) {
      return false;
    }
    if (err instanceof AdsProviderError) {
      return err.code === 'OTHER' && err.retryable;
    }
    return true;
  }

  // worth sending again: no answer, or a refusal for now (too many
  // requests, the network down for a moment). Our own refusals (a spend
  // limit) and an expired login are not.
  static transient(err: unknown) {
    if (err instanceof AdsTokenError || err instanceof HttpException) {
      return false;
    }
    if (err instanceof AdsProviderError) {
      return err.retryable;
    }
    return true;
  }

  // worth trying again: transient, or one of our own refusals that says so
  // (a database or network error turned into an answer)
  static retryable(err: unknown) {
    return (
      AdsService.transient(err) ||
      (err instanceof HttpException && !!AdsService.errorBody(err).retryable)
    );
  }

  // a change that only pauses: it only stops spend
  static pauseOnly(wanted?: AdsEntityChange) {
    return (
      !!wanted && wanted.status === 'PAUSED' && Object.keys(wanted).length === 1
    );
  }

  // the waits before an update is sent again: the workflow waits, the
  // attempt itself returns
  static readonly updateRetrySeconds = [30, 120, 600, 1800];

  // a change to an entity waits while another change to it is being
  // applied (one whose workflow stopped long ago is left behind)
  static readonly heldSeconds = 60;
  static readonly heldStaleHours = 3;
  // a pause a moment before a send may have been sent after it
  static readonly pauseMarginSeconds = 60;
  private async heldBehind(change: {
    id: string;
    organizationId: string;
    adAccountId: string;
    payload: string;
  }) {
    let payload: AdsChangePayload;
    try {
      payload = JSON.parse(change.payload);
    } catch (err) {
      return false;
    }
    const wanted = payload.change;
    if (
      !payload.entityId ||
      !payload.level ||
      !wanted ||
      AdsService.pauseOnly(wanted)
    ) {
      return false;
    }
    const other = await this._adsRepository.getApplyingOn(
      change.organizationId,
      change.adAccountId,
      payload.entityId,
      change.id
    );
    return (
      !!other &&
      dayjs(other.updatedAt).isAfter(
        dayjs().subtract(AdsService.heldStaleHours, 'hour')
      )
    );
  }

  // What pause everything pauses after an update adding spend was sent:
  // what it turned on, or brought back (it wasn't running when it was
  // proposed: ended, a spent budget, so pause everything didn't see it
  // running). What ran before is pause everything's to pause or leave, as
  // its scope says. One the network shows off spends nothing
  static stopPauses(
    turnsOn: boolean,
    before: AdsChangePayload['before'],
    read?: AdsEntity
  ) {
    if (turnsOn) {
      return true;
    }
    const ran =
      before?.status === 'ACTIVE' &&
      !(before.stopTime && dayjs(before.stopTime).isBefore(dayjs()));
    return !ran && (!read || AdsService.switchedOn(read));
  }

  // an update adding spend (turning something on, a later end, a raise)
  // whose send may have been made
  static maybeAddedSpend(change: {
    riskClass: string;
    payload: string;
    result: string | null;
  }) {
    if (
      change.riskClass !== 'ADDS_SPEND' ||
      !AdsService.retryOf(change.result).made
    ) {
      return false;
    }
    try {
      const payload: AdsChangePayload = JSON.parse(change.payload);
      return !!payload.change;
    } catch (err) {
      return false;
    }
  }

  // approved by the spend limit's rule for agents, not by a person
  static byAgentRule(change: {
    createdByAgent: boolean;
    riskClass: string;
    approvedById: string | null;
  }) {
    return (
      change.createdByAgent &&
      change.riskClass === 'ADDS_SPEND' &&
      !change.approvedById
    );
  }

  // what the earlier attempts of an update left on the change: how many,
  // whether one may have been made (and when it left), and whether it
  // waits to be sent again
  static retryOf(result: string | null): {
    retry: number;
    made: boolean;
    madeAt?: string;
    waiting: boolean;
  } {
    try {
      const value = JSON.parse(result || '{}');
      return {
        retry: Number(value?.retry) || 0,
        made: !!value?.made,
        ...(typeof value?.madeAt === 'string' ? { madeAt: value.madeAt } : {}),
        waiting: value?.waiting === true,
      };
    } catch (err) {
      return { retry: 0, made: false, waiting: false };
    }
  }

  static readonly unconfirmed =
    'It could not be confirmed, check the ad account before trying again';

  // Whether the network has what an update sets (its answer was lost
  // after it was made): each value nearer to what was asked than to what
  // it was (networks round amounts and times). Undefined where what is
  // read can't tell (locations left out).
  static reached(
    entity: AdsEntity,
    change: AdsEntityChange,
    before: AdsChangePayload['before']
  ): boolean | undefined {
    if (change.excludeLocations?.length) {
      return undefined;
    }
    // with nothing before, that it is there at all
    const nearer = (now: number, wanted: number, was?: number | null) =>
      typeof was !== 'number' || Math.abs(now - wanted) < Math.abs(now - was);
    if (
      change.status !== undefined &&
      (change.status === 'ARCHIVED'
        ? entity.status !== 'ARCHIVED'
        : AdsService.switchedOn(entity) !== (change.status === 'ACTIVE'))
    ) {
      return false;
    }
    // a daily budget set to start later is what one sent becomes
    const daily = AdsService.replacedBudget(entity, true);
    if (
      change.dailyBudget !== undefined &&
      !(
        daily &&
        nearer(
          daily.amount,
          change.dailyBudget,
          before?.nextDailyBudget ?? before?.dailyBudget
        )
      )
    ) {
      return false;
    }
    if (
      change.lifetimeBudget !== undefined &&
      !(
        entity.lifetimeBudget &&
        nearer(
          entity.lifetimeBudget.amount,
          change.lifetimeBudget,
          before?.lifetimeBudget
        )
      )
    ) {
      return false;
    }
    if (change.name !== undefined && entity.name !== change.name) {
      return false;
    }
    if (change.endTime !== undefined) {
      if (change.endTime === null) {
        return !entity.stopTime;
      }
      const was = before?.stopTime ? Date.parse(before.stopTime) : null;
      if (
        !entity.stopTime ||
        !nearer(
          Date.parse(entity.stopTime),
          Date.parse(change.endTime),
          was ?? undefined
        )
      ) {
        return false;
      }
    }
    return true;
  }

  // what a create made on the network although its answer was lost (a
  // timeout, a dropped connection), found by its exact name since it started
  private async reconcile(
    change: {
      id: string;
      organizationId: string;
      adAccountId: string;
      action: AdChangeAction;
    },
    payload: AdsChangePayload,
    since: Date,
    {
      account,
      connection,
      provider,
    }: Awaited<ReturnType<AdsService['adAccount']>>
  ): Promise<AdsCreated | null> {
    if (!provider.findCreated) {
      return null;
    }
    const target =
      payload.campaign || payload.boost
        ? {
            level: 'CAMPAIGN' as const,
            name: (payload.campaign || payload.boost)!.name,
          }
        : payload.ad
        ? { level: 'AD' as const, name: payload.ad.name }
        : payload.duplicate && payload.level !== 'ADSET'
        ? {
            level: (payload.level === 'AD' ? 'AD' : 'CAMPAIGN') as
              | 'AD'
              | 'CAMPAIGN',
            name: payload.duplicate.name,
          }
        : null;
    if (!target) {
      return null;
    }
    try {
      // a little before it started: the network's clock may be behind
      const found = await provider.findCreated(
        connection.token,
        account,
        target.level,
        target.name,
        dayjs(since).subtract(2, 'minute').toISOString()
      );
      const top = found?.entities.find(
        (entity) => entity.level === target.level
      );
      // another change of the same name made it
      if (
        !found ||
        !top ||
        (await this._adsRepository.getMadeBy(
          change.organizationId,
          change.adAccountId,
          top.id,
          change.id
        ))
      ) {
        return null;
      }
      return found;
    } catch (err) {
      return null;
    }
  }

  // the admins hear about a change that failed or found its target moved
  private async notifyWaiting(change: {
    organizationId: string;
    summary: string;
    createdByAgent: boolean;
    agentName?: string | null;
  }) {
    await this._notificationService
      .inAppNotification(
        change.organizationId,
        'An ad change is waiting for approval',
        `${
          change.createdByAgent
            ? change.agentName
              ? `The agent ${change.agentName}`
              : 'An agent'
            : 'A team member'
        } asked to: ${change.summary}. Approve or reject it in Ads.`,
        true,
        true,
        'info'
      )
      .catch(() => undefined);
  }

  // what the admins let agents do, read again when an agent's change that
  // the rule approved is applied
  private async agentStillApplies(change: {
    organizationId: string;
    adAccountId: string;
    agentId: string | null;
    spend: string | null;
  }) {
    const access = change.agentId
      ? await this._adsRepository.getAgentAccess(
          change.organizationId,
          change.agentId
        )
      : null;
    if (
      access?.level === 'READ_ONLY' ||
      access?.level === 'PROPOSE_ONLY' ||
      (await this.stoppedLately(change.organizationId, change.adAccountId))
    ) {
      return false;
    }
    return AdsService.agentMayApply(
      await this._adsRepository.getSpendLimit(
        change.organizationId,
        change.adAccountId
      ),
      change.spend ? JSON.parse(change.spend) : {}
    );
  }

  static readonly stoppedReason = 'Pause everything';
  static readonly stoppedHoldHours = 24;
  static readonly stoppedHold =
    'Pause everything was used on this ad account in the last 24 hours, so it waits for an admin even though agents may apply changes';
  // pause everything was used on the ad account since it was asked
  private async stoppedSince(orgId: string, adAccountId: string, at?: Date) {
    if (!at) {
      return false;
    }
    const stoppedAt = (
      await this._adsRepository.getStoppedAt(orgId, adAccountId)
    )?.stoppedAt;
    return !!stoppedAt && stoppedAt.getTime() >= at.getTime();
  }

  private async stoppedLately(orgId: string, adAccountId: string) {
    const stoppedAt = (
      await this._adsRepository.getStoppedAt(orgId, adAccountId)
    )?.stoppedAt;
    return (
      !!stoppedAt &&
      dayjs(stoppedAt).isAfter(
        dayjs().subtract(AdsService.stoppedHoldHours, 'hour')
      )
    );
  }

  static readonly agentUnbounded =
    'No cap of the spend limit bounds this amount, so it waits for an admin even though agents may apply changes';

  // An agent applies a change that adds spend on its own only when the
  // spend limit lets agents apply and a cap bounds every amount it adds: a
  // daily budget by the daily cap or the account's daily cap, a budget in
  // total by the lifetime cap, either by a hard month's budget. A cap left
  // empty bounds nothing.
  static agentMayApply(
    limit: {
      agentApply: boolean;
      maxDailyBudget: number | null;
      maxLifetimeBudget: number | null;
      maxAccountDailyBudget: number | null;
      monthlyBudget: number | null;
      monthlyBudgetHard: boolean;
    } | null,
    spend: AdsSpend
  ) {
    if (!limit?.agentApply) {
      return false;
    }
    const addedDaily = (spend.addedDaily || 0) > 0;
    const addedLifetime = (spend.addedLifetime || 0) > 0;
    const daily = spend.daily !== undefined || addedDaily;
    const lifetime = spend.lifetime !== undefined || addedLifetime;
    // what it adds is not known
    if (!daily && !lifetime) {
      return false;
    }
    const month = limit.monthlyBudget !== null && limit.monthlyBudgetHard;
    return (
      (!daily ||
        (limit.maxDailyBudget !== null && spend.daily !== undefined) ||
        (addedDaily && (limit.maxAccountDailyBudget !== null || month))) &&
      (!lifetime ||
        (limit.maxLifetimeBudget !== null && spend.lifetime !== undefined) ||
        (addedLifetime && month))
    );
  }

  private async notifyFailure(
    change: { organizationId: string; summary: string },
    error: string
  ) {
    await this._notificationService
      .inAppNotification(
        change.organizationId,
        'An ad change was not applied',
        `"${change.summary}" was not applied: ${error}`,
        true,
        true,
        'fail'
      )
      .catch(() => undefined);
  }

  // what a create wrote it made before turning anything on
  static madeOf(result: string | null): AdsCreated | null {
    try {
      const made = JSON.parse(result || '{}');
      return made?.entities?.length ? made : null;
    } catch (err) {
      return null;
    }
  }

  // the workflow stopped following the change: one that was being applied
  // may have reached the network (looked for first), one that was waiting
  // never did
  async closeChange(changeId: string) {
    const change = await this._adsRepository.getChangeById(changeId);
    // its numbers could not be read a week later
    if (change?.status === 'APPLIED') {
      if (!change.impact && AdsService.measurable(change.action)) {
        await this._adsRepository.updateChangeFollowUp(
          changeId,
          { impact: JSON.stringify({ unavailable: true }) },
          change.updatedAt
        );
      }
      return;
    }
    if (change?.status === 'APPLYING') {
      try {
        const payload: AdsChangePayload = JSON.parse(change.payload);
        const context = await this.adAccount(
          change.organizationId,
          change.adAccountId
        );
        // what it made, written before it turned anything on (finishCreate):
        // it may be on already, so it is paused again, as it is said to be
        const made = AdsService.madeOf(change.result);
        let error = payload.activate ? AdsService.recoveredPaused : null;
        // otherwise looked for since it started applying (its last move)
        const recovered =
          made ||
          (await this.reconcile(change, payload, change.updatedAt, context));
        if (recovered) {
          const top = made
            ? (['CAMPAIGN', 'ADSET', 'AD'] as AdsLevel[]).find((level) =>
                made.entities.some((entity) => entity.level === level)
              )
            : undefined;
          const pauseTop = async () => {
            for (const entity of (made?.entities || []).filter(
              (item) => item.level === top
            )) {
              await context.provider.updateEntity(
                context.connection.token,
                context.account,
                entity.level,
                entity.id,
                { status: 'PAUSED' }
              );
            }
          };
          const couldNotPause =
            'It was being turned on when its answer was lost, and it could not be paused: check it on the ad network';
          // pause everything was used while it was turned on: paused before
          // it is closed, tried again (closeAdChange) until it is, never
          // called applied with it left running. An attempt still turning
          // it on meanwhile sees the mark and pauses it too
          const stopped = !!made && !!payload.activate && !!change.stoppedAt;
          if (stopped) {
            try {
              await pauseTop();
              error = AdsService.stoppedPaused;
            } catch (err) {
              if (AdsService.retryable(err)) {
                throw err;
              }
              error = couldNotPause;
            }
          }
          // closed first: an attempt still turning it on sees it closed
          // and pauses it again (pauseIfStopped); one that finished first
          // keeps what it did
          if (
            !(await this._adsRepository.moveChange(changeId, ['APPLYING'], {
              status: 'APPLIED',
              appliedAt: new Date(),
              error,
              result: JSON.stringify({ ...recovered, recovered: true }),
            }))
          ) {
            return;
          }
          // paused again once closed (stopped: an attempt may have turned
          // it on since the first pause, any later one sees it closed; one
          // refused for good isn't sent again)
          if (made && payload.activate && error !== couldNotPause) {
            try {
              await pauseTop();
            } catch (err) {
              error = couldNotPause;
              await this._adsRepository.moveChange(changeId, ['APPLIED'], {
                status: 'APPLIED',
                error,
              });
            }
          }
          await this.bumpVersion(context.account.id);
          // made but not running: the admins hear it
          if (error) {
            await this.notifyFailure(change, error);
          }
          return;
        }
        // an update adding spend (turning it on, bringing it back), sent
        // with its answer lost, while pause everything was used: paused, as
        // its next attempt would have. One the network shows off spends
        // nothing
        const turnsOn = payload.change?.status === 'ACTIVE';
        const read =
          AdsService.maybeAddedSpend(change) &&
          payload.entityId &&
          payload.level &&
          !turnsOn
            ? await context.provider
                .entity(
                  context.connection.token,
                  context.account,
                  payload.level,
                  payload.entityId
                )
                .catch((): undefined => undefined)
            : undefined;
        if (
          AdsService.maybeAddedSpend(change) &&
          payload.entityId &&
          payload.level &&
          AdsService.stopPauses(turnsOn, payload.before, read)
        ) {
          // a pause refused for now throws: closeAdChange tries again
          const stopped = await this.pauseIfStopped(
            changeId,
            context,
            [{ level: payload.level, id: payload.entityId }],
            { retry: true, onlyStopped: !turnsOn }
          );
          if (stopped) {
            await this.bumpVersion(context.account.id);
            if (
              await this._adsRepository.moveChange(changeId, ['APPLYING'], {
                status: 'FAILED',
                error: stopped,
              })
            ) {
              await this.notifyFailure(change, stopped);
            }
            return;
          }
        }
      } catch (err) {
        // what it made may be on: a failure for now (the network, the
        // database) is tried again until it is paused, never called failed
        // with it left running
        if (
          (AdsService.madeOf(change.result) ||
            (AdsService.maybeAddedSpend(change) && !!change.stoppedAt)) &&
          AdsService.retryable(err)
        ) {
          throw err;
        }
      }
    }

    const unconfirmed = await this._adsRepository.moveChange(
      changeId,
      ['APPLYING'],
      {
        status: 'FAILED',
        error:
          'It could not be confirmed, check the ad account before trying again',
      }
    );
    const unfollowed = await this._adsRepository.moveChange(
      changeId,
      ['WAITING_FOR_POST', 'PROPOSED', 'APPROVED'],
      {
        status: 'FAILED',
        error: 'It could not be followed, please propose it again',
      }
    );
    // a pause that never applied leaves the ads spending: the admins hear
    // about every change that ends here
    if ((unconfirmed || unfollowed) && change) {
      await this.notifyFailure(
        change,
        unconfirmed
          ? 'it could not be confirmed, check the ad account before trying again'
          : 'it could not be followed, please propose it again'
      );
    }
  }

  private async checkPost(change: {
    id: string;
    organizationId: string;
    postId: string | null;
    provider: string;
    action: string;
    adAccountId: string;
    payload: string;
  }): Promise<{
    step: 'WAIT' | 'APPLY' | 'DONE';
    waitMs?: number;
    taskQueue?: string;
  }> {
    const post = change.postId
      ? await this._adsRepository.getPost(change.organizationId, change.postId)
      : null;

    if (!post) {
      await this._adsRepository.moveChange(change.id, ['WAITING_FOR_POST'], {
        status: 'REJECTED',
        error: 'The post was deleted',
      });
      return { step: 'DONE' };
    }

    if (post.state === 'PUBLISHED') {
      const source = this.sourceOf(post);
      if (!source) {
        await this._adsRepository.moveChange(change.id, ['WAITING_FOR_POST'], {
          status: 'FAILED',
          error: 'The published post can not be promoted',
        });
        return { step: 'DONE' };
      }
      const payload: AdsChangePayload = {
        ...JSON.parse(change.payload),
        source,
      };
      // approved or not is read in the same move, so an approval at this
      // very moment is never lost
      const approved = await this._adsRepository.moveChange(
        change.id,
        ['WAITING_FOR_POST'],
        { status: 'APPROVED', payload: JSON.stringify(payload) },
        { approved: true }
      );
      if (!approved) {
        await this._adsRepository.moveChange(
          change.id,
          ['WAITING_FOR_POST'],
          { status: 'PROPOSED', payload: JSON.stringify(payload) },
          { approved: false }
        );
      }
      return approved
        ? { step: 'APPLY', taskQueue: adsTaskQueue(change.provider) }
        : { step: 'WAIT', waitMs: 1000 };
    }

    // a post that errored, was moved to drafts, or never went out
    if (
      post.state !== 'QUEUE' ||
      dayjs().isAfter(dayjs(post.publishDate).add(2, 'day'))
    ) {
      await this._adsRepository.moveChange(change.id, ['WAITING_FOR_POST'], {
        status: 'FAILED',
        error: 'The post was not published',
      });
      return { step: 'DONE' };
    }

    // checked again a little after its time, then every 10 minutes
    const untilPublished = dayjs(post.publishDate).diff(dayjs());
    return {
      step: 'WAIT',
      waitMs:
        untilPublished > 0
          ? Math.min(untilPublished + 120_000, 86_400_000)
          : 600_000,
    };
  }

  // Every change goes through here. In order: the same idempotency key
  // returns the change it made; an agent's access level and daily cap; what
  // an admin protected from agents; the edits held during the network's
  // learning phase; the spend limit and caps. Then it is saved, approved at
  // once when its risk allows, and its workflow started.
  private async propose(
    orgId: string,
    account: { id: string; provider: string; currency: string },
    author: AdsAuthor,
    proposal: {
      action: AdChangeAction;
      riskClass: AdsRiskClass;
      summary: string;
      spend: AdsSpend;
      payload: AdsChangePayload;
      postId?: string;
      waitForPost?: boolean;
      // what every proposal may carry (AdsProposalDto), and the checksum
      // of the request (repeatOf)
      request?: {
        idempotencyKey?: string;
        findingId?: string;
        reason?: string;
        checksum?: string;
      };
      groupId?: string;
      undoOf?: string;
      // the campaign an ad is in, read only when a campaign is protected
      ancestors?: () => Promise<string[]>;
    }
  ) {
    const checksum = AdsService.checksum(
      proposal.action,
      account.id,
      proposal.payload
    );
    const key = proposal.request?.idempotencyKey;

    const warnings: string[] = [];
    let holdForPerson = false;

    // what the admins let this agent do
    if (author.agent) {
      const access = author.agentId
        ? await this._adsRepository.getAgentAccess(orgId, author.agentId)
        : null;
      if (access?.level === 'READ_ONLY') {
        throw AdsService.error(
          403,
          'ACCESS',
          'An admin set this agent to read ads only: it can not propose changes'
        );
      }
      if (access?.level === 'PROPOSE_ONLY') {
        holdForPerson = true;
      }
      if (access?.maxChangesPerDay && author.agentId) {
        const today = await this._adsRepository.countAgentChanges(
          orgId,
          author.agentId,
          dayjs().subtract(1, 'day').toDate()
        );
        if (today >= access.maxChangesPerDay) {
          throw AdsService.error(
            429,
            'DAILY_CAP',
            `This agent can propose up to ${access.maxChangesPerDay} ad changes a day, try again tomorrow`,
            { retryable: true }
          );
        }
      }
    }

    const limitRow = await this._adsRepository.getSpendLimit(orgId, account.id);

    // a protected campaign, ad set or ad (and what is directly in it) is
    // only changed by a person
    const protectedEntities = AdsService.protectedOf(limitRow);
    if (author.agent && protectedEntities.length) {
      const ids = [
        proposal.payload.entityId,
        proposal.payload.parentId,
        proposal.payload.ad?.adSetId,
        ...(proposal.ancestors &&
        protectedEntities.some((entity) => entity.level === 'CAMPAIGN')
          ? await proposal.ancestors()
          : []),
      ].filter(Boolean);
      const hit = protectedEntities.find((entity) => ids.includes(entity.id));
      if (hit) {
        throw AdsService.error(
          403,
          'PROTECTED',
          `An admin protected "${hit.name}": only a person can change it or what is in it`
        );
      }
    }

    // the network is still learning after the last big edit: another one
    // starts the learning again, so an agent's is held for a person
    const cooldown = await this.cooldownOf(orgId, account, limitRow, proposal);
    if (cooldown) {
      warnings.push(cooldown);
      if (author.agent) {
        holdForPerson = true;
      }
    }

    // pause everything was used on the account lately: what an agent asks
    // that adds spend waits for a person, whatever the spend limit lets
    // agents do
    if (
      author.agent &&
      proposal.riskClass === 'ADDS_SPEND' &&
      (await this.stoppedLately(orgId, account.id))
    ) {
      warnings.push(AdsService.stoppedHold);
      holdForPerson = true;
    }

    const limit =
      proposal.riskClass === 'ADDS_SPEND'
        ? await this.checkLimit(orgId, account, proposal.spend, { warnings })
        : limitRow;

    // the person's click in the app is the approval; an agent's change that
    // adds spend needs a person unless the spend limit lets agents apply
    // and one of its caps bounds what it adds
    const agentApplies =
      author.agent &&
      proposal.riskClass === 'ADDS_SPEND' &&
      AdsService.agentMayApply(limit, proposal.spend);
    if (
      author.agent &&
      proposal.riskClass === 'ADDS_SPEND' &&
      limit?.agentApply &&
      !agentApplies
    ) {
      warnings.push(AdsService.agentUnbounded);
    }
    let approved =
      !holdForPerson &&
      (proposal.riskClass === 'REDUCES_SPEND' ||
        proposal.riskClass === 'NO_SPEND' ||
        (!author.agent && author.admin) ||
        agentApplies);

    const reason =
      proposal.request?.reason?.trim().slice(0, 500) || author.reason;
    let change: Awaited<ReturnType<AdsRepository['createChange']>>;
    try {
      change = await this._adsRepository.createChange({
        organizationId: orgId,
        adAccountId: account.id,
        provider: account.provider,
        action: proposal.action,
        riskClass: proposal.riskClass,
        payload: JSON.stringify(proposal.payload),
        summary: proposal.summary,
        checksum,
        status: proposal.waitForPost
          ? 'WAITING_FOR_POST'
          : approved
          ? 'APPROVED'
          : 'PROPOSED',
        postId: proposal.postId,
        createdById: author.userId,
        createdByAgent: author.agent,
        agentName: author.agent ? author.agentName : undefined,
        agentId: author.agent ? author.agentId : undefined,
        reason,
        groupId: proposal.groupId,
        findingId: proposal.request?.findingId,
        undoOf: proposal.undoOf,
        idempotencyKey: key,
        requestChecksum: key ? proposal.request?.checksum : undefined,
        spend: JSON.stringify(proposal.spend),
        ...(warnings.length ? { warnings: JSON.stringify(warnings) } : {}),
        ...(approved
          ? {
              approvedAt: new Date(),
              ...(!author.agent && author.userId
                ? { approvedById: author.userId }
                : {}),
            }
          : {}),
      });
    } catch (err) {
      // the same key sent twice at once: the first one made it
      if (key && (err as { code?: string })?.code === 'P2002') {
        const existing = await this.sameRequest(
          orgId,
          key,
          proposal.request?.checksum
        );
        if (existing) {
          return existing;
        }
      }
      throw err;
    }

    // pause everything was used while it was asked (its reads take a
    // while, a batch longer): what it would turn on waits for a person.
    // Read once it is written: pause everything rejected it, or marked the
    // account before this read
    if (
      approved &&
      proposal.riskClass === 'ADDS_SPEND' &&
      (await this.stoppedSince(orgId, account.id, author.at))
    ) {
      const status =
        change.status === 'WAITING_FOR_POST' ? change.status : 'PROPOSED';
      if (
        await this._adsRepository.moveChange(change.id, [change.status], {
          status,
          approvedById: null,
          approvedAt: null,
        })
      ) {
        change = { ...change, status, approvedById: null, approvedAt: null };
        approved = false;
      }
    }

    try {
      await this.wake(orgId, change.id);
    } catch (err) {
      // never started (one already applying is left to its workflow), and
      // the key is free again for the retry the error asks for. One its
      // workflow took already (the start's answer was lost) is going: no
      // retry is asked for, it would be a second change
      if (
        await this._adsRepository.moveChange(
          change.id,
          ['WAITING_FOR_POST', 'PROPOSED', 'APPROVED'],
          {
            status: 'FAILED',
            error: 'Could not be started, please try again',
            idempotencyKey: null,
          }
        )
      ) {
        throw AdsService.error(
          503,
          'UNAVAILABLE',
          'The change could not be started, please try again',
          { retryable: true }
        );
      }
    }

    // a boost waiting for its post can be approved already
    if (!approved) {
      await this.notifyWaiting({
        organizationId: orgId,
        summary: change.summary,
        createdByAgent: author.agent,
        agentName: author.agentName,
      });
    }

    return {
      ...AdsService.describeChange(
        { ...change, payload: JSON.stringify(proposal.payload) },
        {}
      ),
      approvalUrl: approved
        ? undefined
        : `${process.env.FRONTEND_URL}/ads?change=${change.id}`,
    };
  }

  // The change an idempotency key already made, read before anything is
  // asked from the network: a retry after a lost answer finds its change
  // even when it already applied (the target is paused or renamed by now).
  // The checksum is of what was asked, so the same key for something else
  // is refused.
  private async repeatOf(
    orgId: string,
    kind: string,
    adAccountId: string,
    body: AdsProposalDto
  ) {
    if (!body.idempotencyKey) {
      return { change: null, checksum: undefined };
    }
    const { idempotencyKey, reason, ...request } = body;
    const checksum = createHash('sha256')
      .update(JSON.stringify(AdsService.sorted({ kind, adAccountId, request })))
      .digest('hex');
    return {
      change: await this.sameRequest(orgId, idempotencyKey, checksum),
      checksum,
    };
  }

  // the same request in any key order
  static sorted(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => AdsService.sorted(item));
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [
            key,
            AdsService.sorted((value as Record<string, unknown>)[key]),
          ])
      );
    }
    return value;
  }

  // the change an idempotency key already made, when it asked for the same
  private async sameRequest(
    orgId: string,
    key: string,
    checksum: string | undefined
  ) {
    const existing = await this._adsRepository.getChangeByKey(orgId, key);
    if (!existing) {
      return null;
    }
    if (existing.requestChecksum !== checksum) {
      throw AdsService.error(
        409,
        'KEY_REUSED',
        'This idempotencyKey was used for another change, use a new key for a new change'
      );
    }
    return {
      ...AdsService.describeChange(existing, {}),
      approvalUrl:
        existing.status === 'PROPOSED' || existing.status === 'WAITING_FOR_POST'
          ? `${process.env.FRONTEND_URL}/ads?change=${existing.id}`
          : undefined,
      repeated: true,
    };
  }

  // Whether the target was edited within the learning window (the ad
  // account's setting, or the network's own learning phase): the words of
  // the warning, or nothing
  private async cooldownOf(
    orgId: string,
    account: { id: string; provider: string },
    limit: { cooldownHours: number | null } | null,
    proposal: { action: AdChangeAction; payload: AdsChangePayload }
  ) {
    const entityId = proposal.payload.entityId;
    if (
      !entityId ||
      !['SET_BUDGET', 'UPDATE'].includes(proposal.action) ||
      proposal.payload.level === 'AD'
    ) {
      return null;
    }
    const hours =
      limit?.cooldownHours ??
      this.getProvider(account.provider).capabilities().editCooldownHours;
    if (!hours) {
      return null;
    }
    const recent = (
      await this._adsRepository.getAppliedChanges(orgId, account.id, {
        since: dayjs().subtract(hours, 'hour').toDate(),
        actions: ['SET_BUDGET', 'UPDATE'],
      })
    ).find((change) => {
      try {
        return JSON.parse(change.payload).entityId === entityId;
      } catch (err) {
        return false;
      }
    });
    if (!recent?.appliedAt) {
      return null;
    }
    return `It was changed ${Math.max(
      1,
      dayjs().diff(recent.appliedAt, 'hour')
    )} hours ago and the ad network is still learning from that: another change now starts the learning again (${hours} hours between changes)`;
  }

  // starts the change's workflow, or wakes it up when it waits
  private async wake(orgId: string, changeId: string) {
    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new Error('Temporal is not connected');
    }

    await client.workflow.signalWithStart('adChangeWorkflow', {
      workflowId: `ad_change_${changeId}`,
      taskQueue: 'main',
      workflowIdConflictPolicy: 'USE_EXISTING',
      signal: 'adChangeDecision',
      signalArgs: [],
      args: [{ changeId, organizationId: orgId }],
      typedSearchAttributes: new TypedSearchAttributes([
        {
          key: organizationId,
          value: orgId,
        },
      ]),
    });
  }

  // What turning something on spends: its own budget, or the budget of what
  // holds it (an ad spends its ad set's, an ad set its campaign's)
  // A later end date (or none): one that ended runs again, so it adds its
  // budgets like turning it on; one still running adds nothing to the day
  // (the month's pace counts it already)
  private async extendSpend(
    connection: { id: string; token: string },
    account: AdsAccountReference,
    provider: AdsProviderAbstract,
    entity: AdsEntity
  ): Promise<AdsSpend> {
    return AdsService.ended(entity)
      ? this.activationSpend(connection, account, provider, entity)
      : this.entitySpend(connection, account, provider, entity);
  }

  // What a new end date spends: a later one (or none) as extendSpend, an
  // earlier one what it brings into this month (shortenSpend)
  private async endSpend(
    orgId: string,
    connection: { id: string; token: string },
    account: AdsAccountReference & { id: string },
    provider: AdsProviderAbstract,
    entity: AdsEntity,
    endTime: string | null
  ): Promise<AdsSpend> {
    // an end where there was none is an earlier one (proposeUpdate's
    // shorter)
    const sooner =
      endTime &&
      (!entity.stopTime || dayjs(endTime).isBefore(dayjs(entity.stopTime)))
        ? await this.shortenSpend(
            orgId,
            connection,
            account,
            provider,
            entity,
            endTime
          )
        : null;
    return (
      sooner || (await this.extendSpend(connection, account, provider, entity))
    );
  }

  // An earlier end of something running on a lifetime budget (its own, or
  // its campaign's, with no daily budget bounding it) spends what is left
  // of that budget sooner: what that brings into this month is added. Null
  // where it brings nothing (ads have no end date of their own).
  private async shortenSpend(
    orgId: string,
    connection: { id: string; token: string },
    account: AdsAccountReference & { id: string },
    provider: AdsProviderAbstract,
    entity: AdsEntity,
    endTime: string
  ): Promise<AdsSpend | null> {
    if (entity.level === 'AD' || !AdsService.live(entity)) {
      return null;
    }
    const holder =
      entity.dailyBudget || entity.lifetimeBudget || !entity.parentId
        ? entity
        : await this.call(
            () =>
              provider.entity(
                connection.token,
                account,
                'CAMPAIGN',
                entity.parentId!
              ),
            connection.id
          );
    if (
      holder.dailyBudget ||
      !holder.lifetimeBudget ||
      !AdsService.live(holder) ||
      // its campaign ends first anyway
      (holder.stopTime && !dayjs(endTime).isBefore(dayjs(holder.stopTime)))
    ) {
      return null;
    }
    // not known (started long ago, a slow or failed read): all of it is
    // taken as left, the most it can bring in. An even spread from its
    // start would make a shorter schedule look smaller.
    const spent =
      (
        await this.spentSinceStart(
          orgId,
          account.id,
          provider,
          holder.level === 'CAMPAIGN'
            ? { campaigns: [holder], adSets: [] }
            : { campaigns: [], adSets: [holder] }
        )
      ).get(holder.id) ?? 0;
    // what it brings into the month, ending then. A campaign with no end
    // of its own may be counted with its ad sets' dates (runningSpend): all
    // of it then, nothing taken off
    const added =
      AdsService.restOfMonth({ ...holder, stopTime: endTime }, spent) -
      (holder.stopTime || holder.level === 'ADSET'
        ? AdsService.restOfMonth(holder, spent)
        : 0);
    if (!(added > 0)) {
      return null;
    }
    return {
      lifetime: holder.lifetimeBudget.amount,
      addedLifetime: added,
    };
  }

  private async entitySpend(
    connection: { id: string; token: string },
    account: AdsAccountReference,
    provider: AdsProviderAbstract,
    entity: AdsEntity
  ): Promise<AdsSpend> {
    if (entity.level === 'AD' && entity.parentId) {
      const adSet = await this.call(
        () =>
          provider.entity(connection.token, account, 'ADSET', entity.parentId!),
        connection.id
      );
      return this.adSetSpend(connection, account, provider, adSet);
    }
    if (entity.level === 'ADSET') {
      return this.adSetSpend(connection, account, provider, entity);
    }
    return {
      daily: entity.dailyBudget?.amount,
      lifetime: entity.lifetimeBudget?.amount,
    };
  }

  // What turning something on spends (an ad set or ad without a budget of
  // its own spends what holds it), and what it adds to the account's
  // running budgets: a budget of its own (what holds it is on already, a
  // switch under one that is off is refused, and counted). A campaign
  // starts the ad sets left on inside it: where they have budgets of their
  // own, those are what it adds (its own amount is then a cap over them).
  private async activationSpend(
    connection: { id: string; token: string },
    account: AdsAccountReference,
    provider: AdsProviderAbstract,
    entity: AdsEntity
  ): Promise<AdsSpend> {
    const spend = await this.entitySpend(connection, account, provider, entity);
    // a lifetime budget next to a daily one runs by the day (X spreads one
    // into the other): counted by the day, as running ones are
    const own = {
      addedDaily: entity.dailyBudget?.amount || 0,
      addedLifetime: entity.dailyBudget
        ? 0
        : entity.lifetimeBudget?.amount || 0,
    };

    if (entity.level === 'CAMPAIGN') {
      const today = dayjs.utc().format('YYYY-MM-DD');
      // by their own switch and end date: one shown as over only because
      // the campaign is (LinkedIn's group end date hold) runs again with it
      const adSets = (
        await this.call(
          () =>
            provider.entities(connection.token, account, 'ADSET', entity.id, {
              from: today,
              to: today,
            }),
          connection.id
        )
      ).filter(
        (adSet) =>
          AdsService.switchedOn(adSet) &&
          !(adSet.stopTime && dayjs(adSet.stopTime).isBefore(dayjs()))
      );
      const added = adSets.reduce(
        (all, adSet) => ({
          addedDaily: all.addedDaily + (adSet.dailyBudget?.amount || 0),
          addedLifetime:
            all.addedLifetime +
            (adSet.dailyBudget ? 0 : adSet.lifetimeBudget?.amount || 0),
        }),
        { addedDaily: 0, addedLifetime: 0 }
      );
      if (added.addedDaily || added.addedLifetime) {
        // the per-budget caps check every budget it starts: its own (a cap
        // over them) and its ad sets'
        const largest = (amounts: Array<number | undefined>) => {
          const set = amounts.filter((amount): amount is number => !!amount);
          return set.length ? Math.max(...set) : undefined;
        };
        return {
          ...spend,
          daily: largest([
            spend.daily,
            ...adSets.map((adSet) => adSet.dailyBudget?.amount),
          ]),
          lifetime: largest([
            spend.lifetime,
            ...adSets.map((adSet) => adSet.lifetimeBudget?.amount),
          ]),
          ...added,
          // over ad sets with lifetime budgets only, its own daily one is
          // what it spends a day (runningSpend counts it the same way)
          addedDaily: added.addedDaily || own.addedDaily,
        };
      }
    }

    // An ad set without a daily budget of its own, the only one that can
    // run in its campaign: the campaign starts with it, and the campaign's
    // budget is what it adds (with the ad set's own lifetime one, if it has
    // one: the campaign's is then a cap over it). With another one running
    // there, it runs already. (Not an ad: a live ad set counts as running
    // whether its ads run or not.)
    if (entity.level === 'ADSET' && entity.parentId && !own.addedDaily) {
      const today = dayjs.utc().format('YYYY-MM-DD');
      const siblings = await this.call(
        () =>
          provider.entities(
            connection.token,
            account,
            'ADSET',
            entity.parentId!,
            { from: today, to: today }
          ),
        connection.id
      );
      if (
        !siblings.some(
          (sibling) => sibling.id !== entity.id && AdsService.live(sibling)
        )
      ) {
        const parent = await this.call(
          () =>
            provider.entity(
              connection.token,
              account,
              'CAMPAIGN',
              entity.parentId!
            ),
          connection.id
        );
        const starts = await this.activationSpend(
          connection,
          account,
          provider,
          parent
        );
        // the campaign's daily budget starts with it: the per-budget cap
        // checks it too
        const daily = [spend.daily, starts.daily].filter(
          (amount): amount is number => amount !== undefined
        );
        return {
          ...spend,
          ...(daily.length ? { daily: Math.max(...daily) } : {}),
          addedDaily: starts.addedDaily,
          addedLifetime: own.addedLifetime || starts.addedLifetime,
        };
      }
    }

    return { ...spend, ...own };
  }

  // past its end: the network says so, or its end date is (Meta keeps an
  // ended one active, its switch on)
  static ended(row: {
    delivery?: { state?: string | null } | null;
    stopTime?: string;
  }) {
    return (
      row.delivery?.state === 'COMPLETED' ||
      (!!row.stopTime && dayjs(row.stopTime).isBefore(dayjs()))
    );
  }

  // can spend: switched on and not past its end
  static live(row: {
    status: string;
    delivery?: { switch: string | null; state?: string | null } | null;
    stopTime?: string;
  }) {
    return AdsService.switchedOn(row) && !AdsService.ended(row);
  }

  // on by the advertiser's own switch (or its status, where the network
  // doesn't say)
  static switchedOn(row: {
    status: string;
    delivery?: { switch: string | null };
  }) {
    return (
      (row.delivery?.switch ?? (row.status === 'ACTIVE' ? 'ON' : 'OFF')) ===
      'ON'
    );
  }

  // the campaign an ad is in (through its ad set), for what an admin
  // protected
  private async campaignOf(
    connection: { id: string; token: string },
    account: AdsAccountReference,
    provider: AdsProviderAbstract,
    entity: AdsEntity
  ): Promise<string[]> {
    if (entity.level !== 'AD' || !entity.parentId) {
      return [];
    }
    const adSet = await this.call(
      () =>
        provider.entity(connection.token, account, 'ADSET', entity.parentId!),
      connection.id
    );
    return adSet.parentId ? [adSet.parentId] : [];
  }

  // what an ad set spends: its own budget, or its campaign's when the
  // campaign holds it
  private async adSetSpend(
    connection: { id: string; token: string },
    account: AdsAccountReference,
    provider: AdsProviderAbstract,
    adSet: AdsEntity
  ): Promise<AdsSpend> {
    if (adSet.dailyBudget || adSet.lifetimeBudget || !adSet.parentId) {
      return {
        daily: adSet.dailyBudget?.amount,
        lifetime: adSet.lifetimeBudget?.amount,
      };
    }
    const campaign = await this.call(
      () =>
        provider.entity(connection.token, account, 'CAMPAIGN', adSet.parentId!),
      connection.id
    );
    return {
      daily: campaign.dailyBudget?.amount,
      lifetime: campaign.lifetimeBudget?.amount,
    };
  }

  // A new campaign or boost spends its budget once it is on. A lifetime one
  // the network also gives a daily budget (lifetimeDaily) runs by the day,
  // and is counted by the day, as running ones are (runningSpend).
  static launchSpend(
    body: {
      budget: { type: string; amount: number };
      schedule?: AdsSchedule;
      activate?: boolean;
    },
    provider: AdsProviderAbstract,
    currency: string
  ): AdsSpend {
    const daily =
      body.budget.type === 'LIFETIME'
        ? provider.lifetimeDaily(
            body.budget as AdsBudget,
            body.schedule,
            currency
          )
        : undefined;
    if (daily) {
      return {
        ...AdsService.budgetSpend(body.budget),
        daily,
        addedDaily: daily,
      };
    }
    return {
      ...AdsService.budgetSpend(body.budget),
      ...(body.budget.type === 'DAILY'
        ? { addedDaily: body.budget.amount }
        : { addedLifetime: body.budget.amount }),
    };
  }

  // Throws when the spend is above the ad account's limits: the budget of
  // one thing, a raise at once, the account's running daily budgets
  // together, and a month's budget set as a hard cap (a soft one only
  // warns). The daily total counts what runs today (campaigns' budgets, and
  // ad sets' where the network lists them for the whole account) and the
  // approved changes not applied yet, so a batch can't pass the cap one by
  // one. At apply, the change's own id is left out of those.
  private async checkLimit(
    orgId: string,
    account: { id: string; currency: string },
    spend: AdsSpend,
    options: { warnings?: string[]; changeId?: string } = {}
  ) {
    const limit = await this._adsRepository.getSpendLimit(orgId, account.id);
    if (!limit) {
      return null;
    }
    // applying a change reads what runs and what was spent now, not what a
    // page kept up to 15 minutes ago (or a "too many requests" it remembered)
    if (options.changeId) {
      await this.bumpVersion(account.id);
    }

    if (
      limit.maxDailyBudget !== null &&
      spend.daily !== undefined &&
      AdsService.above(spend.daily, limit.maxDailyBudget)
    ) {
      throw AdsService.error(
        400,
        'OVER_LIMIT',
        `The daily budget is above this ad account's limit of ${AdsService.money(
          limit.maxDailyBudget,
          account.currency
        )}`
      );
    }
    if (
      limit.maxLifetimeBudget !== null &&
      spend.lifetime !== undefined &&
      AdsService.above(spend.lifetime, limit.maxLifetimeBudget)
    ) {
      throw AdsService.error(
        400,
        'OVER_LIMIT',
        `The lifetime budget is above this ad account's limit of ${AdsService.money(
          limit.maxLifetimeBudget,
          account.currency
        )}`
      );
    }
    if (
      limit.maxIncreasePercent !== null &&
      spend.increasePercent !== undefined &&
      AdsService.above(spend.increasePercent, limit.maxIncreasePercent)
    ) {
      throw AdsService.error(
        400,
        'OVER_LIMIT',
        `A budget can be raised by at most ${limit.maxIncreasePercent}% at once on this ad account`
      );
    }

    const added = spend.addedDaily || 0;
    const addedLifetime = spend.addedLifetime || 0;
    const needsTotal =
      (added > 0 &&
        (limit.maxAccountDailyBudget !== null ||
          limit.monthlyBudget !== null)) ||
      (addedLifetime > 0 && limit.monthlyBudget !== null);
    // what waits is read before what runs: a change applied between the
    // two reads is counted twice (safe), never in neither
    const waiting = needsTotal
      ? await this.pendingSpend(orgId, account.id, options.changeId)
      : { daily: 0, lifetime: 0 };
    const now = needsTotal
      ? await this.runningSpend(orgId, account, limit.monthlyBudget !== null)
      : { daily: 0, month: 0 };
    const running = now.daily + waiting.daily;

    if (
      limit.maxAccountDailyBudget !== null &&
      added > 0 &&
      AdsService.above(running + added, limit.maxAccountDailyBudget)
    ) {
      throw AdsService.error(
        400,
        'OVER_LIMIT',
        `This ad account already runs ${AdsService.money(
          running,
          account.currency
        )} a day, ${AdsService.money(
          added,
          account.currency
        )} more is above its limit of ${AdsService.money(
          limit.maxAccountDailyBudget,
          account.currency
        )} a day for everything together`
      );
    }

    if (limit.monthlyBudget !== null && (added > 0 || addedLifetime > 0)) {
      const today = dayjs.utc();
      const spent = await this.results(orgId, account.id, {
        from: today.startOf('month').format('YYYY-MM-DD'),
        to: today.format('YYYY-MM-DD'),
      })
        .then((results) => results.totals.spend)
        .catch(() => undefined);
      // a hard cap that can't be checked refuses, it never lets it through
      if (spent === undefined && limit.monthlyBudgetHard) {
        throw AdsService.error(
          503,
          'UNAVAILABLE',
          "The month's spend could not be read to check the month's budget, please try again",
          { retryable: true }
        );
      }
      if (spent !== undefined) {
        const daysLeft = today.daysInMonth() - today.date() + 1;
        // a new lifetime budget is counted whole: it may all be spent this
        // month (one approved and not applied yet too); one running counts
        // what its schedule leaves for the rest of the month
        const projected =
          spent +
          (running + added) * daysLeft +
          addedLifetime +
          waiting.lifetime +
          now.month;
        if (AdsService.above(projected, limit.monthlyBudget)) {
          const words = `At this pace the month ends at about ${AdsService.money(
            Math.round(projected),
            account.currency
          )}, above the month's budget of ${AdsService.money(
            limit.monthlyBudget,
            account.currency
          )}`;
          if (limit.monthlyBudgetHard) {
            throw AdsService.error(400, 'OVER_LIMIT', words);
          }
          options.warnings?.push(words);
        }
      }
    }

    return limit;
  }

  // what the approved changes not applied yet add to the running daily
  // budgets
  private async pendingSpend(
    orgId: string,
    adAccountId: string,
    exceptChangeId?: string
  ) {
    const pending = await this._adsRepository.getPendingSpend(
      orgId,
      adAccountId
    );
    return pending
      .filter((change) => change.id !== exceptChangeId)
      .reduce(
        (all, change) => {
          try {
            const spend: AdsSpend = JSON.parse(change.spend || '{}');
            return {
              daily: all.daily + (spend.addedDaily || 0),
              lifetime: all.lifetime + (spend.addedLifetime || 0),
            };
          } catch (err) {
            return all;
          }
        },
        { daily: 0, lifetime: 0 }
      );
  }

  // What runs on the ad account today: its daily budgets, and (for the
  // monthly budget) what its lifetime budgets leave for the rest of the
  // month: what is left of each, spread over what is left of its schedule
  private async runningSpend(
    orgId: string,
    account: { id: string; currency: string },
    month = true
  ) {
    const today = dayjs.utc().format('YYYY-MM-DD');
    const range = { from: today, to: today };
    const live = AdsService.live;
    const { provider } = await this.adAccount(orgId, account.id);
    const listing = provider.capabilities().listWithoutParent;

    // every ad set, on or not: a campaign spends while one of its ad sets
    // can (on, not past its end). One whose ad sets are all paused or over
    // spends nothing, though the network may still show it on (Meta keeps a
    // boost's campaign active after its ad set's end): turning one of them
    // on adds it then (activationSpend)
    const listed = listing
      ? await this.entities(orgId, account.id, { ...range, level: 'ADSET' })
      : [];
    const children = (id: string) =>
      listed.filter((adSet) => adSet.parentId === id);
    const campaigns = (await this.campaigns(orgId, account.id, range)).filter(
      (campaign) =>
        live(campaign) &&
        (!children(campaign.id).length || children(campaign.id).some(live))
    );

    // The running ad sets with a daily budget of their own spend it. A
    // campaign's daily amount counts where none of its running ad sets has
    // one (the campaign holds the budget, or it bounds ad sets that only have
    // lifetime budgets); over ad sets with daily budgets it's a cap the
    // networks keep on the campaign (Pinterest, TikTok and LinkedIn without
    // budget optimization), and counting it instead would hide them
    const running = new Set(campaigns.map((campaign) => campaign.id));
    const adSets = listed.filter(
      (adSet) => live(adSet) && adSet.parentId && running.has(adSet.parentId)
    );
    const ownBudget = new Set(
      adSets.filter((adSet) => adSet.dailyBudget).map((adSet) => adSet.parentId)
    );
    // The lifetime budgets add what a daily budget doesn't bound already: an
    // ad set's own, or a campaign's where none of its running ad sets has a
    // budget of its own (over them it's a cap). One with a daily budget too
    // (X spreads a lifetime one as a daily one) is counted by the day.
    const ownLifetime = new Set(
      adSets
        .filter((adSet) => adSet.lifetimeBudget)
        .map((adSet) => adSet.parentId)
    );
    // A campaign's dates where it has none (TikTok campaigns have no
    // schedule, X ones end with their line items): from its ad sets, its
    // first start and (when every one that can still run has an end) its
    // last end
    const scheduled = (campaign: AdsCampaign) => {
      const all = children(campaign.id);
      const open = all.filter((adSet) => !AdsService.ended(adSet));
      const time = (value: string) => Date.parse(value);
      const startTime =
        campaign.startTime ||
        (all.length && all.every((adSet) => adSet.startTime)
          ? all
              .map((adSet) => adSet.startTime!)
              .sort((a, b) => time(a) - time(b))[0]
          : undefined);
      const stopTime =
        campaign.stopTime ||
        (open.length && open.every((adSet) => adSet.stopTime)
          ? open
              .map((adSet) => adSet.stopTime!)
              .sort((a, b) => time(a) - time(b))
              .pop()
          : undefined);
      return { ...campaign, startTime, stopTime };
    };

    return {
      daily:
        campaigns
          .filter((campaign) => !ownBudget.has(campaign.id))
          .reduce(
            (all, campaign) => all + (campaign.dailyBudget?.amount || 0),
            0
          ) +
        adSets.reduce(
          (all, adSet) => all + (adSet.dailyBudget?.amount || 0),
          0
        ),
      month: !month
        ? 0
        : await (async () => {
            const lifetime = {
              campaigns: campaigns
                .filter(
                  (campaign) =>
                    !campaign.dailyBudget &&
                    !ownBudget.has(campaign.id) &&
                    !ownLifetime.has(campaign.id)
                )
                .map(scheduled)
                .filter((campaign) => campaign.lifetimeBudget),
              adSets: adSets.filter(
                (adSet) => !adSet.dailyBudget && adSet.lifetimeBudget
              ),
            };
            const spent = await this.spentSinceStart(
              orgId,
              account.id,
              provider,
              lifetime
            );
            return [...lifetime.campaigns, ...lifetime.adSets].reduce(
              (all, entity) =>
                all + AdsService.restOfMonth(entity, spent.get(entity.id)),
              0
            );
          })(),
    };
  }

  // What each running lifetime budget spent since it started: one read back
  // to the earliest start, at most spentDays back (and as far as the
  // network keeps). Known only for those that started within the read; the
  // others (and all of them, when the read fails or is slow) count all of
  // their budget as left (restOfMonth). Kept without the account's version: what was spent doesn't
  // change with an edit, and an apply doesn't read it again.
  static readonly spentDays = 90;
  static readonly spentSeconds = 10;
  private async spentSinceStart(
    orgId: string,
    adAccountId: string,
    provider: AdsProviderAbstract,
    lifetime: {
      campaigns: Array<{ id: string; startTime?: string }>;
      adSets: Array<{ id: string; startTime?: string }>;
    }
  ) {
    const spent = new Map<string, number>();
    const all = [...lifetime.campaigns, ...lifetime.adSets];
    if (!all.length) {
      return spent;
    }
    const today = dayjs.utc().startOf('day');
    const back = Math.min(
      AdsService.spentDays - 1,
      provider.capabilities().metrics.maxDaysBack ?? Infinity
    );
    const oldest = today.subtract(back, 'day');
    // only those whose whole life is in the read
    const within = all.filter(
      (entity) =>
        entity.startTime &&
        !dayjs.utc(entity.startTime).startOf('day').isBefore(oldest)
    );
    if (!within.length) {
      return spent;
    }
    const first = within
      .map((entity) => dayjs.utc(entity.startTime).startOf('day'))
      .reduce((earliest, day) => (day.isBefore(earliest) ? day : earliest));
    const range = {
      from: first.format('YYYY-MM-DD'),
      to: today.format('YYYY-MM-DD'),
    };
    const ids = new Set(within.map((entity) => entity.id));
    // the levels read are part of the key: a read of one level only must
    // not answer for the other (its spend then looks unknown)
    const levels = {
      campaigns: lifetime.campaigns.some((entity) => ids.has(entity.id)),
      adSets: lifetime.adSets.some((entity) => ids.has(entity.id)),
    };
    const read = this.cached(
      `ads:spent:${orgId}:${adAccountId}:${range.from}:${range.to}:${
        levels.campaigns ? 'c' : ''
      }${levels.adSets ? 's' : ''}`,
      async () => {
        const rows = [
          ...(levels.campaigns
            ? await this.campaigns(orgId, adAccountId, range)
            : []),
          ...(levels.adSets
            ? await this.entities(orgId, adAccountId, {
                ...range,
                level: 'ADSET',
              })
            : []),
        ];
        // listed without numbers: it spent nothing in the range
        return rows.map(
          (row) => [row.id, row.metrics?.spend || 0] as [string, number]
        );
      }
    ).catch((): null => null);
    // a slow read is left to finish (and be kept) for the next check
    const rows = await Promise.race([
      read,
      timer(AdsService.spentSeconds * 1000).then((): null => null),
    ]);
    for (const [id, amount] of rows || []) {
      if (ids.has(id)) {
        spent.set(id, amount);
      }
    }
    return spent;
  }

  // What a running lifetime budget may still spend this month: what is
  // left of it spread over what is left of its schedule, the days from
  // today to its end that fall in this month. Its spend not known, all of
  // it is taken as left (the most it can bring in: one behind its pace, or
  // just raised, spends the rest sooner than an even spread says). One with
  // no end counts all that is left.
  static restOfMonth(
    entity: {
      lifetimeBudget?: { amount: number };
      startTime?: string;
      stopTime?: string;
    },
    spent?: number
  ) {
    const amount = entity.lifetimeBudget?.amount || 0;
    if (!amount) {
      return 0;
    }
    const rest = spent === undefined ? amount : Math.max(0, amount - spent);
    if (!entity.stopTime) {
      return rest;
    }
    const today = dayjs.utc().startOf('day');
    const stop = dayjs.utc(entity.stopTime);
    if (stop.isBefore(today)) {
      return 0;
    }
    const start = entity.startTime ? dayjs.utc(entity.startTime) : today;
    const from = start.isAfter(today) ? start : today;
    const monthEnd = today.endOf('month');
    // it ends this month: all that is left is spent in it (however few
    // hours are left of it)
    if (!stop.isAfter(monthEnd)) {
      return rest;
    }
    const left = monthEnd.diff(from, 'day', true);
    if (left <= 0) {
      return 0;
    }
    return Math.min(rest, (rest * left) / stop.diff(from, 'day', true));
  }

  // a goal the network has, or the list of those it has
  static checkGoal(goals: AdsGoal[], goal: string, what: string) {
    if (!goals.includes(goal as AdsGoal)) {
      throw AdsService.error(
        400,
        'GOAL_UNAVAILABLE',
        `This goal is not available for ${what} on this ad network`,
        { validValues: goals }
      );
    }
  }

  // LEADS and SALES count a lead form or a website event, and only those
  // goals take one
  static checkConversion(
    capabilities: AdsCapabilities,
    goal: string,
    conversion?: AdsConversionSpec
  ) {
    const given = !!(conversion?.eventId || conversion?.leadFormId);
    if (!given) {
      return;
    }
    if (goal !== 'LEADS' && goal !== 'SALES') {
      throw AdsService.error(
        400,
        'INVALID',
        'Only LEADS and SALES take a conversion, leave it out for this goal'
      );
    }
    if (conversion?.eventId && conversion?.leadFormId) {
      throw AdsService.error(
        400,
        'INVALID',
        'Give a lead form or a website event, not both'
      );
    }
    if (conversion?.leadFormId && !capabilities.conversions.leadForms) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network has no lead forms through Postiz, use a website event'
      );
    }
    if (conversion?.eventId && !capabilities.conversions.events) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network has no website events through Postiz'
      );
    }
    if (conversion?.leadFormId && goal === 'SALES') {
      throw AdsService.error(
        400,
        'INVALID',
        'A sale is counted by a website event, not a lead form'
      );
    }
  }

  // the smallest daily budget the network takes, where Postiz knows it in
  // the ad account's currency
  static checkMinimum(
    capabilities: AdsCapabilities,
    currency: string,
    budget: { type: string; amount: number }
  ) {
    if (
      budget.type === 'DAILY' &&
      currency === 'USD' &&
      capabilities.minimumDailyBudgetUsd &&
      budget.amount < capabilities.minimumDailyBudgetUsd
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        `The smallest daily budget on this ad network is ${AdsService.money(
          capabilities.minimumDailyBudgetUsd,
          'USD'
        )}`
      );
    }
  }

  // what the audience asks for, against what the network takes
  static checkTargeting(
    capabilities: AdsCapabilities,
    targeting?: AdsTargetingDto | AdsTargeting
  ) {
    if (!targeting) {
      return;
    }
    const { ageRange } = capabilities.targeting;
    const ages = [targeting.ageMin, targeting.ageMax].filter(
      (age): age is number => age !== undefined && age !== null
    );
    if (
      ages.length &&
      (!capabilities.targeting.age ||
        ages.some((age) => age < ageRange.min || age > ageRange.max))
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        capabilities.targeting.age
          ? `Ages on this ad network go from ${ageRange.min} to ${
              ageRange.max
            }${ageRange.max >= 55 ? '+' : ''}`
          : 'This ad network does not target by age through Postiz'
      );
    }
    if (
      targeting.ageMin !== undefined &&
      targeting.ageMax !== undefined &&
      targeting.ageMin > targeting.ageMax
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        'The youngest age is above the oldest'
      );
    }
    if (
      targeting.excludedLocations?.length &&
      !capabilities.targeting.excludeLocations
    ) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network can not leave locations out through Postiz'
      );
    }
    if (
      (targeting.audiences?.length || targeting.excludedAudiences?.length) &&
      !capabilities.targeting.audiences
    ) {
      throw AdsService.error(
        400,
        'NOT_SUPPORTED',
        'This ad network does not target saved audiences through Postiz'
      );
    }
  }

  private checkLaunch(
    body: {
      budget: { type: string; amount: number };
      schedule: { startTime?: string; endTime?: string };
      targeting?: AdsTargetingDto;
    },
    capabilities: AdsCapabilities,
    currency: string
  ) {
    if (!(body.budget.amount > 0)) {
      throw AdsService.error(400, 'INVALID', 'Invalid budget');
    }
    AdsService.checkAmount(body.budget.amount, currency);
    AdsService.checkMinimum(capabilities, currency, body.budget);
    AdsService.checkTargeting(capabilities, body.targeting);
    const { startTime, endTime } = body.schedule;
    if (
      (startTime && !dayjs(startTime).isValid()) ||
      (endTime && !dayjs(endTime).isValid())
    ) {
      throw AdsService.error(400, 'INVALID', 'Invalid date');
    }
    if (body.budget.type === 'LIFETIME' && !endTime) {
      throw AdsService.error(
        400,
        'INVALID',
        'A lifetime budget needs an end date'
      );
    }
    if (endTime && dayjs(endTime).isBefore(dayjs())) {
      throw AdsService.error(400, 'INVALID', 'The end date has passed');
    }
    if (startTime && endTime && !dayjs(endTime).isAfter(dayjs(startTime))) {
      throw AdsService.error(
        400,
        'INVALID',
        'The end date must be after the start'
      );
    }
  }

  // the channels whose published posts this ad network promotes
  private channelsOf(adsProvider: string) {
    return this._integrationManager
      .getAllowedSocialsIntegrations()
      .filter(
        (identifier) =>
          this._integrationManager.getSocialIntegration(identifier)
            ?.adsNetwork === adsProvider
      );
  }

  private sourceOf(post: {
    releaseId: string | null;
    integration: { internalId: string; providerIdentifier: string };
  }) {
    if (!post.releaseId) {
      return undefined;
    }
    return (
      this._integrationManager
        .getSocialIntegration(post.integration.providerIdentifier)
        ?.adsSource?.(post.integration, post.releaseId) || undefined
    );
  }

  private async version(adAccountId: string) {
    return (await ioRedis.get(`ads:version:${adAccountId}`)) || '0';
  }

  // the cached numbers of the ad account are read again after a change
  // a bump that fails keeps the pages' numbers a little longer, it never
  // fails what was done on the network
  private async bumpVersion(adAccountId: string) {
    try {
      await ioRedis.incr(`ads:version:${adAccountId}`);
    } catch (err) {}
  }

  // Turning on or pausing goes by the advertiser's own switch, not by what
  // delivers: an ad set that is on under a campaign that is off is already
  // on, and one that ended can't be switched at all. Providers that don't
  // say (no delivery) go by the status.
  static checkSwitch(
    entity: AdsEntity,
    status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
    label: string,
    capabilities: AdsCapabilities
  ) {
    const removed =
      entity.status === 'ARCHIVED' ||
      entity.delivery?.state === 'ARCHIVED' ||
      entity.delivery?.state === 'DELETED';
    if (status === 'ARCHIVED') {
      if (removed) {
        throw AdsService.error(
          400,
          'INVALID',
          `This ${label} was already removed`
        );
      }
      return;
    }

    if (!entity.delivery) {
      if (entity.status === status) {
        throw AdsService.error(
          400,
          'INVALID',
          `It is already ${status.toLowerCase()}`
        );
      }
      return;
    }

    const on = status === 'ACTIVE';
    if (entity.delivery.switch === null) {
      throw AdsService.error(
        400,
        'INVALID',
        removed
          ? `This ${label} was removed, it can't be ${
              on ? 'turned on' : 'paused'
            }`
          : entity.delivery.state === 'COMPLETED'
          ? `This ${label} has ended, it can't be ${
              on ? 'turned on' : 'paused'
            }. Change its end date on the ad network first`
          : entity.level === 'AD' && !capabilities.adStatus
          ? `An ${label} has no on and off of its own on this ad network, turn its ${capabilities.levels.ADSET.toLowerCase()} on or off instead`
          : `This ${label} can't be ${on ? 'turned on' : 'paused'} now`
      );
    }
    if ((entity.delivery.switch === 'ON') === on) {
      throw AdsService.error(
        400,
        'INVALID',
        on && entity.delivery.reason === 'PARENT_OFF'
          ? `This ${label} is already on. It doesn't run because what it is in is off, turn that on instead`
          : `It is already ${on ? 'on' : 'paused'}`
      );
    }
  }

  // An undo takes back an applied change, and only while the target still
  // looks like that change left it: otherwise it would overwrite a newer one
  private async checkUndo(
    orgId: string,
    undoOf: string | undefined,
    entity: AdsEntity
  ) {
    if (!undoOf) {
      return '';
    }
    const original = await this._adsRepository.getChange(orgId, undoOf);
    if (!original || original.status !== 'APPLIED') {
      throw AdsService.error(
        400,
        'INVALID',
        'Only an applied change can be undone'
      );
    }
    let payload: AdsChangePayload = {};
    let result: { after?: unknown } = {};
    try {
      payload = JSON.parse(original.payload);
      result = JSON.parse(original.result || '{}');
    } catch (err) {}
    if (payload.entityId !== entity.id || !payload.change) {
      throw AdsService.error(
        400,
        'INVALID',
        'That change can not be undone here'
      );
    }
    if (!result.after || AdsService.drifted(entity, result.after)) {
      throw AdsService.error(
        409,
        'CHANGED_SINCE',
        'It was changed again since, undoing it would overwrite that'
      );
    }
    return 'Undo: ';
  }

  // what a change compares to tell whether the target moved
  static snapshot(entity: AdsEntity) {
    return {
      status: entity.status,
      ...(entity.dailyBudget ? { dailyBudget: entity.dailyBudget.amount } : {}),
      ...(entity.nextDailyBudget
        ? { nextDailyBudget: entity.nextDailyBudget.amount }
        : {}),
      ...(entity.lifetimeBudget
        ? { lifetimeBudget: entity.lifetimeBudget.amount }
        : {}),
      name: entity.name,
      stopTime: entity.stopTime ? dayjs(entity.stopTime).toISOString() : null,
    };
  }

  // the target moved on the network since the change was proposed; with
  // own, only in what that change doesn't set (it may have been made)
  static drifted(entity: AdsEntity, before: unknown, own?: AdsEntityChange) {
    const skip = new Set(
      own
        ? [
            ...(own.status !== undefined ? ['status'] : []),
            ...(own.dailyBudget !== undefined
              ? ['dailyBudget', 'nextDailyBudget']
              : []),
            ...(own.lifetimeBudget !== undefined ? ['lifetimeBudget'] : []),
            ...(own.name !== undefined ? ['name'] : []),
            ...(own.endTime !== undefined ? ['stopTime'] : []),
          ]
        : []
    );
    const kept = (value: unknown) =>
      JSON.stringify(
        value && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value).filter(([key]) => !skip.has(key))
            )
          : value
      );
    return kept(AdsService.snapshot(entity)) !== kept(before);
  }

  // the budget a new one replaces: a daily one already set to start later
  // is replaced (today's runs until then), so a raise over it is a raise
  // even under today's
  static replacedBudget(entity: AdsEntity, daily: boolean) {
    return daily
      ? entity.nextDailyBudget || entity.dailyBudget
      : entity.lifetimeBudget;
  }

  static increase(entity: AdsEntity, change: AdsEntityChange) {
    const before = AdsService.replacedBudget(
      entity,
      change.dailyBudget !== undefined
    )?.amount;
    const after = change.dailyBudget ?? change.lifetimeBudget;
    if (!before || after === undefined || after <= before) {
      return undefined;
    }
    return AdsService.percent(before, after);
  }

  // a link is a web page (the API's form checks it too, an agent's input
  // only here)
  static checkLink(link?: string) {
    if (link && !/^https?:\/\/\S+$/i.test(link)) {
      throw AdsService.error(
        400,
        'INVALID',
        'A link starts with https:// or http://'
      );
    }
  }

  // a raise in percent, one decimal: 10.4% is above a 10% limit
  static percent(before: number, after: number) {
    return Math.round(((after - before) / before) * 1000) / 10;
  }

  // money compared in thousandths, so 70.1 + 29.9 is not above 100
  static above(amount: number, limit: number) {
    return Math.round(amount * 1000) > Math.round(limit * 1000);
  }

  static budgetSpend(budget: { type: string; amount: number }): AdsSpend {
    return budget.type === 'DAILY'
      ? { daily: budget.amount }
      : { lifetime: budget.amount };
  }

  // of what the change does, not of how the target looked or the post's id
  // on the network, which are filled in by Postiz
  static checksum(
    action: string,
    adAccountId: string,
    payload: AdsChangePayload
  ) {
    const { before, source, ...intent } = payload;
    return createHash('sha256')
      .update(JSON.stringify({ action, adAccountId, intent }))
      .digest('hex');
  }

  static money(amount: number, currency: string) {
    return `${amount.toLocaleString('en-US', {
      maximumFractionDigits: 2,
    })} ${currency}`;
  }

  // the ad accounts spend money: only an admin chooses which ones Postiz
  // manages
  private checkAdmin(author: AdsAuthor) {
    if (author.agent || !author.admin) {
      throw AdsService.error(
        403,
        'FORBIDDEN',
        'Only an admin can manage the ad accounts'
      );
    }
  }

  private checkEnabled(orgId: string) {
    if (!adsEnabledForOrganization(orgId)) {
      throw AdsService.error(404, 'ADS_DISABLED', 'Not found');
    }
  }

  private getProvider(identifier: string): AdsProviderAbstract {
    const provider = this._adsProviderManager.getProvider(identifier);
    if (!provider) {
      throw AdsService.error(404, 'NOT_FOUND', 'Ad network not available');
    }
    return provider;
  }

  private checkRange(range: AdsDateRangeDto): AdsDateRange {
    const from = dayjs(range.from);
    const to = dayjs(range.to);
    // a day that doesn't exist (02-31) rolls over and doesn't match anymore
    if (
      from.format('YYYY-MM-DD') !== range.from ||
      to.format('YYYY-MM-DD') !== range.to ||
      to.isBefore(from) ||
      to.diff(from, 'day') >= AdsService.maxRangeDays
    ) {
      throw AdsService.error(
        400,
        'INVALID',
        `Invalid date range: from and to are days (YYYY-MM-DD), from first, at most ${AdsService.maxRangeDays} days apart`
      );
    }
    return { from: range.from, to: range.to };
  }

  // who the ad account's ads run as: the first one with a picture
  private async accountPicture(
    provider: AdsProviderAbstract,
    token: string,
    account: AdsAccountDetails
  ) {
    try {
      const identities = await provider.identities(token, {
        externalId: account.id,
        currency: account.currency,
        timezoneName: account.timezoneName,
      });
      return await this.copyPicture(
        identities.find((identity) => identity.picture)?.picture
      );
    } catch (err) {
      // the ad account is chosen without its picture
      return undefined;
    }
  }

  // the network's picture links expire, a copy is kept like a channel's
  private async copyPicture(picture?: string) {
    if (!picture) {
      return undefined;
    }
    return this.storage.uploadSimple(picture).catch((err) => {
      console.log('Failed to upload the ad account picture:', err);
      return undefined;
    });
  }

  private async connection(orgId: string, connectionId: string) {
    const connection = await this._adsRepository.getConnectionWithToken(
      orgId,
      connectionId
    );
    if (!connection) {
      throw AdsService.error(404, 'NOT_FOUND', 'Connection not found');
    }

    const provider = this.getProvider(connection.provider);

    // a token that expires soon is renewed first, when the network can
    if (
      provider.refreshToken &&
      connection.refreshToken &&
      connection.tokenExpiration &&
      dayjs(connection.tokenExpiration).isBefore(dayjs().add(5, 'minute'))
    ) {
      // one renewal at a time: a refresh token can be single use, the
      // requests that come together wait for the first one's new token
      const key = `ads-refresh:${connection.id}`;
      if (await ioRedis.set(key, '1', 'EX', 30, 'NX')) {
        try {
          const details = await this.call(
            () => provider.refreshToken!(connection.refreshToken),
            connection.id
          );
          await this._adsRepository.updateConnectionToken(
            connection.id,
            details
          );
          connection.token = details.accessToken;
        } finally {
          await ioRedis.del(key);
        }
      } else {
        for (let i = 0; i < 20; i++) {
          await timer(500);
          const renewed = await this._adsRepository.getConnectionWithToken(
            orgId,
            connectionId
          );
          if (
            renewed?.tokenExpiration &&
            dayjs(renewed.tokenExpiration).isAfter(dayjs().add(5, 'minute'))
          ) {
            connection.token = renewed.token;
            break;
          }
        }
      }
    }

    return { connection, provider };
  }

  private async adAccount(orgId: string, adAccountId: string) {
    const account = await this._adsRepository.getAdAccount(orgId, adAccountId);
    if (!account) {
      throw AdsService.error(404, 'NOT_FOUND', 'Ad account not found');
    }

    const { connection, provider } = await this.connection(
      orgId,
      account.connectionId
    );
    return { account, connection, provider };
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    return (await this.cachedAt(key, load)).value;
  }

  // the value and when it was read from the network (the numbers can be up
  // to cacheSeconds old). The requests that ask for the same read together
  // (the page and its account check) get one answer from the network: the
  // first one reads, the others wait for what it keeps.
  private async cachedAt<T>(
    key: string,
    load: () => Promise<T>
  ): Promise<{ value: T; fetchedAt: string }> {
    const saved = await this.readCache<T>(key);
    if (saved) {
      return saved;
    }

    // a slow read keeps its mark longer than the others wait for it
    const loading = `${key}:loading`;
    const first = await ioRedis.set(
      loading,
      '1',
      'EX',
      AdsService.loadingSeconds * 2,
      'NX'
    );
    if (!first) {
      for (let i = 0; i < AdsService.loadingSeconds * 2; i++) {
        await timer(500);
        // the mark goes after the value is kept: read the mark first
        const reading = await ioRedis.get(loading);
        const ready = await this.readCache<T>(key);
        if (ready) {
          return ready;
        }
        // the first read failed: this one asks the network itself
        if (!reading) {
          break;
        }
      }
    }

    try {
      const limited = await ioRedis.get(`${key}:limited`);
      if (limited) {
        throw AdsService.error(429, 'RATE_LIMITED', limited, {
          retryable: true,
        });
      }

      const value = await load().catch(async (err) => {
        // the network refused for asking too often: the same read waits
        // before it asks again
        if (err instanceof HttpException && err.getStatus() === 429) {
          await ioRedis.set(
            `${key}:limited`,
            err.message,
            'EX',
            AdsService.rateLimitSeconds
          );
        }
        throw err;
      });
      const entry = { value, fetchedAt: new Date().toISOString() };
      await ioRedis.set(
        key,
        JSON.stringify(entry),
        'EX',
        AdsService.cacheSeconds
      );
      return entry;
    } finally {
      if (first) {
        await ioRedis.del(loading);
      }
    }
  }

  private async readCache<T>(
    key: string
  ): Promise<{ value: T; fetchedAt: string } | undefined> {
    const saved = await ioRedis.get(key);
    if (!saved) {
      return undefined;
    }
    const parsed = JSON.parse(saved);
    // saved before fetchedAt was kept
    return parsed && typeof parsed === 'object' && 'fetchedAt' in parsed
      ? parsed
      : { value: parsed, fetchedAt: new Date().toISOString() };
  }

  // the network's errors as answers the page can show, with what kind of
  // refusal it was; a refused token marks the connection so the page asks
  // to connect it again
  private async call<T>(fn: () => Promise<T>, connectionId?: string) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof AdsTokenError) {
        if (connectionId) {
          await this._adsRepository.markRefreshNeeded(connectionId);
        }
        throw AdsService.error(
          409,
          'TOKEN_EXPIRED',
          'The connection to the ad network expired, please connect it again'
        );
      }

      if (err instanceof AdsProviderError) {
        throw AdsService.providerError(err);
      }

      throw err;
    }
  }

  static providerError(err: AdsProviderError) {
    return err.code === 'RATE_LIMITED'
      ? AdsService.error(429, 'RATE_LIMITED', err.message, { retryable: true })
      : err.code === 'PERMISSION'
      ? AdsService.error(403, 'PERMISSION', err.message)
      : err.code === 'POLICY'
      ? AdsService.error(400, 'POLICY', err.message)
      : err.code === 'INVALID'
      ? AdsService.error(400, 'INVALID', err.message)
      : AdsService.error(502, 'UNAVAILABLE', err.message, {
          retryable: err.retryable,
        });
  }

  // the decimals of a currency's main unit: 2 for most, 0 for JPY or KRW,
  // 3 for KWD
  static decimals(currency: string) {
    try {
      return (
        new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency,
        }).resolvedOptions().maximumFractionDigits ?? 2
      );
    } catch (err) {
      return 2;
    }
  }

  // an amount the currency can't hold (0.5 JPY) is refused, never rounded
  static checkAmount(amount: number, currency: string) {
    const decimals = AdsService.decimals(currency);
    const factor = Math.pow(10, decimals);
    if (Math.abs(Math.round(amount * factor) - amount * factor) > 1e-6) {
      throw AdsService.error(
        400,
        'INVALID',
        decimals
          ? `Amounts in ${currency} have at most ${decimals} decimals`
          : `Amounts in ${currency} are whole numbers`
      );
    }
  }

  // every row of numbers says its currency
  static rowCurrency<T extends { metrics?: AdsMetrics }>(
    row: T,
    currency: string
  ): T {
    return row.metrics
      ? { ...row, metrics: { ...row.metrics, currency } }
      : row;
  }

  static withCurrency(results: AdsResults, currency: string): AdsResults {
    return {
      ...results,
      totals: { ...results.totals, currency },
      daily: results.daily.map((day) => ({ ...day, currency })),
      ...(results.breakdown
        ? {
            breakdown: {
              ...results.breakdown,
              rows: results.breakdown.rows.map((row) => ({
                ...row,
                currency,
              })),
            },
          }
        : {}),
    };
  }

  // Days added up per week (from Monday). Sums add up, the ratios are worked
  // out again from the sums: an average of daily CTRs would be wrong.
  static weekly(
    daily: Array<AdsMetrics & { date: string }>
  ): Array<AdsMetrics & { date: string }> {
    const weeks = new Map<string, Array<AdsMetrics & { date: string }>>();
    for (const day of daily) {
      const date = dayjs.utc(day.date);
      const monday = date
        .subtract((date.day() + 6) % 7, 'day')
        .format('YYYY-MM-DD');
      weeks.set(monday, [...(weeks.get(monday) || []), day]);
    }
    return [...weeks.entries()].map(([date, days]) => ({
      date,
      ...AdsService.sum(days),
    }));
  }

  static sum(rows: AdsMetrics[]): AdsMetrics {
    const total = (key: keyof AdsMetrics) =>
      rows.some((row) => typeof row[key] === 'number')
        ? rows.reduce((all, row) => all + ((row[key] as number) || 0), 0)
        : undefined;
    const spend = total('spend') || 0;
    const impressions = total('impressions') || 0;
    const clicks = total('clicks') || 0;
    const results = total('results');
    const conversionValue = total('conversionValue');
    const actions = new Map<string, { count: number; value?: number }>();
    for (const row of rows) {
      for (const action of row.actions || []) {
        const now = actions.get(action.type) || { count: 0 };
        actions.set(action.type, {
          count: now.count + action.count,
          ...(action.value !== undefined || now.value !== undefined
            ? { value: (now.value || 0) + (action.value || 0) }
            : {}),
        });
      }
    }
    const first = rows.find((row) => row.resultType);
    return {
      spend,
      impressions,
      clicks,
      ...(impressions ? { ctr: (clicks / impressions) * 100 } : {}),
      ...(clicks ? { cpc: spend / clicks } : {}),
      ...(impressions ? { cpm: (spend / impressions) * 1000 } : {}),
      ...(total('linkClicks') !== undefined
        ? { linkClicks: total('linkClicks') }
        : {}),
      ...(total('videoViews') !== undefined
        ? { videoViews: total('videoViews') }
        : {}),
      ...(actions.size
        ? {
            actions: [...actions.entries()].map(([type, action]) => ({
              type: type as AdsMetrics['resultType'] & string,
              ...action,
            })) as AdsMetrics['actions'],
          }
        : {}),
      ...(results !== undefined
        ? {
            results,
            resultType: first?.resultType,
            ...(results ? { costPerResult: spend / results } : {}),
          }
        : {}),
      ...(conversionValue !== undefined
        ? {
            conversionValue,
            ...(spend ? { roas: conversionValue / spend } : {}),
          }
        : {}),
      ...(rows[0]?.attribution ? { attribution: rows[0].attribution } : {}),
      ...(rows[0]?.currency ? { currency: rows[0].currency } : {}),
    };
  }
}
