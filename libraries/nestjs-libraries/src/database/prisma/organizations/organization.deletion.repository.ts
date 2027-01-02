import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { Integration, Prisma } from '@prisma/client';
import {
  DELETED_DATE,
  makeDeleted,
} from '@gitroom/nestjs-libraries/services/make.is';

const dates = { createdAt: DELETED_DATE, updatedAt: DELETED_DATE };
const mastraDates = {
  ...dates,
  createdAtZ: null as Date | null,
  updatedAtZ: null as Date | null,
};

// No row is removed: the ids, the links between the rows, deletedAt, the hashed
// ids of the channels and the used lifetime codes stay
@Injectable()
export class OrganizationDeletionRepository {
  constructor(
    private _organization: PrismaRepository<'organization'>,
    private _integration: PrismaRepository<'integration'>,
    private _post: PrismaRepository<'post'>,
    private _media: PrismaRepository<'media'>,
    private _errors: PrismaRepository<'errors'>,
    private _notifications: PrismaRepository<'notifications'>,
    private _automation: PrismaRepository<'automation'>,
    private _automationRun: PrismaRepository<'automationRun'>,
    private _threads: PrismaRepository<'mastra_threads'>,
    private _messages: PrismaRepository<'mastra_messages'>,
    private _resources: PrismaRepository<'mastra_resources'>,
    private _snapshots: PrismaRepository<'mastra_workflow_snapshot'>,
    private _comments: PrismaRepository<'comments'>,
    private _tags: PrismaRepository<'tags'>,
    private _tagsPosts: PrismaRepository<'tagsPosts'>,
    private _plugs: PrismaRepository<'plugs'>,
    private _exisingPlugData: PrismaRepository<'exisingPlugData'>,
    private _webhooks: PrismaRepository<'webhooks'>,
    private _autoPost: PrismaRepository<'autoPost'>,
    private _sets: PrismaRepository<'sets'>,
    private _signatures: PrismaRepository<'signatures'>,
    private _thirdParty: PrismaRepository<'thirdParty'>,
    private _customer: PrismaRepository<'customer'>,
    private _credits: PrismaRepository<'credits'>,
    private _clipping: PrismaRepository<'clipping'>,
    private _clippingClip: PrismaRepository<'clippingClip'>,
    private _gitHub: PrismaRepository<'gitHub'>,
    private _subscription: PrismaRepository<'subscription'>,
    private _oauthApp: PrismaRepository<'oAuthApp'>,
    private _oauthAuth: PrismaRepository<'oAuthAuthorization'>,
    private _oauthSelfHosted: PrismaRepository<'oAuthSelfHostedAuthorization'>,
    private _userOrg: PrismaRepository<'userOrganization'>,
    private _transaction: PrismaTransaction
  ) {}

  async isDeleted(org: string) {
    return !!(await this._organization.model.organization.findFirst({
      where: { id: org, deletedAt: { not: null } },
      select: { id: true },
    }));
  }

  getRecurringPosts(org: string) {
    return this._post.model.post.findMany({
      where: { organizationId: org, intervalInDays: { not: null } },
      select: { id: true },
    });
  }

  getErrors(org: string, cursor?: string) {
    return this._errors.model.errors.findMany({
      where: { organizationId: org, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      select: { id: true, body: true },
      take: 1000,
    });
  }

  async overwriteErrors(org: string) {
    const errors = await this._errors.model.errors.findMany({
      where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
      select: { id: true },
      take: 1000,
    });
    if (!errors.length) {
      return 0;
    }

    const { count } = await this._errors.model.errors.updateMany({
      where: { id: { in: errors.map((p) => p.id) } },
      data: {
        message: makeDeleted(),
        platform: makeDeleted(),
        body: '{}',
        ...dates,
      },
    });
    return count;
  }

  async overwriteNotifications(org: string) {
    const notifications =
      await this._notifications.model.notifications.findMany({
        where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
        // in the order of the index, it reads the whole table otherwise
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        take: 1000,
      });
    if (!notifications.length) {
      return 0;
    }

    const { count } = await this._notifications.model.notifications.updateMany({
      where: { id: { in: notifications.map((p) => p.id) } },
      data: {
        content: makeDeleted(),
        link: null,
        ...dates,
      },
    });
    return count;
  }

  async overwriteAutomationRuns(org: string) {
    const runs = await this._automationRun.model.automationRun.findMany({
      where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
      select: { id: true },
      take: 100,
    });

    await this._transaction.model.$transaction(
      runs.map(({ id }) =>
        this._automationRun.model.automationRun.update({
          where: { id },
          data: {
            platform: makeDeleted(),
            accountId: makeDeleted(),
            postId: null,
            releaseId: makeDeleted(),
            eventId: makeDeleted(),
            senderId: makeDeleted(),
            senderName: null,
            text: makeDeleted(),
            status: 'SKIPPED',
            reason: null,
            replyId: null,
            messageId: null,
            recipientId: null,
            ...dates,
          },
          select: { id: true },
        })
      )
    );
    return runs.length;
  }

  async overwriteChats(org: string) {
    const threads = await this._threads.model.mastra_threads.findMany({
      where: { resourceId: org, createdAt: { gt: DELETED_DATE } },
      select: { id: true },
      take: 50,
    });
    if (!threads.length) {
      return 0;
    }

    const ids = threads.map((p) => p.id);
    await this._messages.model.mastra_messages.updateMany({
      where: { thread_id: { in: ids } },
      data: {
        content: makeDeleted(),
        role: makeDeleted(),
        type: makeDeleted(),
        createdAt: DELETED_DATE,
        createdAtZ: null,
      },
    });
    const { count } = await this._threads.model.mastra_threads.updateMany({
      where: { id: { in: ids } },
      data: { title: makeDeleted(), metadata: null, ...mastraDates },
    });
    return count;
  }

  async overwritePosts(org: string) {
    const posts = await this._post.model.post.findMany({
      where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
      select: { id: true },
      take: 500,
    });
    if (!posts.length) {
      return 0;
    }

    const { count } = await this._post.model.post.updateMany({
      where: { id: { in: posts.map((p) => p.id) } },
      data: {
        state: 'DRAFT',
        publishDate: DELETED_DATE,
        content: makeDeleted(),
        delay: 0,
        group: makeDeleted(),
        batchId: null,
        title: null,
        description: null,
        releaseId: null,
        releaseURL: null,
        publishedAt: null,
        automationId: null,
        settings: '{}',
        image: '[]',
        approvedSubmitForOrder: 'NO',
        creationMethod: 'UNKNOWN',
        intervalInDays: null,
        error: null,
        note: null,
        ...dates,
      },
    });
    return count;
  }

  async overwriteMedia(org: string) {
    const media = await this._media.model.media.findMany({
      where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
      take: 500,
    });
    if (!media.length) {
      return 0;
    }

    const { count } = await this._media.model.media.updateMany({
      where: { id: { in: media.map((p) => p.id) } },
      data: {
        name: makeDeleted(),
        originalName: null,
        path: makeDeleted(),
        fileSize: 0,
        type: makeDeleted(),
        thumbnail: null,
        alt: null,
        thumbnailTimestamp: null,
        status: makeDeleted(),
        processingError: null,
        ...dates,
      },
    });
    return count;
  }

  async overwriteClippings(org: string) {
    await this._clippingClip.model.clippingClip.updateMany({
      where: { clipping: { organizationId: org } },
      data: {
        title: makeDeleted(),
        content: makeDeleted(),
        start: 0,
        end: 0,
        trimStart: null,
        status: makeDeleted(),
        error: null,
        mediaId: null,
        path: null,
        thumbnail: null,
        draftedAt: null,
        ...dates,
      },
    });
    await this._clipping.model.clipping.updateMany({
      where: { organizationId: org },
      data: {
        url: makeDeleted(),
        status: makeDeleted(),
        error: null,
        title: null,
        thumbnail: null,
        duration: null,
        maxClips: 0,
        fit: makeDeleted(),
        integrations: '[]',
        creditsId: null,
        ...dates,
      },
    });
  }

  async overwriteSettings(org: string) {
    const where = { organizationId: org };

    // the older comments carry the organization of who wrote them
    await this._comments.model.comments.updateMany({
      where: { post: where },
      data: {
        content: makeDeleted(),
        displayName: null,
        anchorStart: null,
        anchorEnd: null,
        anchorQuote: null,
        resolvedAt: null,
        ...dates,
      },
    });
    await this._tagsPosts.model.tagsPosts.updateMany({
      where: { tag: { orgId: org } },
      data: dates,
    });
    await this._tags.model.tags.updateMany({
      where: { orgId: org },
      data: { name: makeDeleted(), color: makeDeleted(), ...dates },
    });
    await this._automation.model.automation.updateMany({
      where,
      data: {
        name: makeDeleted(),
        platform: makeDeleted(),
        data: '{}',
        channels: [],
        activated: false,
        ...dates,
      },
    });
    await this._webhooks.model.webhooks.updateMany({
      where,
      data: { name: makeDeleted(), url: makeDeleted(), ...dates },
    });
    await this._autoPost.model.autoPost.updateMany({
      where,
      data: {
        title: makeDeleted(),
        content: null,
        onSlot: false,
        syncLast: false,
        url: makeDeleted(),
        lastUrl: makeDeleted(),
        active: false,
        addPicture: false,
        generateContent: false,
        integrations: '[]',
        ...dates,
      },
    });
    await this._sets.model.sets.updateMany({
      where,
      data: { name: makeDeleted(), content: '{}', ...dates },
    });
    await this._signatures.model.signatures.updateMany({
      where,
      data: { content: makeDeleted(), autoAdd: false, ...dates },
    });
    await this._credits.model.credits.updateMany({
      where,
      data: {
        credits: 0,
        type: makeDeleted(),
        mediaId: null,
        source: null,
        ...dates,
      },
    });
    await this._gitHub.model.gitHub.updateMany({
      where,
      data: {
        login: null,
        name: null,
        token: makeDeleted(),
        jobId: null,
        ...dates,
      },
    });
    await this._subscription.model.subscription.updateMany({
      where,
      data: {
        subscriptionTier: 'STANDARD',
        provider: makeDeleted(),
        identifier: null,
        cancelAt: null,
        period: 'MONTHLY',
        totalChannels: 0,
        isLifetime: false,
        ...dates,
      },
    });
    await this._resources.model.mastra_resources.updateMany({
      where: { id: org },
      data: { workingMemory: null, metadata: Prisma.DbNull, ...mastraDates },
    });

    // also the authorizations other organizations gave to its apps
    await this._oauthAuth.model.oAuthAuthorization.updateMany({
      where: { OR: [where, { oauthApp: where }] },
      data: {
        accessToken: null,
        authorizationCode: null,
        codeExpiresAt: null,
        codeChallenge: null,
        codeChallengeMethod: null,
        redirectUri: null,
        platform: null,
        revokedAt: new Date(),
        ...dates,
      },
    });
    await this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.updateMany({
      where: { oauthApp: where },
      data: {
        mcpUrl: makeDeleted(),
        apiKey: makeDeleted(),
        email: null,
        // the ones without a token are removed after a while
        accessToken: makeDeleted(),
        authorizationCode: null,
        codeExpiresAt: null,
        codeChallenge: null,
        codeChallengeMethod: null,
        redirectUri: null,
        revokedAt: new Date(),
        ...dates,
      },
    });
  }

  // The rows with a text that has to stay unique
  async overwriteUniqueSettings(org: string) {
    const where = { organizationId: org };
    const select = { id: true };

    const plugs = await this._plugs.model.plugs.findMany({ where, select });
    const plugData = await this._exisingPlugData.model.exisingPlugData.findMany(
      { where: { integration: where }, select }
    );
    const thirdParties = await this._thirdParty.model.thirdParty.findMany({
      where,
      select,
    });
    const customers = await this._customer.model.customer.findMany({
      where: { orgId: org },
      select,
    });
    const apps = await this._oauthApp.model.oAuthApp.findMany({
      where,
      select,
    });
    const snapshots =
      await this._snapshots.model.mastra_workflow_snapshot.findMany({
        where: { resourceId: org },
        select: { workflow_name: true, run_id: true },
      });

    await this._transaction.model.$transaction([
      ...snapshots.map((workflow_name_run_id) =>
        this._snapshots.model.mastra_workflow_snapshot.update({
          where: { workflow_name_run_id },
          data: {
            workflow_name: makeDeleted(),
            snapshot: '{}',
            ...mastraDates,
          },
          select: { run_id: true },
        })
      ),
      ...plugs.map(({ id }) =>
        this._plugs.model.plugs.update({
          where: { id },
          data: { plugFunction: makeDeleted(), data: '[]', activated: false },
          select,
        })
      ),
      ...plugData.map(({ id }) =>
        this._exisingPlugData.model.exisingPlugData.update({
          where: { id },
          data: { methodName: makeDeleted(), value: makeDeleted() },
          select,
        })
      ),
      ...thirdParties.map(({ id }) =>
        this._thirdParty.model.thirdParty.update({
          where: { id },
          data: {
            identifier: makeDeleted(),
            name: makeDeleted(),
            internalId: makeDeleted(),
            apiKey: makeDeleted(),
            ...dates,
          },
          select,
        })
      ),
      ...customers.map(({ id }) =>
        this._customer.model.customer.update({
          where: { id },
          data: { name: makeDeleted(), ...dates },
          select,
        })
      ),
      ...apps.map(({ id }) =>
        this._oauthApp.model.oAuthApp.update({
          where: { id },
          data: {
            name: makeDeleted(),
            description: null,
            pictureId: null,
            redirectUrl: makeDeleted(),
            redirectUris: null,
            clientId: makeDeleted(),
            clientSecret: null,
            // the unused dynamic ones are removed after a while
            dynamic: false,
            tokenEndpointAuthMethod: null,
            ...dates,
          },
          select,
        })
      ),
    ]);
  }

  getChannels(org: string) {
    return this._integration.model.integration.findMany({
      where: { organizationId: org, createdAt: { gt: DELETED_DATE } },
      select: { id: true, internalId: true },
      take: 100,
    });
  }

  // The hashed rootInternalId stays, it stops a trial from connecting the
  // channel again. The hashed internalId too, an admin purge finds the STOPs of
  // the page by it
  overwriteChannels(
    channels: Pick<Integration, 'id' | 'internalId'>[],
    writes: Prisma.PrismaPromise<unknown>[]
  ) {
    return this._transaction.model.$transaction([
      ...writes,
      ...channels.map(({ id, internalId }) =>
        this._integration.model.integration.update({
          where: { id },
          data: {
            ...(/^[0-9a-f]{32}$/.test(internalId)
              ? {}
              : { internalId: makeDeleted() }),
            name: makeDeleted(),
            customName: null,
            picture: null,
            providerIdentifier: makeDeleted(),
            type: makeDeleted(),
            token: makeDeleted(),
            disabled: false,
            tokenExpiration: null,
            refreshToken: null,
            profile: null,
            inBetweenSteps: false,
            refreshNeeded: false,
            postingTimes: '[]',
            customInstanceDetails: null,
            additionalSettings: '[]',
            scopes: null,
            ...dates,
          },
          select: { id: true },
        })
      ),
    ]);
  }

  // The Stripe customer id is still needed to remove the payment methods
  async overwriteOrganization(org: string) {
    await this._userOrg.model.userOrganization.updateMany({
      where: { organizationId: org },
      data: { role: 'USER', disabled: false, ...dates },
    });

    return this._organization.model.organization.update({
      where: { id: org },
      data: {
        name: makeDeleted(),
        description: null,
        apiKey: null,
        streakSince: null,
        allowTrial: false,
        isTrailing: false,
        shortlink: 'ASK',
        autoLinkPreview: false,
        ...dates,
      },
      select: { id: true },
    });
  }

  overwriteCustomerId(org: string) {
    return this._organization.model.organization.updateMany({
      where: { id: org, deletedAt: { not: null }, paymentId: { not: null } },
      data: { paymentId: makeDeleted(), updatedAt: DELETED_DATE },
    });
  }
}
