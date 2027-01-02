import { HttpException, Injectable } from '@nestjs/common';
import { Integration, Prisma } from '@prisma/client';
import { TemporalService } from 'nestjs-temporal-core';
import { ApplicationFailure, TypedSearchAttributes } from '@temporalio/common';
import dayjs from 'dayjs';
import { uniq } from 'lodash';
import {
  AutomationRepository,
  storableText,
} from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import {
  AutomationDto,
  AutomationMatch,
} from '@gitroom/nestjs-libraries/dtos/automations/automation.dto';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import {
  AutomationActionParams,
  AutomationActionType,
} from '@gitroom/nestjs-libraries/integrations/automation.decorator';
import {
  automationsEnabled,
  automationWebhooksEnabled,
} from '@gitroom/helpers/utils/automations.enabled';
import {
  AutomationEvent,
  AutomationWebhookRequest,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { timer } from '@gitroom/helpers/utils/timer';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';

export interface AutomationData {
  trigger: {
    match: AutomationMatch;
    keywords: string[];
    exclude: string[];
  };
  reply: string[];
  dm: string[];
}

// an organization can have this many automations
const MAX_AUTOMATIONS = 100;

// a person gets the same automation once a day at most, also when it runs on
// many posts, and an organization's automations a few times a month: a few
// accounts commenting everywhere can't drain the quota or make the channel
// look like spam
const ONE_RUN_PER_PERSON_HOURS = 24;
const RUNS_PER_PERSON_A_MONTH = 5;

// a channel of the account a webhook event is for
type ChannelOfAccount = {
  id: string;
  name: string;
  organizationId: string;
  providerIdentifier: string;
};

// a delivery holds many events of the same few accounts and posts: each
// lookup is made once per delivery
type DeliveryCache = <T>(key: string, load: () => Promise<T>) => Promise<T>;

const clean = (values?: string[]) =>
  (values || []).map((value) => (value || '').trim()).filter(Boolean);

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// the notifications are also sent by email as html
const plain = (value: string) => (value || '').replace(/[<>]/g, '');

@Injectable()
export class AutomationService {
  constructor(
    private _automationRepository: AutomationRepository,
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _notificationService: NotificationService,
    private _organizationService: OrganizationService,
    private _subscriptionService: SubscriptionService,
    private _temporalService: TemporalService
  ) {}

  // the platforms that can run automations on this instance
  getAutomationTypes() {
    return automationsEnabled()
      ? this._integrationManager.getAllAutomations()
      : [];
  }

  // the same without what only the dashboard and the engine need
  getPublicAutomationTypes() {
    return this.getAutomationTypes().map((type) => ({
      identifier: type.identifier,
      name: type.name.split('\n')[0],
      actions: type.actions.map((action) => ({
        type: action.type,
        title: action.title,
        description: action.description,
        maxLength: action.maxLength,
        linksClickable: action.linksClickable,
      })),
    }));
  }

  // the automation actions the permissions of a channel allow, a channel
  // connected before automations must be reconnected to get them
  channelActions(
    integration: Pick<Integration, 'scopes' | 'providerIdentifier'>
  ): AutomationActionType[] {
    const type = this.getAutomationTypes().find(
      (p) => p.identifier === integration.providerIdentifier
    );
    if (!type) {
      return [];
    }

    const granted = this._integrationService.getGrantedScopes(integration);
    return type.actions
      .filter((action) =>
        action.scopes.every((scope) => granted.includes(scope))
      )
      .map((action) => action.type);
  }

  parseData(data: string): AutomationData {
    let parsed: any = {};
    try {
      parsed = JSON.parse(data || '{}');
    } catch (err) {
      parsed = {};
    }

    return {
      trigger: {
        match: parsed?.trigger?.match || 'word',
        keywords: clean(parsed?.trigger?.keywords),
        exclude: clean(parsed?.trigger?.exclude),
      },
      reply: clean(parsed?.reply),
      dm: clean(parsed?.dm),
    };
  }

  async getAutomations(orgId: string) {
    const [automations, stats] = await Promise.all([
      this._automationRepository.getAutomations(orgId),
      this._automationRepository.runStats(
        orgId,
        dayjs().subtract(30, 'day').toDate()
      ),
    ]);

    return automations.map((automation) => {
      const count = (status: string) =>
        stats.find(
          (stat) =>
            stat.automationId === automation.id && stat.status === status
        )?._count?._all || 0;

      return {
        id: automation.id,
        name: automation.name,
        platform: automation.platform,
        activated: automation.activated,
        createdAt: automation.createdAt,
        channels: automation.channels,
        ...this.parseData(automation.data),
        // the last 30 days
        stats: {
          sent: count('SENT'),
          failed: count('FAILED'),
          skipped: count('SKIPPED'),
        },
      };
    });
  }

  async getAutomation(orgId: string, id: string) {
    const automation = await this._automationRepository.getAutomation(
      orgId,
      id
    );
    if (!automation) {
      throw new HttpException('Automation not found', 404);
    }

    return {
      id: automation.id,
      name: automation.name,
      platform: automation.platform,
      activated: automation.activated,
      channels: automation.channels,
      ...this.parseData(automation.data),
    };
  }

  async createOrUpdateAutomation(
    orgId: string,
    body: AutomationDto,
    id?: string
  ) {
    // only the webhooks are answered on this instance for now
    if (!automationsEnabled()) {
      throw new HttpException('Automations are not available yet', 403);
    }

    // the plan must include automations, an automation can still be edited
    // when this month's runs are used
    if (!(await this.hasAutomationsPlan(orgId))) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.AUTOMATIONS,
      });
    }

    // the posts an automation is attached to are of its platform, it can
    // never move to another one
    const existing = id
      ? await this._automationRepository.getAutomation(orgId, id)
      : null;
    if (id && !existing) {
      throw new HttpException('Automation not found', 404);
    }
    if (existing && existing.platform !== body.platform) {
      throw new HttpException(
        'The platform of an automation can not be changed',
        400
      );
    }

    if (
      !id &&
      (await this._automationRepository.countAutomations(orgId)) >=
        MAX_AUTOMATIONS
    ) {
      throw new HttpException(
        `An organization can have up to ${MAX_AUTOMATIONS} automations`,
        400
      );
    }

    const type = this.getAutomationTypes().find(
      (p) => p.identifier === body.platform
    );
    if (!type) {
      throw new HttpException(
        'This platform does not support automations',
        400
      );
    }

    // the database refuses a NUL character
    const name = storableText(body.name, 100).trim();
    if (!name) {
      throw new HttpException('Name is required', 400);
    }

    const data: AutomationData = {
      trigger: {
        match: body.trigger.match,
        keywords: clean(body.trigger.keywords),
        exclude: clean(body.trigger.exclude),
      },
      reply: clean(body.reply),
      dm: clean(body.dm),
    };
    const channels = [
      ...new Set(clean(body.channels).map((id) => storableText(id, 100))),
    ];

    if (data.trigger.match !== 'any' && !data.trigger.keywords.length) {
      throw new HttpException('Add at least one keyword', 400);
    }

    if (!data.reply.length && !data.dm.length) {
      throw new HttpException('Add a reply, a private message or both', 400);
    }

    for (const actionType of ['reply', 'dm'] as AutomationActionType[]) {
      const values = data[actionType];
      if (!values.length) {
        continue;
      }

      const action = type.actions.find((p) => p.type === actionType);
      if (!action) {
        throw new HttpException(
          `${type.name.split('\n')[0]} does not support ${
            actionType === 'dm' ? 'private messages' : 'replies'
          }`,
          400
        );
      }

      if (values.some((value) => value.length > action.maxLength)) {
        throw new HttpException(
          `${action.title} can have up to ${action.maxLength} characters`,
          400
        );
      }
    }

    // a channel deleted since, or of another organization, is left out
    const existingChannels = channels.length
      ? await this._automationRepository.existingIntegrationIds(
          orgId,
          body.platform,
          channels
        )
      : [];

    const saved = await this._automationRepository.createOrUpdateAutomation(
      orgId,
      {
        name,
        platform: body.platform,
        data: JSON.stringify(data),
        channels: existingChannels,
      },
      id,
      body.activated !== false
    );

    if (!saved) {
      throw new HttpException('Automation not found', 404);
    }

    this.subscribePlatformSoon(orgId, body.platform).catch(() => {});

    return saved;
  }

  // Only the passed fields of an existing automation change, and its status
  // with "activated": a pause alone saves nothing else, so it works without
  // the plan, like in the dashboard
  async changeAutomation(
    orgId: string,
    id: string,
    changes: Partial<AutomationDto>
  ) {
    const existing = await this.getAutomation(orgId, id);
    const { activated, ...fields } = changes;

    if (Object.values(fields).some((value) => value !== undefined)) {
      await this.createOrUpdateAutomation(
        orgId,
        {
          name: fields.name ?? existing.name,
          platform: existing.platform,
          trigger: fields.trigger
            ? { ...existing.trigger, ...fields.trigger }
            : existing.trigger,
          reply: fields.reply ?? existing.reply,
          dm: fields.dm ?? existing.dm,
          channels: fields.channels ?? existing.channels,
        },
        id
      );
    }

    if (activated !== undefined && activated !== existing.activated) {
      await this.changeActivation(orgId, id, activated);
    }

    return { id };
  }

  async changeActivation(orgId: string, id: string, status: boolean) {
    if (status && !automationsEnabled()) {
      throw new HttpException('Automations are not available yet', 403);
    }

    if (status && !(await this.hasAutomationsPlan(orgId))) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.AUTOMATIONS,
      });
    }

    const automation = await this._automationRepository.getAutomation(
      orgId,
      id
    );
    if (
      !automation ||
      !(await this._automationRepository.changeActivation(orgId, id, status))
    ) {
      throw new HttpException('Automation not found', 404);
    }

    if (status) {
      this.subscribePlatformSoon(orgId, automation.platform).catch(() => {});
    }

    return { id };
  }

  async deleteAutomation(orgId: string, id: string) {
    if (!(await this._automationRepository.deleteAutomation(orgId, id))) {
      throw new HttpException('Automation not found', 404);
    }

    return { id };
  }

  // the automation a post is saved with must be of the same organization and
  // of the post's platform
  async canAttach(orgId: string, automationId: string, platform: string) {
    if (!automationsEnabled()) {
      return false;
    }

    const automation = await this._automationRepository.getAutomation(
      orgId,
      automationId
    );
    return !!automation && automation.platform === platform;
  }

  async getPostRuns(orgId: string, postId: string) {
    const [runs, counts] = await Promise.all([
      this._automationRepository.getPostRuns(orgId, postId),
      this._automationRepository.countPostRuns(orgId, postId),
    ]);

    return {
      stats: counts.reduce(
        (all, current) => ({
          ...all,
          [current.status.toLowerCase()]: current._count._all,
        }),
        { queued: 0, sent: 0, failed: 0, skipped: 0 } as Record<string, number>
      ),
      runs,
    };
  }

  private async plan(orgId: string) {
    const org = await this._organizationService.getOrgByIdWithSubscription(
      orgId
    );
    const tier = org?.subscription?.subscriptionTier || 'FREE';
    return {
      subscription: org?.subscription,
      total: pricing[tier]?.automation_runs || 0,
    };
  }

  async hasAutomationsPlan(orgId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return true;
    }

    return (await this.plan(orgId)).total > 0;
  }

  // The people this month can still reach, Infinity without billing
  async runsQuota(orgId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return Infinity;
    }

    const { subscription, total } = await this.plan(orgId);
    if (!total || !subscription) {
      return 0;
    }

    const used = await this._automationRepository.countSentRuns(
      orgId,
      this._subscriptionService
        .currentPeriodStart(subscription.createdAt)
        .toDate()
    );

    return total - used;
  }

  // a burst of saves subscribes the channels once, a try that subscribed
  // nothing doesn't hold the next save back
  private async subscribePlatformSoon(orgId: string, platform: string) {
    const key = `automation_subscribe:${orgId}:${platform}`;
    if (!(await ioRedis.set(key, '1', 'EX', 600, 'NX'))) {
      return;
    }

    if (!(await this.subscribePlatform(orgId, platform))) {
      await ioRedis.del(key);
    }
  }

  // Without a subscription of the channel to the app, the platform sends no
  // webhook for it. Runs when an automation is created or turned on.
  async subscribePlatform(orgId: string, platform: string) {
    const integrations =
      await this._automationRepository.getIntegrationIdsByPlatform(
        orgId,
        platform
      );

    let subscribed = 0;
    for (const integration of integrations) {
      if (await this.subscribeIntegration(orgId, integration.id)) {
        subscribed++;
      }
    }
    return subscribed;
  }

  // Runs for the channels of an automation when it is created or turned on,
  // for a post's channel when the post is saved with an automation, and
  // daily for every channel with an automation (a reconnected channel, or
  // one the platform unsubscribed, gets it again)
  async subscribeIntegration(orgId: string, integrationId: string) {
    if (!automationsEnabled()) {
      return false;
    }

    const integration = await this._integrationService.getIntegrationById(
      orgId,
      integrationId
    );
    if (
      !integration ||
      integration.deletedAt ||
      integration.disabled ||
      integration.inBetweenSteps ||
      integration.refreshNeeded
    ) {
      return false;
    }

    // a channel connected before automations can't be subscribed, the
    // automations page and the composer ask to reconnect it
    if (!this.channelActions(integration).length) {
      return false;
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    if (
      !provider?.subscribeToAutomations ||
      !(await this._automationRepository.hasActiveAutomations(
        orgId,
        integration.providerIdentifier
      ))
    ) {
      return false;
    }

    try {
      await provider.subscribeToAutomations(integration);
      return true;
    } catch (err) {
      console.error(
        `[automations] could not subscribe ${integration.providerIdentifier} channel ${integration.id}:`,
        (err as Error)?.message
      );
      // without the subscription no comment of the channel arrives
      await this.notifyFailure(
        orgId,
        `subscribe_${integration.id}`,
        integration.name,
        'the platform did not accept the subscription to its comments, reconnect the channel to allow automations'
      ).catch(() => {});
      return false;
    }
  }

  matches(trigger: AutomationData['trigger'], text: string) {
    const comment = text.toLowerCase().replace(/\s+/g, ' ').trim();
    const keywords = trigger.keywords.map((p) =>
      p.toLowerCase().replace(/\s+/g, ' ')
    );

    if (trigger.exclude.some((word) => comment.includes(word.toLowerCase()))) {
      return false;
    }

    switch (trigger.match) {
      case 'any':
        return true;
      case 'contains':
        return keywords.some((keyword) => comment.includes(keyword));
      case 'exact':
        return keywords.some((keyword) => comment === keyword);
      case 'word':
      default:
        return keywords.some((keyword) =>
          new RegExp(
            `(^|[^\\p{L}\\p{N}])${escapeRegex(keyword)}($|[^\\p{L}\\p{N}])`,
            'u'
          ).test(comment)
        );
    }
  }

  // The providers a webhook route receives for: its own one first, then the
  // ones of its webhook group, the platform can send all of their
  // deliveries to a single callback. Hidden providers stay in, so both routes
  // of a group always take the same deliveries.
  private webhookProviders(platform: string) {
    const provider = this._integrationManager.getSocialIntegration(platform);
    if (!provider?.automationVerification) {
      return [];
    }

    if (!provider.automationWebhookGroup) {
      return [provider];
    }

    return [
      provider,
      ...this._integrationManager
        .getAllowedSocialsIntegrations()
        .map((p) => this._integrationManager.getSocialIntegration(p))
        .filter(
          (p) =>
            p !== provider &&
            !!p?.automationVerification &&
            p.automationWebhookGroup === provider.automationWebhookGroup
        ),
    ];
  }

  // the platform has an automations webhook at all, and automations are on
  receivesWebhooks(platform: string) {
    return (
      automationWebhooksEnabled() && this.webhookProviders(platform).length > 0
    );
  }

  // one line a minute at most, the route is open to anyone
  async logRejectedWebhook() {
    if (
      await ioRedis
        .set('automation_rejected_webhook', '1', 'EX', 60, 'NX')
        .catch(() => null)
    ) {
      console.error('[automations] rejected an unsigned webhook');
    }
  }

  // GET is the platform's subscription handshake, POST must be signed, by
  // the secret of any provider of the route
  async verifyWebhook(platform: string, request: AutomationWebhookRequest) {
    for (const provider of this.webhookProviders(platform)) {
      const verification = await provider.automationVerification!(request);
      if (verification !== false) {
        return verification;
      }
    }

    return false;
  }

  // the automation a comment triggers: the post's own one first, then one
  // that runs on every post of the post's channel
  private async findAutomation(
    integrations: ChannelOfAccount[],
    postIds: string[],
    text: string,
    once: DeliveryCache
  ) {
    const integrationIds = integrations.map((p) => p.id);
    const post = await once(
      `post:${integrationIds.join(',')}:${postIds.join(',')}`,
      () =>
        this._automationRepository.getPostByReleaseIds(integrationIds, postIds)
    );

    if (post?.automationId) {
      const integration = integrations.find((p) => p.id === post.integrationId);
      const automation =
        integration &&
        (await once(
          `automation:${post.organizationId}:${post.automationId}:${integration.providerIdentifier}`,
          () =>
            this._automationRepository.getActiveAutomation(
              post.organizationId,
              post.automationId!,
              integration.providerIdentifier
            )
        ));
      return automation &&
        this.matches(this.parseData(automation.data).trigger, text)
        ? { post, integration, automation }
        : undefined;
    }

    const candidates = post
      ? integrations.filter((p) => p.id === post.integrationId)
      : integrations;
    const candidateIds = candidates.map((p) => p.id);
    const automations = await once(`channel:${candidateIds.join(',')}`, () =>
      this._automationRepository.getChannelAutomations(
        candidateIds,
        uniq(candidates.map((p) => p.providerIdentifier))
      )
    );

    for (const integration of candidates) {
      const automation = automations.find(
        (p) =>
          p.organizationId === integration.organizationId &&
          p.platform === integration.providerIdentifier &&
          p.channels.includes(integration.id) &&
          this.matches(this.parseData(p.data).trigger, text)
      );
      if (automation) {
        return { post, integration, automation };
      }
    }

    return undefined;
  }

  // The webhook intake: answers fast, only finds the comments that trigger an
  // automation and queues them on their channel. Throws when a run could not
  // be queued, the platform then delivers the events again.
  async processWebhook(platform: string, payload: any) {
    if (!automationWebhooksEnabled()) {
      return { received: true };
    }

    // the route's own provider reads the delivery, the channels of every
    // provider of the route can be the account it is for. A hidden provider
    // has no automations, its channels never take a comment from another one.
    const providers = this.webhookProviders(platform);
    const platforms = providers.map((p) => p.identifier);
    const channelPlatforms = platforms.filter(
      (p) => !this._integrationManager.isHiddenProvider(p)
    );
    const events = providers[0]?.automationEvents?.(payload) || [];

    const cache = new Map<string, Promise<unknown>>();
    const once: DeliveryCache = (key, load) => {
      if (!cache.has(key)) {
        cache.set(key, load());
      }
      return cache.get(key) as ReturnType<typeof load>;
    };

    // one event that fails never stops the others of the delivery (other
    // organizations' comments), the request fails at the end so the platform
    // delivers it again, and the ones already queued are skipped then
    let failed: unknown;
    for (const event of events) {
      try {
        await this.processEvent(platforms, channelPlatforms, event, once);
      } catch (err) {
        // an event the database refuses would fail every delivery again,
        // only a failure of the infrastructure is worth one more delivery
        if (this.isPermanentFailure(err)) {
          console.error(
            '[automations] dropped an event the database refused:',
            (err as Error)?.message
          );
          continue;
        }
        failed = err;
      }
    }

    if (failed) {
      throw failed;
    }

    return { received: true };
  }

  // the channels of the account a comment can start an automation on: none
  // when no organization of the account has a live automation on the
  // platforms, which is where most comments of a delivery stop. The count can
  // only be too wide, findAutomation makes the exact match.
  private async channelsOfAccount(platforms: string[], accountId: string) {
    const integrations =
      await this._automationRepository.getIntegrationsByInternalId(
        platforms,
        accountId
      );
    if (!integrations.length) {
      return [];
    }

    const live = await this._automationRepository.countLiveAutomations(
      uniq(integrations.map((p) => p.organizationId)),
      uniq(integrations.map((p) => p.providerIdentifier))
    );

    return live ? integrations : [];
  }

  private async processEvent(
    platforms: string[],
    channelPlatforms: string[],
    event: AutomationEvent,
    once: DeliveryCache
  ) {
    if (!event.senderId) {
      return;
    }

    if (event.type === 'message') {
      if (event.text.trim().toLowerCase() === 'stop') {
        // Facebook gives a person another id in messages than in comments:
        // the comment ids that got a message under this one are opted out
        // too, the run log they come from is deleted after 90 days. The
        // account can be connected with every provider of the route.
        for (const platform of platforms) {
          const senderIds =
            await this._automationRepository.senderIdsOfRecipient(
              platform,
              event.accountId,
              event.senderId
            );
          for (const senderId of [event.senderId, ...senderIds]) {
            await this._automationRepository.optOut(
              platform,
              event.accountId,
              senderId
            );
          }
        }
      }
      return;
    }

    // only the webhooks are answered: a STOP is still kept, a comment starts
    // nothing and counts for nobody's limits
    if (!automationsEnabled()) {
      return;
    }

    const integrations = await once(`channels:${event.accountId}`, () =>
      this.channelsOfAccount(channelPlatforms, event.accountId)
    );
    if (!integrations.length) {
      return;
    }

    const match = await this.findAutomation(
      integrations,
      event.postIds,
      event.text,
      once
    );
    if (!match) {
      return;
    }

    // an organization without runs left gets nothing queued, and is told
    // once a day why its automations went quiet
    const orgId = match.automation.organizationId;
    if ((await once(`quota:${orgId}`, () => this.runsQuota(orgId))) <= 0) {
      this.notifyFailure(
        orgId,
        `quota_${orgId}`,
        match.integration.name,
        'all the automation runs of this month were used, upgrade the subscription to reach more people'
      ).catch(() => {});
      return;
    }

    if (
      (await this._automationRepository.countSenderRuns(
        match.automation.organizationId,
        event.senderId,
        dayjs().subtract(30, 'day').toDate()
      )) >= RUNS_PER_PERSON_A_MONTH
    ) {
      return;
    }

    // once a day per person and automation, the lock makes two deliveries
    // at the same moment count as one
    const lock = `automation_person:${match.automation.id}:${event.senderId}`;
    if (
      (await this._automationRepository.hasRecentRun(
        match.automation.id,
        event.senderId,
        dayjs().subtract(ONE_RUN_PER_PERSON_HOURS, 'hour').toDate()
      )) ||
      !(await ioRedis.set(
        lock,
        '1',
        'EX',
        ONE_RUN_PER_PERSON_HOURS * 3600,
        'NX'
      ))
    ) {
      return;
    }

    let runId: string | null = null;
    try {
      runId = await this._automationRepository.createRun({
        organizationId: match.automation.organizationId,
        automationId: match.automation.id,
        integrationId: match.integration.id,
        platform: match.integration.providerIdentifier,
        accountId: event.accountId,
        postId: match.post?.id,
        releaseId: match.post?.releaseId || event.postIds[0],
        eventId: event.commentId,
        senderId: event.senderId,
        senderName: event.senderName,
        text: event.text,
      });

      // a redelivery, or the person already got this automation on this post
      if (!runId) {
        await ioRedis.del(lock);
        return;
      }

      await this.wakeChannel(
        match.integration.providerIdentifier,
        match.integration.id,
        match.automation.organizationId
      );
    } catch (err) {
      // the platform delivers it again when the request fails, the run must
      // not stay behind as already processed
      if (runId) {
        await this._automationRepository.deleteRun(runId).catch(() => {});
      }
      await ioRedis.del(lock).catch(() => {});
      throw err;
    }
  }

  // only what the database refuses for this event itself, a connection or
  // pool problem is worth another delivery
  private isPermanentFailure(err: any) {
    return (
      err instanceof Prisma.PrismaClientValidationError ||
      (err instanceof Prisma.PrismaClientKnownRequestError &&
        [
          'P2000',
          'P2006',
          'P2007',
          'P2011',
          'P2019',
          'P2020',
          'P2023',
        ].includes(err.code))
    );
  }

  // the channel's workflow takes its queued runs from the database, the
  // signal only wakes it up
  private async wakeChannel(
    platform: string,
    integrationId: string,
    orgId: string
  ) {
    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new Error('Temporal is not connected');
    }

    await client.workflow.signalWithStart('automationWorkflow', {
      workflowId: `automation_${integrationId}`,
      taskQueue: 'main',
      workflowIdConflictPolicy: 'USE_EXISTING',
      signal: 'newAutomationRun',
      signalArgs: [],
      args: [
        {
          organizationId: orgId,
          integrationId,
          taskQueue: platform.split('-')[0],
        },
      ],
      typedSearchAttributes: new TypedSearchAttributes([
        {
          key: organizationId,
          value: orgId,
        },
      ]),
    });
  }

  // the oldest waiting run of a channel
  nextRun(integrationId: string) {
    return this._automationRepository.nextRun(integrationId);
  }

  private actionOf(platform: string, type: AutomationActionType) {
    return this._integrationManager
      .getAllAutomations()
      .find((p) => p.identifier === platform)
      ?.actions.find((p) => p.type === type) as
      | (AutomationActionParams & { methodName: string })
      | undefined;
  }

  private pick(values: string[]) {
    return values[Math.floor(Math.random() * values.length)];
  }

  // the platform's own explanation of a failure, when it gave one. Anything
  // else (a timeout, the database) stays out of what the user sees.
  private failureReason(err: any) {
    if (!(err instanceof ApplicationFailure) && !err?.type) {
      return 'The platform could not be reached, the next comment is tried again';
    }

    let reason = err?.message || '';
    try {
      const json = JSON.parse(err?.details?.[0]?.json || '{}');
      reason = json?.error?.message || json?.message || reason;
    } catch (e) {
      /** not json **/
    }

    // the platform can repeat the token it was sent in its error, the reason
    // is shown to the team and sent by email
    return (
      String(reason || 'Unknown error')
        .replace(/[A-Za-z0-9_\-|.]{30,}/g, '[hidden]')
        .slice(0, 400) || 'Unknown error'
    );
  }

  // one notification a day for the same problem, a failing channel fails
  // every run
  private async notifyFailure(
    orgId: string,
    key: string,
    name: string,
    reason: string
  ) {
    if (
      !(await ioRedis.set(`automation_failure:${key}`, '1', 'EX', 86400, 'NX'))
    ) {
      return;
    }

    await this._notificationService.inAppNotification(
      orgId,
      `An automation failed on ${plain(storableText(name, 200))}`,
      `An automation failed on ${plain(storableText(name, 200))}: ${plain(
        storableText(reason, 500)
      )}`,
      true,
      true,
      'fail'
    );
  }

  // Runs one queued run, called by the channel's workflow. The actions that
  // already went through are never sent twice. It never refreshes or flags
  // the channel: what a commenter does (deleting the comment) can make the
  // platform answer with an error that looks like a token error, and an
  // automation must never be a way to disconnect someone's channel.
  async runAutomation(runId: string) {
    const run = await this._automationRepository.getRun(runId);
    if (!run || run.status !== 'QUEUED') {
      return;
    }

    const skip = (reason: string) =>
      this._automationRepository.updateRun(runId, {
        status: 'SKIPPED',
        reason,
      });

    if (!automationsEnabled()) {
      return skip('Automations are turned off');
    }

    if (!run.automation.activated || run.automation.deletedAt) {
      return skip('The automation was turned off');
    }

    if (
      run.postId &&
      !(await this._automationRepository.isPostActive(run.postId))
    ) {
      return skip('The post was deleted');
    }

    const integration = await this._integrationService.getIntegrationById(
      run.organizationId,
      run.integrationId
    );
    if (!integration || integration.deletedAt || integration.disabled) {
      return skip('The channel was deleted or disabled');
    }

    if (integration.refreshNeeded || integration.inBetweenSteps) {
      return this._automationRepository.updateRun(runId, {
        status: 'FAILED',
        reason: 'The channel must be reconnected',
      });
    }

    const data = this.parseData(run.automation.data);
    // only the actions the channel's permissions allow
    const allowed = this.channelActions(integration);
    const reply =
      data.reply.length && allowed.includes('reply')
        ? this.actionOf(integration.providerIdentifier, 'reply')
        : undefined;
    // a person that answered STOP gets no more private messages, the public
    // reply is not a message to them. The STOP can have come in for another
    // provider of the account's webhook group.
    const wantsDm = !!data.dm.length && allowed.includes('dm');
    const optOutPlatforms = uniq([
      run.platform,
      ...this.webhookProviders(run.platform).map((p) => p.identifier),
    ]);
    const optedOut =
      wantsDm &&
      !!(await this._automationRepository.isOptedOut(
        optOutPlatforms,
        run.accountId,
        [
          run.senderId,
          ...(await this._automationRepository.recipientIds(
            optOutPlatforms,
            run.accountId,
            run.senderId
          )),
        ]
      ));
    const dm =
      wantsDm && !optedOut
        ? this.actionOf(integration.providerIdentifier, 'dm')
        : undefined;

    // an action of the automation the channel can't run, the user expects it
    if (
      (data.reply.length && !allowed.includes('reply')) ||
      (data.dm.length && !allowed.includes('dm'))
    ) {
      await this.notifyFailure(
        run.organizationId,
        `permissions_${run.integrationId}`,
        integration.name,
        'the channel is missing the permissions of this automation, reconnect it to allow replies and private messages'
      );
    }

    // nothing left to send: a retry after everything went through, a person
    // that only had a private message coming and answered STOP, or a channel
    // without the permissions
    if ((!reply || run.replyId) && (!dm || run.messageId)) {
      if (run.replyId || run.messageId) {
        return this._automationRepository.updateRun(runId, {
          status: 'SENT',
          reason: null,
        });
      }

      if (optedOut) {
        return skip('The person asked to stop automated messages');
      }

      return skip('The channel must be reconnected to allow this automation');
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    ) as any;
    const comment = {
      id: run.eventId,
      postId: run.releaseId,
      senderId: run.senderId,
    };

    // only the first action of a run uses the quota
    if (
      !run.replyId &&
      !run.messageId &&
      (await this.runsQuota(run.organizationId)) <= 0
    ) {
      await this.notifyFailure(
        run.organizationId,
        `quota_${run.organizationId}`,
        integration.name,
        'all the automation runs of this month were used, upgrade the subscription to reach more people'
      );
      return skip('All the automation runs of this month were used');
    }

    // a forged or replayed webhook, or a comment deleted since, is never
    // answered: the platform confirms it with the channel's own token
    if (
      !run.replyId &&
      !run.messageId &&
      provider.automationCommentExists &&
      !(await provider.automationCommentExists(integration, comment))
    ) {
      return skip('The comment was deleted or could not be confirmed');
    }

    try {
      if (reply && !run.replyId) {
        const { id } = await provider[reply.methodName](
          integration,
          comment,
          this.pick(data.reply)
        );
        // the reply went out: a failure to store it must not make the
        // activity retry and send it again
        await this.storeSent(runId, {
          replyId: String(id || 'sent'),
        });
      }

      if (dm && !run.messageId) {
        const { id, recipientId } = await provider[dm.methodName](
          integration,
          comment,
          this.pick(data.dm)
        );
        await this.storeSent(runId, {
          messageId: String(id || 'sent'),
          ...(recipientId ? { recipientId: String(recipientId) } : {}),
        });
      }

      await this.storeSent(runId, {
        status: 'SENT',
        reason: null,
      });
    } catch (err) {
      const reason =
        (err as ApplicationFailure)?.type === 'refresh_token'
          ? `The platform refused the request (${this.failureReason(
              err
            )}). If this keeps happening, reconnect the channel`
          : this.failureReason(err);
      await this._automationRepository.updateRun(runId, {
        status: 'FAILED',
        reason: reason.slice(0, 500),
      });
      await this.notifyFailure(
        run.organizationId,
        `${run.integrationId}_${(err as ApplicationFailure)?.type || 'other'}`,
        integration.name,
        reason
      );
    }
  }

  // what went out is stored with a few tries, a send is never repeated
  // because the database could not be reached for a moment
  private async storeSent(
    runId: string,
    data: Parameters<AutomationRepository['updateRun']>[1]
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this._automationRepository.updateRun(runId, data);
        return;
      } catch (err) {
        if (attempt === 2) {
          console.error(
            `[automations] could not store what run ${runId} sent:`,
            (err as Error)?.message
          );
          return;
        }
        await timer(1000);
      }
    }
  }

  // a run that could not run at all
  async failRun(runId: string, reason: string) {
    const run = await this._automationRepository.getRun(runId);
    if (!run || run.status !== 'QUEUED') {
      return;
    }

    await this._automationRepository.updateRun(runId, {
      status: 'FAILED',
      reason,
    });
  }

  // Daily: the run log is kept for 90 days, and a run a failed or
  // terminated workflow left queued is closed. One step that fails never
  // stops the other.
  async cleanupRuns() {
    await this._automationRepository.failStuckRuns().catch((err) => {
      console.error('[automations] could not close stuck runs:', err?.message);
    });

    try {
      while ((await this._automationRepository.deleteOldRuns()) > 0) {
        await timer(1000);
      }
    } catch (err) {
      console.error(
        '[automations] could not delete old runs:',
        (err as Error)?.message
      );
    }
  }

  // Daily, one page of automations at a time: the channels with an
  // automation are subscribed again (Meta drops the subscription of an
  // account after an hour of failed deliveries). Returns the next page.
  async resubscribePage(cursor?: string) {
    if (!automationsEnabled()) {
      return null;
    }

    const page = await this._automationRepository.getActiveAutomationPlatforms(
      cursor
    );
    const day = new Date().toISOString().slice(0, 10);
    for (const automation of page) {
      // once a day for each organization and platform
      if (
        !(await ioRedis
          .set(
            `automation_resubscribe:${day}:${automation.organizationId}:${automation.platform}`,
            '1',
            'EX',
            86400,
            'NX'
          )
          .catch(() => 'OK'))
      ) {
        continue;
      }

      await this.subscribePlatform(
        automation.organizationId,
        automation.platform
      ).catch(() => {});
    }

    return page.length ? page[page.length - 1].id : null;
  }

  async cleanup() {
    await this.cleanupRuns();
    let cursor: string | null | undefined;
    do {
      cursor = await this.resubscribePage(cursor || undefined);
    } while (cursor);
  }
}
