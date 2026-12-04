import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import dayjs from 'dayjs';
import { TemporalService } from 'nestjs-temporal-core';
import { TypedSearchAttributes } from '@temporalio/common';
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
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAdSpec,
  AdsBoostSpec,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsCreated,
  AdsCreativeSpec,
  AdsDateRange,
  AdsEntity,
  AdsEntityChange,
  AdsLevel,
  AdsPostSource,
  AdsProviderAbstract,
  AdsProviderError,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';
import {
  AdsAdDto,
  AdsBoostDto,
  AdsBudgetChangeDto,
  AdsCampaignDto,
  AdsChangesQueryDto,
  AdsCreativeDto,
  AdsConnectDto,
  AdsDateRangeDto,
  AdsEntitiesDto,
  AdsSpendLimitDto,
  AdsStatusChangeDto,
  AdsTargetingSearchDto,
} from '@gitroom/nestjs-libraries/dtos/ads/ads.dto';

// who asks for a change: a person in the app, or an agent through MCP
export interface AdsAuthor {
  // the person, or the one who connected the agent (empty on an API key)
  userId?: string;
  agent: boolean;
  // ADMIN or SUPERADMIN of the organization
  admin: boolean;
  // the agent's app, and why it asks (shown to whoever approves it)
  agentName?: string;
  reason?: string;
}

export type AdsRiskClass = AdRiskClass;

// what a change does, stored on it as JSON
export interface AdsChangePayload {
  level?: AdsLevel;
  entityId?: string;
  entityName?: string;
  change?: AdsEntityChange;
  boost?: Omit<AdsBoostSpec, 'source'> & { postId: string };
  campaign?: AdsCampaignSpec;
  // a new ad in an existing ad set (entityName is the ad set's)
  ad?: AdsAdSpec;
  activate?: boolean;
  // the post, once it is published
  source?: AdsPostSource;
  // the target when the change was proposed, it must still look like that
  before?: {
    status: string;
    dailyBudget?: number;
    lifetimeBudget?: number;
  };
}

// what the spend limit is checked against
export interface AdsSpend {
  daily?: number;
  lifetime?: number;
  increasePercent?: number;
}

@Injectable()
export class AdsService {
  // the longest range of results one request may ask for
  static readonly maxRangeDays = 366;
  // the network's numbers are kept for a while: every view and range would
  // ask for them again, and the ad networks limit how often they're asked
  static readonly cacheSeconds = 900;

  // the ads the top ads are ranked among, the most spent first
  static readonly topAdsCount = 30;

  // a proposal waits this long for someone to approve it
  static readonly approvalDays = 14;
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

  // The author of an agent's change, from the MCP auth: the app and the
  // person who connected it (only OAuth connections know them)
  static agentAuthor(organization: any, reason?: string): AdsAuthor {
    return {
      agent: true,
      admin: false,
      userId: organization?.mcpAgent?.userId || undefined,
      agentName: organization?.mcpAgent?.name?.slice(0, 100) || undefined,
      reason: reason?.trim().slice(0, 500) || undefined,
    };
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

    const key = `ads-login:${body.state}`;
    const saved = await ioRedis.get(key);
    // a code is used once
    await ioRedis.del(key);

    const login = saved ? JSON.parse(saved) : null;
    if (
      !login ||
      login.organizationId !== orgId ||
      login.provider !== identifier
    ) {
      throw new HttpException(
        'The connection expired, please connect again',
        400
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
      throw new HttpException('Connection not found', 404);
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
      throw new HttpException('Ad account not found', 404);
    }
    return { success: true };
  }

  async results(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    return this.cached(
      `ads:results:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}`,
      () =>
        this.call(
          () => provider.results(connection.token, account, dates),
          connection.id
        )
    );
  }

  async campaigns(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    return this.cached(
      `ads:campaigns:${orgId}:${account.id}:${await this.version(account.id)}:${
        dates.from
      }:${dates.to}`,
      () =>
        this.call(
          () => provider.campaigns(connection.token, account, dates),
          connection.id
        )
    );
  }

  // the ad sets of a campaign, or the ads of an ad set
  async entities(orgId: string, adAccountId: string, query: AdsEntitiesDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(query);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    return this.cached(
      `ads:entities:${orgId}:${account.id}:${await this.version(account.id)}:${
        query.level
      }:${query.parentId}:${dates.from}:${dates.to}`,
      () =>
        this.call(
          () =>
            provider.entities(
              connection.token,
              account,
              query.level,
              query.parentId,
              dates
            ),
          connection.id
        )
    );
  }

  // the ads that spent the most in the range, with what they show
  async topAds(orgId: string, adAccountId: string, range: AdsDateRangeDto) {
    this.checkEnabled(orgId);
    const dates = this.checkRange(range);
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );

    return this.cached(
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
  }

  async capabilities(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { provider, account } = await this.adAccount(orgId, adAccountId);
    return { ...provider.capabilities(), currency: account.currency };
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
    if (q.length < 2) {
      return [];
    }
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    return this.call(
      () => provider.searchTargeting(connection.token, account, query.type, q),
      connection.id
    );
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

  async getChanges(orgId: string, query: AdsChangesQueryDto) {
    this.checkEnabled(orgId);
    const changes = await this._adsRepository.getChanges(orgId, {
      adAccountId: query.adAccountId,
      status:
        query.status === 'open'
          ? AdsService.openStatuses
          : query.status === 'closed'
          ? AdsService.closedStatuses
          : undefined,
      take: query.limit || 100,
    });

    // what each one targets, so the list can link it to its row and say
    // what it changes from and to
    return changes.map(({ payload, ...change }) => {
      let details: AdsChangePayload = {};
      try {
        details = JSON.parse(payload);
      } catch (err) {}
      const entityId = details.entityId || details.ad?.adSetId;
      return {
        ...change,
        target: entityId
          ? {
              level: details.level || ('ADSET' as AdsLevel),
              entityId,
              entityName: details.entityName,
            }
          : undefined,
        set: details.change,
        before: details.before,
        expiresAt:
          change.status === 'PROPOSED'
            ? dayjs(change.updatedAt)
                .add(AdsService.approvalDays, 'day')
                .toDate()
            : undefined,
      };
    });
  }

  async getChange(orgId: string, id: string) {
    this.checkEnabled(orgId);
    const change = await this._adsRepository.getChange(orgId, id);
    if (!change) {
      throw new HttpException('Change not found', 404);
    }
    const { payload, organizationId: _org, ...rest } = change;
    return { ...rest, details: JSON.parse(payload) as AdsChangePayload };
  }

  async getSpendLimit(orgId: string, adAccountId: string) {
    this.checkEnabled(orgId);
    const { account } = await this.adAccount(orgId, adAccountId);
    return {
      currency: account.currency,
      limit: await this._adsRepository.getSpendLimit(orgId, account.id),
    };
  }

  async setSpendLimit(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsSpendLimitDto
  ) {
    this.checkEnabled(orgId);
    if (author.agent || !author.admin || !author.userId) {
      throw new HttpException('Only an admin can change the spend limit', 403);
    }
    const { account } = await this.adAccount(orgId, adAccountId);
    return this._adsRepository.upsertSpendLimit(
      orgId,
      account.id,
      author.userId,
      {
        maxDailyBudget: body.maxDailyBudget ?? null,
        maxLifetimeBudget: body.maxLifetimeBudget ?? null,
        maxIncreasePercent: body.maxIncreasePercent ?? null,
        agentApply: body.agentApply,
      }
    );
  }

  // pause, resume or archive
  async proposeStatus(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsStatusChangeDto
  ) {
    this.checkEnabled(orgId);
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

    return this.propose(orgId, account, author, {
      action,
      riskClass,
      summary: `${undo}${verb} the ${label} "${entity.name}"`,
      spend: {
        daily: entity.dailyBudget?.amount,
        lifetime: entity.lifetimeBudget?.amount,
      },
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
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
      throw new HttpException('Invalid budget', 400);
    }

    const current =
      body.type === 'DAILY' ? entity.dailyBudget : entity.lifetimeBudget;
    if (!current) {
      throw new HttpException(
        `This ${provider
          .capabilities()
          .levels[
            body.level
          ].toLowerCase()} has no ${body.type.toLowerCase()} budget to change`,
        400
      );
    }
    if (current.amount === body.amount) {
      throw new HttpException('The budget is already that amount', 400);
    }

    const increase = body.amount > current.amount;
    const label = provider.capabilities().levels[body.level].toLowerCase();
    const undo = await this.checkUndo(orgId, body.undoOf, entity);

    return this.propose(orgId, account, author, {
      action: 'SET_BUDGET',
      riskClass: increase ? 'ADDS_SPEND' : 'REDUCES_SPEND',
      summary: `${undo}Change the ${body.type.toLowerCase()} budget of the ${label} "${
        entity.name
      }" from ${AdsService.money(
        current.amount,
        account.currency
      )} to ${AdsService.money(body.amount, account.currency)}`,
      spend: {
        ...(body.type === 'DAILY'
          ? { daily: body.amount }
          : { lifetime: body.amount }),
        increasePercent: increase
          ? Math.round(((body.amount - current.amount) / current.amount) * 100)
          : undefined,
      },
      payload: {
        level: body.level,
        entityId: entity.id,
        entityName: entity.name,
        change:
          body.type === 'DAILY'
            ? { dailyBudget: body.amount }
            : { lifetimeBudget: body.amount },
        before: AdsService.snapshot(entity),
      },
    });
  }

  // promote a Postiz post, published already or once it is
  async proposeBoost(
    orgId: string,
    adAccountId: string,
    author: AdsAuthor,
    body: AdsBoostDto
  ) {
    this.checkEnabled(orgId);
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    if (!capabilities.boost.goals.includes(body.goal as any)) {
      throw new HttpException('This goal is not available for a boost', 400);
    }
    this.checkLaunch(body);

    const post = await this._adsRepository.getPost(orgId, body.postId);
    if (
      !post ||
      !this.channelsOf(account.provider).includes(
        post.integration.providerIdentifier
      )
    ) {
      throw new HttpException(
        'This post can not be promoted with this ad account',
        400
      );
    }

    // published: the network's post is known now; scheduled: once published
    let source: AdsPostSource | undefined;
    if (post.state === 'PUBLISHED') {
      source = this.sourceOf(post);
      if (!source) {
        throw new HttpException('This post can not be promoted', 400);
      }
    } else if (
      post.state !== 'QUEUE' ||
      dayjs(post.publishDate).isAfter(
        dayjs().add(AdsService.scheduledPostDays, 'day')
      )
    ) {
      throw new HttpException(
        'Only a published post or one scheduled in the next 90 days can be promoted',
        400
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
      spend: AdsService.budgetSpend(body.budget),
      postId: post.id,
      waitForPost: !source,
      payload: {
        boost: {
          name: body.name,
          goal: body.goal as any,
          budget: body.budget,
          schedule: body.schedule,
          targeting: body.targeting,
          link: body.link,
          callToAction: body.callToAction,
          declarations: body.declarations,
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
    const { account, provider } = await this.adAccount(orgId, adAccountId);
    const capabilities = provider.capabilities();
    if (!capabilities.createCampaign) {
      throw new HttpException(
        'New campaigns can not be created on this ad network yet',
        400
      );
    }
    if (!capabilities.goals.includes(body.goal as any)) {
      throw new HttpException('This goal is not available', 400);
    }
    this.checkLaunch(body);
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
      spend: AdsService.budgetSpend(body.budget),
      payload: {
        campaign: {
          name: body.name,
          goal: body.goal as any,
          budget: body.budget,
          schedule: body.schedule,
          targeting: body.targeting,
          declarations: body.declarations,
          creative,
        },
        activate: body.activate,
      },
    });
  }

  // the creative of a new ad, with its media from the library, checked
  // against what the network takes before anyone approves it
  private async creative(
    orgId: string,
    capabilities: AdsCapabilities,
    body: AdsCreativeDto
  ): Promise<AdsCreativeSpec> {
    const found = body.media.length
      ? await this._adsRepository.getMedia(orgId, body.media)
      : [];
    if (found.length !== body.media.length) {
      throw new HttpException('The media was not found', 400);
    }
    const media = found.map((m) => ({
      type: m.type === 'video' ? ('video' as const) : ('image' as const),
      url: m.path,
      ...(m.thumbnail ? { thumbnail: m.thumbnail } : {}),
    }));

    const { required, types } = capabilities.media;
    if (required && !media.length) {
      throw new HttpException(
        types.includes('video')
          ? 'Add an image or a video to the ad'
          : 'Add an image to the ad',
        400
      );
    }
    if (media.some((m) => !types.includes(m.type))) {
      throw new HttpException(
        'A new ad on this ad network takes an image, not a video',
        400
      );
    }
    // checked here too, so an agent's ad is refused before it is applied
    const { text, headline } = capabilities.textLimits;
    if (text && (body.text || '').length > text) {
      throw new HttpException(
        `The text of an ad on this ad network is up to ${text} characters`,
        400
      );
    }
    if (headline && (body.headline || '').length > headline) {
      throw new HttpException(
        `The headline of an ad on this ad network is up to ${headline} characters`,
        400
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
    const { account, connection, provider } = await this.adAccount(
      orgId,
      adAccountId
    );
    const capabilities = provider.capabilities();
    if (!capabilities.createAd) {
      throw new HttpException(
        'Ads can not be added to an existing ad set on this ad network yet',
        400
      );
    }

    const adSet = await this.call(
      () => provider.entity(connection.token, account, 'ADSET', body.adSetId),
      connection.id
    );
    if (adSet.status === 'ARCHIVED') {
      throw new HttpException('This ad set is archived', 400);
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
      payload: {
        entityName: adSet.name,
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
      throw new HttpException('Only an admin can approve changes', 403);
    }
    const change = await this._adsRepository.getChange(orgId, id);
    if (!change) {
      throw new HttpException('Change not found', 404);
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
      throw new HttpException(
        'This change is not waiting for approval anymore',
        409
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
      throw new HttpException(
        'The approval could not be sent, please try again',
        503
      );
    }
    return this.getChange(orgId, id);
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
      throw new HttpException('Change not found', 404);
    }
    const ownChange = !!author.userId && change.createdById === author.userId;
    if (author.agent || (!author.admin && !ownChange) || !author.userId) {
      throw new HttpException('Only an admin can reject changes', 403);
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
      throw new HttpException(
        'This change is not waiting for approval anymore',
        409
      );
    }

    await this.wake(orgId, id).catch(() => undefined);
    return this.getChange(orgId, id);
  }

  // The workflow of a change asks what to do next. Only ids go through the
  // workflow: the change itself stays in the database.
  async nextStep(changeId: string): Promise<{
    step: 'WAIT' | 'APPLY' | 'DONE';
    waitMs?: number;
  }> {
    const change = await this._adsRepository.getChangeById(changeId);
    if (!change) {
      return { step: 'DONE' };
    }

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
        await this._adsRepository.moveChange(changeId, ['PROPOSED'], {
          status: 'EXPIRED',
          error: `Not approved within ${AdsService.approvalDays} days`,
        });
        return { step: 'DONE' };
      }
      return { step: 'WAIT', waitMs: expires.diff(dayjs()) + 1000 };
    }

    if (change.status === 'APPROVED') {
      return { step: 'APPLY' };
    }

    return { step: 'DONE' };
  }

  // Applies an approved change on the network, then reads back what the
  // network now has. Runs once: a create is never sent twice.
  async applyChange(changeId: string) {
    const change = await this._adsRepository.getChangeById(changeId);
    if (
      !change ||
      !(await this._adsRepository.moveChange(changeId, ['APPROVED'], {
        status: 'APPLYING',
      }))
    ) {
      return;
    }

    const fail = (status: 'FAILED' | 'DRIFTED', error: string) =>
      this._adsRepository.moveChange(changeId, ['APPLYING'], {
        status,
        error,
      });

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

    try {
      const { account, connection, provider } = await this.adAccount(
        change.organizationId,
        change.adAccountId
      );

      if (payload.entityId && payload.level && payload.change) {
        // changed on the network since it was proposed: it was approved
        // for something that isn't there anymore
        const live = await provider.entity(
          connection.token,
          account,
          payload.level,
          payload.entityId
        );
        if (AdsService.drifted(live, payload.before)) {
          await this._adsRepository.moveChange(changeId, ['APPLYING'], {
            status: 'DRIFTED',
            error:
              'It was changed on the ad network after this was proposed, propose it again',
            result: JSON.stringify({ now: AdsService.snapshot(live) }),
          });
          return;
        }

        if (change.riskClass === 'ADDS_SPEND') {
          await this.checkLimit(change.organizationId, account, {
            ...(payload.change.status === 'ACTIVE'
              ? {
                  daily: live.dailyBudget?.amount,
                  lifetime: live.lifetimeBudget?.amount,
                }
              : {
                  daily: payload.change.dailyBudget,
                  lifetime: payload.change.lifetimeBudget,
                  increasePercent: AdsService.increase(live, payload.change),
                }),
          });
        }

        await provider.updateEntity(
          connection.token,
          account,
          payload.level,
          payload.entityId,
          payload.change
        );
        const after = await provider.entity(
          connection.token,
          account,
          payload.level,
          payload.entityId
        );

        await this.bumpVersion(account.id);
        await this._adsRepository.moveChange(changeId, ['APPLYING'], {
          status: 'APPLIED',
          appliedAt: new Date(),
          error: null,
          result: JSON.stringify({ after: AdsService.snapshot(after) }),
        });
        return;
      }

      let created: AdsCreated;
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
          return;
        }
        if (change.riskClass === 'ADDS_SPEND') {
          await this.checkLimit(
            change.organizationId,
            account,
            await this.adSetSpend(connection, account, provider, adSet)
          );
        }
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
            AdsService.budgetSpend(payload.boost.budget)
          );
        }
        if (!payload.source) {
          await fail('FAILED', 'The post is not published');
          return;
        }
        const { postId, ...boost } = payload.boost;
        created = await provider.boost(connection.token, account, {
          ...boost,
          source: payload.source,
        });
      } else if (payload.campaign) {
        if (payload.activate) {
          await this.checkLimit(
            change.organizationId,
            account,
            AdsService.budgetSpend(payload.campaign.budget)
          );
        }
        created = await provider.createCampaign(
          connection.token,
          account,
          payload.campaign
        );
      } else {
        await fail('FAILED', 'Nothing to apply');
        return;
      }

      // everything is created paused: turned on from the ad up, so nothing
      // runs before all of it is ready
      let error: string | null = null;
      if (payload.activate) {
        try {
          for (const level of ['AD', 'ADSET', 'CAMPAIGN'] as AdsLevel[]) {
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
        }
      }

      await this.bumpVersion(account.id);
      await this._adsRepository.moveChange(changeId, ['APPLYING'], {
        status: 'APPLIED',
        appliedAt: new Date(),
        error,
        result: JSON.stringify(created),
      });
    } catch (err) {
      if (err instanceof AdsTokenError) {
        const account = await this._adsRepository.getAdAccount(
          change.organizationId,
          change.adAccountId
        );
        if (account) {
          await this._adsRepository.markRefreshNeeded(account.connectionId);
        }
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

  // the workflow stopped following the change: one that was being applied
  // may have reached the network, one that was waiting never did
  async closeChange(changeId: string) {
    await this._adsRepository.moveChange(changeId, ['APPLYING'], {
      status: 'FAILED',
      error:
        'It could not be confirmed, check the ad account before trying again',
    });
    await this._adsRepository.moveChange(
      changeId,
      ['WAITING_FOR_POST', 'PROPOSED', 'APPROVED'],
      {
        status: 'FAILED',
        error: 'It could not be followed, please propose it again',
      }
    );
  }

  private async checkPost(change: {
    id: string;
    organizationId: string;
    postId: string | null;
    approvedAt: Date | null;
    action: string;
    adAccountId: string;
    payload: string;
  }): Promise<{ step: 'WAIT' | 'APPLY' | 'DONE'; waitMs?: number }> {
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
      const moved = await this._adsRepository.moveChange(
        change.id,
        ['WAITING_FOR_POST'],
        {
          status: change.approvedAt ? 'APPROVED' : 'PROPOSED',
          payload: JSON.stringify(payload),
        }
      );
      return moved && change.approvedAt
        ? { step: 'APPLY' }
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

  // Every change goes through here: checked against the spend limit, approved
  // right away when the policy allows it, then handed to its workflow.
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
    }
  ) {
    const limit =
      proposal.riskClass === 'ADDS_SPEND'
        ? await this.checkLimit(orgId, account, proposal.spend)
        : null;

    // the person's click in the app is the approval; an agent's change that
    // adds spend needs a person unless the spend limit lets agents apply
    const spendKnown =
      proposal.spend.daily !== undefined ||
      proposal.spend.lifetime !== undefined;
    const approved =
      proposal.riskClass === 'REDUCES_SPEND' ||
      proposal.riskClass === 'NO_SPEND' ||
      (!author.agent && author.admin) ||
      (author.agent &&
        proposal.riskClass === 'ADDS_SPEND' &&
        !!limit?.agentApply &&
        spendKnown);

    const change = await this._adsRepository.createChange({
      organizationId: orgId,
      adAccountId: account.id,
      provider: account.provider,
      action: proposal.action,
      riskClass: proposal.riskClass,
      payload: JSON.stringify(proposal.payload),
      summary: proposal.summary,
      checksum: AdsService.checksum(
        proposal.action,
        account.id,
        proposal.payload
      ),
      status: proposal.waitForPost
        ? 'WAITING_FOR_POST'
        : approved
        ? 'APPROVED'
        : 'PROPOSED',
      postId: proposal.postId,
      createdById: author.userId,
      createdByAgent: author.agent,
      agentName: author.agent ? author.agentName : undefined,
      reason: author.reason,
      ...(approved
        ? {
            approvedAt: new Date(),
            ...(!author.agent && author.userId
              ? { approvedById: author.userId }
              : {}),
          }
        : {}),
    });

    try {
      await this.wake(orgId, change.id);
    } catch (err) {
      await this._adsRepository.moveChange(change.id, AdsService.openStatuses, {
        status: 'FAILED',
        error: 'Could not be started, please try again',
      });
      throw new HttpException(
        'The change could not be started, please try again',
        503
      );
    }

    if (!approved) {
      await this._notificationService
        .inAppNotification(
          orgId,
          'An ad change is waiting for approval',
          `${
            author.agent
              ? author.agentName
                ? `The agent ${author.agentName}`
                : 'An agent'
              : 'A team member'
          } asked to: ${change.summary}. Approve or reject it in Ads.`,
          false
        )
        .catch(() => undefined);
    }

    return {
      ...change,
      approvalUrl: approved
        ? undefined
        : `${process.env.FRONTEND_URL}/ads?change=${change.id}`,
    };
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

  // throws when the spend is above the ad account's limit
  private async checkLimit(
    orgId: string,
    account: { id: string; currency: string },
    spend: AdsSpend
  ) {
    const limit = await this._adsRepository.getSpendLimit(orgId, account.id);
    if (!limit) {
      return null;
    }

    if (
      limit.maxDailyBudget !== null &&
      spend.daily !== undefined &&
      spend.daily > limit.maxDailyBudget
    ) {
      throw new HttpException(
        `The daily budget is above this ad account's limit of ${AdsService.money(
          limit.maxDailyBudget,
          account.currency
        )}`,
        400
      );
    }
    if (
      limit.maxLifetimeBudget !== null &&
      spend.lifetime !== undefined &&
      spend.lifetime > limit.maxLifetimeBudget
    ) {
      throw new HttpException(
        `The lifetime budget is above this ad account's limit of ${AdsService.money(
          limit.maxLifetimeBudget,
          account.currency
        )}`,
        400
      );
    }
    if (
      limit.maxIncreasePercent !== null &&
      spend.increasePercent !== undefined &&
      spend.increasePercent > limit.maxIncreasePercent
    ) {
      throw new HttpException(
        `A budget can be raised by at most ${limit.maxIncreasePercent}% at once on this ad account`,
        400
      );
    }

    return limit;
  }

  private checkLaunch(body: {
    budget: { type: string; amount: number };
    schedule: { startTime?: string; endTime?: string };
  }) {
    if (!(body.budget.amount > 0)) {
      throw new HttpException('Invalid budget', 400);
    }
    const { startTime, endTime } = body.schedule;
    if (
      (startTime && !dayjs(startTime).isValid()) ||
      (endTime && !dayjs(endTime).isValid())
    ) {
      throw new HttpException('Invalid date', 400);
    }
    if (body.budget.type === 'LIFETIME' && !endTime) {
      throw new HttpException('A lifetime budget needs an end date', 400);
    }
    if (endTime && dayjs(endTime).isBefore(dayjs())) {
      throw new HttpException('The end date has passed', 400);
    }
    if (startTime && endTime && !dayjs(endTime).isAfter(dayjs(startTime))) {
      throw new HttpException('The end date must be after the start', 400);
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
  private async bumpVersion(adAccountId: string) {
    await ioRedis.incr(`ads:version:${adAccountId}`);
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
        throw new HttpException(`This ${label} was already removed`, 400);
      }
      return;
    }

    if (!entity.delivery) {
      if (entity.status === status) {
        throw new HttpException(`It is already ${status.toLowerCase()}`, 400);
      }
      return;
    }

    const on = status === 'ACTIVE';
    if (entity.delivery.switch === null) {
      throw new HttpException(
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
          : `This ${label} can't be ${on ? 'turned on' : 'paused'} now`,
        400
      );
    }
    if ((entity.delivery.switch === 'ON') === on) {
      throw new HttpException(
        on && entity.delivery.reason === 'PARENT_OFF'
          ? `This ${label} is already on. It doesn't run because what it is in is off, turn that on instead`
          : `It is already ${on ? 'on' : 'paused'}`,
        400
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
      throw new HttpException('Only an applied change can be undone', 400);
    }
    let payload: AdsChangePayload = {};
    let result: { after?: unknown } = {};
    try {
      payload = JSON.parse(original.payload);
      result = JSON.parse(original.result || '{}');
    } catch (err) {}
    if (payload.entityId !== entity.id || !payload.change) {
      throw new HttpException('That change can not be undone here', 400);
    }
    if (!result.after || AdsService.drifted(entity, result.after)) {
      throw new HttpException(
        'It was changed again since, undoing it would overwrite that',
        409
      );
    }
    return 'Undo: ';
  }

  // what a change compares to tell whether the target moved
  static snapshot(entity: AdsEntity) {
    return {
      status: entity.status,
      ...(entity.dailyBudget ? { dailyBudget: entity.dailyBudget.amount } : {}),
      ...(entity.lifetimeBudget
        ? { lifetimeBudget: entity.lifetimeBudget.amount }
        : {}),
    };
  }

  // the target moved on the network since the change was proposed
  static drifted(entity: AdsEntity, before: unknown) {
    return (
      JSON.stringify(AdsService.snapshot(entity)) !== JSON.stringify(before)
    );
  }

  static increase(entity: AdsEntity, change: AdsEntityChange) {
    const before =
      change.dailyBudget !== undefined
        ? entity.dailyBudget?.amount
        : entity.lifetimeBudget?.amount;
    const after = change.dailyBudget ?? change.lifetimeBudget;
    if (!before || after === undefined || after <= before) {
      return undefined;
    }
    return Math.round(((after - before) / before) * 100);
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
      throw new HttpException('Only an admin can manage the ad accounts', 403);
    }
  }

  private checkEnabled(orgId: string) {
    if (!adsEnabledForOrganization(orgId)) {
      throw new HttpException('Not found', 404);
    }
  }

  private getProvider(identifier: string): AdsProviderAbstract {
    const provider = this._adsProviderManager.getProvider(identifier);
    if (!provider) {
      throw new HttpException('Ad network not available', 404);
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
      throw new HttpException('Invalid date range', 400);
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
      throw new HttpException('Connection not found', 404);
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
      throw new HttpException('Ad account not found', 404);
    }

    const { connection, provider } = await this.connection(
      orgId,
      account.connectionId
    );
    return { account, connection, provider };
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const saved = await ioRedis.get(key);
    if (saved) {
      return JSON.parse(saved);
    }

    const value = await load();
    await ioRedis.set(
      key,
      JSON.stringify(value),
      'EX',
      !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
        ? 1
        : AdsService.cacheSeconds
    );
    return value;
  }

  // the network's errors as answers the page can show; a refused token marks
  // the connection so the page asks to connect it again
  private async call<T>(fn: () => Promise<T>, connectionId?: string) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof AdsTokenError) {
        if (connectionId) {
          await this._adsRepository.markRefreshNeeded(connectionId);
        }
        throw new HttpException(
          'The connection to the ad network expired, please connect it again',
          409
        );
      }

      if (err instanceof AdsProviderError) {
        throw new HttpException(err.message, 400);
      }

      throw err;
    }
  }
}
