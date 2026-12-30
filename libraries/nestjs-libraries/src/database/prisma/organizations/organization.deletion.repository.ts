import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

// Removes what a deleted organization leaves in the database. Every function
// can run again, the ones that return a count remove one page of a big table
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
    private _integrationsWebhooks: PrismaRepository<'integrationsWebhooks'>,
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
    private _oauthSelfHosted: PrismaRepository<'oAuthSelfHostedAuthorization'>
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

  async deleteErrors(org: string) {
    const errors = await this._errors.model.errors.findMany({
      where: { organizationId: org },
      select: { id: true },
      take: 1000,
    });
    if (!errors.length) {
      return 0;
    }

    const { count } = await this._errors.model.errors.deleteMany({
      where: { id: { in: errors.map((p) => p.id) } },
    });
    return count;
  }

  async deleteNotifications(org: string) {
    const notifications =
      await this._notifications.model.notifications.findMany({
        where: { organizationId: org },
        select: { id: true },
        take: 1000,
      });
    if (!notifications.length) {
      return 0;
    }

    const { count } = await this._notifications.model.notifications.deleteMany({
      where: { id: { in: notifications.map((p) => p.id) } },
    });
    return count;
  }

  async deleteAutomationRuns(org: string) {
    const runs = await this._automationRun.model.automationRun.findMany({
      where: { organizationId: org },
      select: { id: true },
      take: 1000,
    });
    if (!runs.length) {
      return 0;
    }

    const { count } = await this._automationRun.model.automationRun.deleteMany({
      where: { id: { in: runs.map((p) => p.id) } },
    });
    return count;
  }

  async deleteChats(org: string) {
    const threads = await this._threads.model.mastra_threads.findMany({
      where: { resourceId: org },
      select: { id: true },
      take: 50,
    });
    if (!threads.length) {
      return 0;
    }

    const ids = threads.map((p) => p.id);
    await this._messages.model.mastra_messages.deleteMany({
      where: { thread_id: { in: ids } },
    });
    const { count } = await this._threads.model.mastra_threads.deleteMany({
      where: { id: { in: ids } },
    });
    return count;
  }

  async deletePosts(org: string) {
    const posts = await this._post.model.post.findMany({
      where: { organizationId: org },
      select: { id: true },
      take: 500,
    });
    if (!posts.length) {
      return 0;
    }

    const { count } = await this._post.model.post.deleteMany({
      where: { id: { in: posts.map((p) => p.id) } },
    });
    return count;
  }

  async deleteMedia(org: string) {
    const media = await this._media.model.media.findMany({
      where: { organizationId: org },
      select: { id: true },
      take: 500,
    });
    if (!media.length) {
      return 0;
    }

    const { count } = await this._media.model.media.deleteMany({
      where: { id: { in: media.map((p) => p.id) } },
    });
    return count;
  }

  // the rows that point at a post, so the posts can be removed after them
  async deletePostDetails(org: string) {
    // the older comments carry the organization of who wrote them
    await this._comments.model.comments.deleteMany({
      where: { post: { organizationId: org } },
    });
    await this._tagsPosts.model.tagsPosts.deleteMany({
      where: { tag: { orgId: org } },
    });
  }

  async deleteClippings(org: string) {
    await this._clippingClip.model.clippingClip.deleteMany({
      where: { clipping: { organizationId: org } },
    });
    await this._clipping.model.clipping.deleteMany({
      where: { organizationId: org },
    });
  }

  async deleteSettings(org: string) {
    const where = { organizationId: org };

    await this._tags.model.tags.deleteMany({ where: { orgId: org } });
    await this._automation.model.automation.deleteMany({ where });
    await this._plugs.model.plugs.deleteMany({ where });
    await this._exisingPlugData.model.exisingPlugData.deleteMany({
      where: { integration: where },
    });
    await this._integrationsWebhooks.model.integrationsWebhooks.deleteMany({
      where: { webhook: where },
    });
    await this._webhooks.model.webhooks.deleteMany({ where });
    await this._autoPost.model.autoPost.deleteMany({ where });
    await this._sets.model.sets.deleteMany({ where });
    await this._signatures.model.signatures.deleteMany({ where });
    await this._thirdParty.model.thirdParty.deleteMany({ where });
    await this._customer.model.customer.deleteMany({ where: { orgId: org } });
    await this._credits.model.credits.deleteMany({ where });
    await this._gitHub.model.gitHub.deleteMany({ where });
    await this._subscription.model.subscription.deleteMany({ where });
    await this._resources.model.mastra_resources.deleteMany({
      where: { id: org },
    });
    await this._snapshots.model.mastra_workflow_snapshot.deleteMany({
      where: { resourceId: org },
    });

    // also the authorizations other organizations gave to its apps
    await this._oauthAuth.model.oAuthAuthorization.deleteMany({
      where: { OR: [where, { oauthApp: where }] },
    });
    await this._oauthSelfHosted.model.oAuthSelfHostedAuthorization.deleteMany({
      where: { oauthApp: where },
    });
    await this._oauthApp.model.oAuthApp.deleteMany({ where });
  }

  // What stays is needed later: the hashed ids of the channels stop a trial
  // from connecting them again, the organization keeps its trial flags and
  // its Stripe customer
  async clearDetails(org: string) {
    await this._integration.model.integration.updateMany({
      where: { organizationId: org },
      data: {
        name: '',
        customName: null,
        picture: null,
        token: '',
        refreshToken: null,
        tokenExpiration: null,
        profile: null,
        customInstanceDetails: null,
        additionalSettings: '[]',
        postingTimes: '[]',
        scopes: null,
      },
    });

    return this._organization.model.organization.update({
      where: { id: org },
      data: {
        name: 'Deleted',
        description: null,
        apiKey: null,
        streakSince: null,
      },
      select: { id: true },
    });
  }
}
