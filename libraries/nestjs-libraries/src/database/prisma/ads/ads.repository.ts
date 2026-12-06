import { Injectable } from '@nestjs/common';
import {
  AdAgentAccessLevel,
  AdChangeAction,
  AdChangeStatus,
  AdRiskClass,
} from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import {
  AdsAccountDetails,
  AdsAuthDetails,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// The columns of a connection every caller may see, never the tokens
const connectionSelect = {
  id: true,
  provider: true,
  internalId: true,
  name: true,
  picture: true,
  refreshNeeded: true,
  tokenExpiration: true,
  createdAt: true,
} as const;

const adAccountSelect = {
  id: true,
  connectionId: true,
  provider: true,
  externalId: true,
  name: true,
  currency: true,
  timezoneName: true,
  status: true,
  platformStatus: true,
  business: true,
  createdAt: true,
} as const;

const changeSelect = {
  id: true,
  adAccountId: true,
  provider: true,
  action: true,
  riskClass: true,
  summary: true,
  checksum: true,
  status: true,
  postId: true,
  createdById: true,
  createdByAgent: true,
  agentName: true,
  reason: true,
  rejectedById: true,
  note: true,
  approvedById: true,
  approvedAt: true,
  appliedAt: true,
  error: true,
  result: true,
  groupId: true,
  findingId: true,
  undoOf: true,
  spend: true,
  warnings: true,
  impact: true,
  createdAt: true,
  updatedAt: true,
  adAccount: { select: { name: true, currency: true } },
} as const;

const spendLimitSelect = {
  maxDailyBudget: true,
  maxLifetimeBudget: true,
  maxIncreasePercent: true,
  agentApply: true,
  maxAccountDailyBudget: true,
  cooldownHours: true,
  protectedEntities: true,
  targetCpa: true,
  targetRoas: true,
  monthlyBudget: true,
  monthlyBudgetHard: true,
  mainConversion: true,
  updatedAt: true,
} as const;

const agentAccessSelect = {
  oauthAppId: true,
  name: true,
  level: true,
  maxChangesPerDay: true,
  updatedAt: true,
} as const;

@Injectable()
export class AdsRepository {
  // applied changes are read this many at a time
  static readonly appliedPage = 500;

  constructor(
    private _connection: PrismaRepository<'adsConnection'>,
    private _adAccount: PrismaRepository<'adAccount'>,
    private _adChange: PrismaRepository<'adChange'>,
    private _adSpendLimit: PrismaRepository<'adSpendLimit'>,
    private _post: PrismaRepository<'post'>,
    private _media: PrismaRepository<'media'>,
    private _agentAccess: PrismaRepository<'adAgentAccess'>,
    private _oauthAuthorization: PrismaRepository<'oAuthAuthorization'>,
    private _user: PrismaRepository<'user'>,
    private _encryptionService: EncryptionService
  ) {}

  getConnections(orgId: string) {
    return this._connection.model.adsConnection.findMany({
      where: { organizationId: orgId, deletedAt: null },
      select: connectionSelect,
      orderBy: { createdAt: 'asc' },
    });
  }

  // the only read of a token, for the call to the network
  async getConnectionWithToken(orgId: string, id: string) {
    const connection = await this._connection.model.adsConnection.findFirst({
      where: { id, organizationId: orgId, deletedAt: null },
      select: {
        id: true,
        provider: true,
        token: true,
        refreshToken: true,
        tokenExpiration: true,
        refreshNeeded: true,
      },
    });

    if (!connection) {
      return null;
    }

    return {
      ...connection,
      token: await this._encryptionService.decrypt(connection.token),
      refreshToken: connection.refreshToken
        ? await this._encryptionService.decrypt(connection.refreshToken)
        : '',
    };
  }

  // a token renewed with the refresh token
  async updateConnectionToken(id: string, details: AdsAuthDetails) {
    return this._connection.model.adsConnection.update({
      where: { id },
      data: {
        token: await this._encryptionService.encrypt(details.accessToken),
        ...(details.refreshToken
          ? {
              refreshToken: await this._encryptionService.encrypt(
                details.refreshToken
              ),
            }
          : {}),
        tokenExpiration: details.expiresIn
          ? new Date(Date.now() + details.expiresIn * 1000)
          : null,
        refreshNeeded: false,
      },
      select: { id: true },
    });
  }

  async upsertConnection(
    orgId: string,
    provider: string,
    details: AdsAuthDetails
  ) {
    // a picture that couldn't be copied keeps the one it had
    const data = {
      name: details.name,
      ...(details.picture ? { picture: details.picture } : {}),
      token: await this._encryptionService.encrypt(details.accessToken),
      refreshToken: details.refreshToken
        ? await this._encryptionService.encrypt(details.refreshToken)
        : null,
      tokenExpiration: details.expiresIn
        ? new Date(Date.now() + details.expiresIn * 1000)
        : null,
      scopes: JSON.stringify(details.scopes || []),
      refreshNeeded: false,
      deletedAt: null as Date | null,
    };

    return this._connection.model.adsConnection.upsert({
      where: {
        organizationId_provider_internalId: {
          organizationId: orgId,
          provider,
          internalId: details.id,
        },
      },
      create: {
        organizationId: orgId,
        provider,
        internalId: details.id,
        ...data,
      },
      update: data,
      select: { id: true },
    });
  }

  markRefreshNeeded(id: string) {
    return this._connection.model.adsConnection.update({
      where: { id },
      data: { refreshNeeded: true },
      select: { id: true },
    });
  }

  // the tokens are emptied, the ad accounts stop being managed
  async deleteConnection(orgId: string, id: string) {
    const deletedAt = new Date();
    const { count } = await this._connection.model.adsConnection.updateMany({
      where: { id, organizationId: orgId, deletedAt: null },
      data: { token: '', refreshToken: null, deletedAt },
    });

    await this._adAccount.model.adAccount.updateMany({
      where: { connectionId: id, organizationId: orgId, deletedAt: null },
      data: { deletedAt },
    });

    return count;
  }

  getAdAccounts(orgId: string) {
    return this._adAccount.model.adAccount.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        connection: { deletedAt: null },
      },
      select: {
        ...adAccountSelect,
        picture: true,
        connection: {
          select: { name: true, picture: true, refreshNeeded: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  getAdAccount(orgId: string, id: string) {
    return this._adAccount.model.adAccount.findFirst({
      where: {
        id,
        organizationId: orgId,
        deletedAt: null,
        connection: { deletedAt: null },
      },
      select: adAccountSelect,
    });
  }

  // the ad accounts the organization manages on that network, any connection
  getProviderExternalIds(orgId: string, provider: string) {
    return this._adAccount.model.adAccount.findMany({
      where: { organizationId: orgId, provider, deletedAt: null },
      select: { externalId: true },
    });
  }

  // pictures by the network's id of the ad account, one that couldn't be
  // read keeps the picture it had
  async upsertAdAccounts(
    orgId: string,
    connectionId: string,
    provider: string,
    accounts: AdsAccountDetails[],
    pictures: Record<string, string> = {}
  ) {
    for (const account of accounts) {
      // one managed already through another login that works stays on it:
      // a second person's login (maybe read only on it) never takes over
      // its pauses, and removing that login never removes it
      const managed = await this._adAccount.model.adAccount.findFirst({
        where: {
          organizationId: orgId,
          provider,
          externalId: account.id,
          deletedAt: null,
          connection: { deletedAt: null, refreshNeeded: false },
        },
        select: { connectionId: true },
      });
      const data = {
        connectionId: managed?.connectionId || connectionId,
        name: account.name,
        currency: account.currency,
        timezoneName: account.timezoneName,
        status: account.status,
        platformStatus: account.platformStatus,
        business: account.business || null,
        ...(pictures[account.id] ? { picture: pictures[account.id] } : {}),
        deletedAt: null as Date | null,
      };

      await this._adAccount.model.adAccount.upsert({
        where: {
          organizationId_provider_externalId: {
            organizationId: orgId,
            provider,
            externalId: account.id,
          },
        },
        create: {
          organizationId: orgId,
          provider,
          externalId: account.id,
          ...data,
        },
        update: data,
        select: { id: true },
      });
    }
  }

  // the accounts the connection can see that were not chosen stop being managed
  async deleteAdAccounts(
    orgId: string,
    provider: string,
    externalIds: string[]
  ) {
    if (!externalIds.length) {
      return;
    }
    await this._adAccount.model.adAccount.updateMany({
      where: {
        organizationId: orgId,
        provider,
        externalId: { in: externalIds },
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    });
  }

  createChange(data: {
    organizationId: string;
    adAccountId: string;
    provider: string;
    action: AdChangeAction;
    riskClass: AdRiskClass;
    payload: string;
    summary: string;
    checksum: string;
    status: AdChangeStatus;
    postId?: string;
    createdById?: string;
    createdByAgent: boolean;
    agentName?: string;
    reason?: string;
    approvedById?: string;
    approvedAt?: Date;
    agentId?: string;
    groupId?: string;
    findingId?: string;
    undoOf?: string;
    idempotencyKey?: string;
    requestChecksum?: string;
    spend?: string;
    warnings?: string;
  }) {
    return this._adChange.model.adChange.create({
      data,
      select: changeSelect,
    });
  }

  // with what each change targets (the payload), so a list can link it to
  // its row and show before and after; newest first, a page at a time
  getChanges(
    orgId: string,
    filter: {
      adAccountId?: string;
      status?: AdChangeStatus[];
      take: number;
      before?: Date;
      agent?: boolean;
      action?: AdChangeAction;
      riskClass?: AdRiskClass;
      groupId?: string;
      from?: Date;
      to?: Date;
    }
  ) {
    return this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        ...(filter.adAccountId ? { adAccountId: filter.adAccountId } : {}),
        ...(filter.status?.length ? { status: { in: filter.status } } : {}),
        ...(filter.agent !== undefined ? { createdByAgent: filter.agent } : {}),
        ...(filter.action ? { action: filter.action } : {}),
        ...(filter.riskClass ? { riskClass: filter.riskClass } : {}),
        ...(filter.groupId ? { groupId: filter.groupId } : {}),
        ...(filter.before || filter.from || filter.to
          ? {
              createdAt: {
                // the page's cursor and the range's end: the earlier of both
                ...(filter.before || filter.to
                  ? {
                      lt: new Date(
                        Math.min(
                          ...[filter.before, filter.to]
                            .filter((date): date is Date => !!date)
                            .map((date) => date.getTime())
                        )
                      ),
                    }
                  : {}),
                ...(filter.from ? { gte: filter.from } : {}),
              },
            }
          : {}),
      },
      select: { ...changeSelect, payload: true },
      orderBy: { createdAt: 'desc' },
      take: filter.take,
    });
  }

  // the change a key was already used for, and what was asked with it
  getChangeByKey(orgId: string, idempotencyKey: string) {
    return this._adChange.model.adChange.findFirst({
      where: { organizationId: orgId, idempotencyKey, deletedAt: null },
      select: { ...changeSelect, payload: true, requestChecksum: true },
    });
  }

  // another applied create of the ad account that made this entity (a
  // create's result lists what it made)
  getMadeBy(
    orgId: string,
    adAccountId: string,
    entityId: string,
    exceptChangeId: string
  ) {
    return this._adChange.model.adChange.findFirst({
      where: {
        organizationId: orgId,
        adAccountId,
        id: { not: exceptChangeId },
        status: 'APPLIED',
        action: {
          in: ['BOOST_POST', 'CREATE_CAMPAIGN', 'CREATE_AD', 'DUPLICATE'],
        },
        result: { contains: `"id":${JSON.stringify(entityId)}` },
        deletedAt: null,
      },
      select: { id: true },
    });
  }

  // a change to this entity being applied (maybe waiting to be sent
  // again): another one waits for it
  getApplyingOn(
    orgId: string,
    adAccountId: string,
    entityId: string,
    exceptChangeId: string
  ) {
    return this._adChange.model.adChange.findFirst({
      where: {
        organizationId: orgId,
        adAccountId,
        id: { not: exceptChangeId },
        status: 'APPLYING',
        action: {
          in: ['PAUSE', 'ACTIVATE', 'SET_BUDGET', 'ARCHIVE', 'UPDATE'],
        },
        payload: { contains: `"entityId":${JSON.stringify(entityId)}` },
        deletedAt: null,
      },
      select: { id: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  // a pause of this entity being applied or applied since a time (it never
  // waits for another change): an update waiting to be sent again must not
  // undo it
  getPauseOnSince(
    orgId: string,
    adAccountId: string,
    entityId: string,
    since: Date,
    exceptChangeId: string
  ) {
    return this._adChange.model.adChange.findFirst({
      where: {
        organizationId: orgId,
        adAccountId,
        id: { not: exceptChangeId },
        status: { in: ['APPLYING', 'APPLIED'] },
        action: { in: ['PAUSE', 'ARCHIVE'] },
        updatedAt: { gte: since },
        payload: { contains: `"entityId":${JSON.stringify(entityId)}` },
        deletedAt: null,
      },
      select: { id: true },
    });
  }

  // pause everything was used on the ad account
  markStopped(orgId: string, adAccountId: string) {
    return this._adAccount.model.adAccount.updateMany({
      where: { id: adAccountId, organizationId: orgId, deletedAt: null },
      data: { stoppedAt: new Date() },
    });
  }

  getStoppedAt(orgId: string, adAccountId: string) {
    return this._adAccount.model.adAccount.findFirst({
      where: { id: adAccountId, organizationId: orgId, deletedAt: null },
      select: { stoppedAt: true },
    });
  }

  // pause everything: what was approved to add spend and is not applied
  // yet (a boost approved before its post too) is rejected with the note;
  // what is being applied is marked stopped, so it is not turned on
  // (AdsService.applyChange)
  async rejectPendingSpend(
    orgId: string,
    adAccountId: string,
    rejectedById: string,
    note: string
  ) {
    const pending = await this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        adAccountId,
        riskClass: 'ADDS_SPEND',
        deletedAt: null,
        OR: [
          { status: 'APPROVED' },
          { status: 'WAITING_FOR_POST', approvedAt: { not: null } },
        ],
      },
      select: { id: true },
    });
    // rejected first, then the mark on the ones being applied: one claimed
    // in between is caught by the second
    if (pending.length) {
      await this._adChange.model.adChange.updateMany({
        where: {
          id: { in: pending.map((change) => change.id) },
          deletedAt: null,
          status: { in: ['APPROVED', 'WAITING_FOR_POST'] },
        },
        data: { status: 'REJECTED', rejectedById, note },
      });
    }
    const { count: applying } = await this._adChange.model.adChange.updateMany({
      where: {
        organizationId: orgId,
        adAccountId,
        riskClass: 'ADDS_SPEND',
        status: 'APPLYING',
        deletedAt: null,
      },
      data: { stoppedAt: new Date() },
    });
    return { rejected: pending.map((change) => change.id), applying };
  }

  // the approved changes that add spend and are not applied yet
  getPendingSpend(orgId: string, adAccountId: string) {
    return this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        adAccountId,
        status: { in: ['APPROVED', 'APPLYING'] },
        riskClass: 'ADDS_SPEND',
        deletedAt: null,
      },
      select: { id: true, spend: true },
    });
  }

  // how many changes an agent asked for since then
  countAgentChanges(orgId: string, agentId: string, since: Date) {
    return this._adChange.model.adChange.count({
      where: {
        organizationId: orgId,
        agentId,
        createdByAgent: true,
        createdAt: { gte: since },
        deletedAt: null,
      },
    });
  }

  // what was applied on an ad account since then, with what it targeted
  // (the learning phase, what Postiz launched)
  // creates being applied that already wrote what they made (before
  // turning it on): pause everything counts them as launched by Postiz
  getMadeWhileApplying(
    orgId: string,
    adAccountId: string,
    actions: AdChangeAction[]
  ) {
    return this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        adAccountId,
        status: 'APPLYING',
        action: { in: actions },
        result: { not: null },
        deletedAt: null,
      },
      select: { result: true },
    });
  }

  getAppliedChanges(
    orgId: string,
    adAccountId: string,
    filter: { since?: Date; before?: Date; actions?: AdChangeAction[] }
  ) {
    return this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        adAccountId,
        status: 'APPLIED',
        deletedAt: null,
        ...(filter.since || filter.before
          ? {
              appliedAt: {
                ...(filter.since ? { gte: filter.since } : {}),
                ...(filter.before ? { lt: filter.before } : {}),
              },
            }
          : {}),
        ...(filter.actions ? { action: { in: filter.actions } } : {}),
      },
      select: {
        id: true,
        action: true,
        payload: true,
        result: true,
        appliedAt: true,
      },
      orderBy: { appliedAt: 'desc' },
      take: AdsRepository.appliedPage,
    });
  }

  // the numbers read again after it was applied, or the reminder sent;
  // nothing else of the change moves, its updatedAt neither (a proposal
  // expires counted from it)
  updateChangeFollowUp(
    id: string,
    data: { impact?: string; remindedAt?: Date },
    updatedAt: Date
  ) {
    return this._adChange.model.adChange.updateMany({
      where: { id, deletedAt: null },
      data: { ...data, updatedAt },
    });
  }

  // the names of the organization's people, to say who asked and who
  // approved instead of their ids
  async getUserNames(orgId: string, ids: string[]) {
    if (!ids.length) {
      return {} as Record<string, string>;
    }
    const users = await this._user.model.user.findMany({
      where: {
        id: { in: ids },
        organizations: { some: { organizationId: orgId } },
      },
      select: { id: true, name: true, lastName: true },
    });
    return Object.fromEntries(
      users.map((user) => [
        user.id,
        [user.name, user.lastName].filter(Boolean).join(' ') || 'A team member',
      ])
    ) as Record<string, string>;
  }

  getChange(orgId: string, id: string) {
    return this._adChange.model.adChange.findFirst({
      where: { id, organizationId: orgId, deletedAt: null },
      select: { ...changeSelect, organizationId: true, payload: true },
    });
  }

  // for the workflow, which only knows the change's id
  getChangeById(id: string) {
    return this._adChange.model.adChange.findFirst({
      where: { id, deletedAt: null },
      select: {
        ...changeSelect,
        organizationId: true,
        payload: true,
        remindedAt: true,
        stoppedAt: true,
        // the agent's access is read again when it applies
        agentId: true,
      },
    });
  }

  // moves a change on only from the status it is expected to be in, so two
  // approvals (or an approval and a rejection) never both go through
  // (and, when asked, only if it is approved or not: an approval and the
  // post's publish at the same moment)
  async moveChange(
    id: string,
    from: AdChangeStatus[],
    data: {
      status: AdChangeStatus;
      payload?: string;
      approvedById?: string | null;
      approvedAt?: Date | null;
      appliedAt?: Date;
      error?: string | null;
      result?: string | null;
      rejectedById?: string;
      note?: string | null;
      warnings?: string;
      idempotencyKey?: null;
    },
    // result: only while the change still holds what was read (an update
    // waiting to be sent again is taken by one attempt)
    filter: { approved?: boolean; result?: string | null } = {}
  ) {
    const { count } = await this._adChange.model.adChange.updateMany({
      where: {
        id,
        status: { in: from },
        deletedAt: null,
        ...(filter.approved !== undefined
          ? { approvedAt: filter.approved ? { not: null } : null }
          : {}),
        ...(filter.result !== undefined ? { result: filter.result } : {}),
      },
      data,
    });
    return count > 0;
  }

  getSpendLimit(orgId: string, adAccountId: string) {
    return this._adSpendLimit.model.adSpendLimit.findFirst({
      where: { organizationId: orgId, adAccountId },
      select: spendLimitSelect,
    });
  }

  upsertSpendLimit(
    orgId: string,
    adAccountId: string,
    userId: string,
    limit: {
      maxDailyBudget: number | null;
      maxLifetimeBudget: number | null;
      maxIncreasePercent: number | null;
      agentApply: boolean;
      maxAccountDailyBudget: number | null;
      cooldownHours: number | null;
      protectedEntities: string | null;
      targetCpa: number | null;
      targetRoas: number | null;
      monthlyBudget: number | null;
      monthlyBudgetHard: boolean;
      mainConversion: string | null;
    }
  ) {
    return this._adSpendLimit.model.adSpendLimit.upsert({
      where: { adAccountId },
      create: {
        organizationId: orgId,
        adAccountId,
        updatedById: userId,
        ...limit,
      },
      update: { updatedById: userId, ...limit },
      select: spendLimitSelect,
    });
  }

  // published posts of the channels whose platform runs ads on that network,
  // newest first
  getPublishedPosts(orgId: string, providerIdentifiers: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
        releaseId: { not: null },
        integration: {
          providerIdentifier: { in: providerIdentifiers },
          deletedAt: null,
        },
      },
      select: {
        id: true,
        content: true,
        image: true,
        publishDate: true,
        releaseURL: true,
        integration: {
          select: {
            id: true,
            name: true,
            picture: true,
            providerIdentifier: true,
          },
        },
      },
      orderBy: { publishDate: 'desc' },
      take: 60,
    });
  }

  // a post to boost, with what the channel's provider needs to describe it
  getPost(orgId: string, id: string) {
    return this._post.model.post.findFirst({
      where: { id, organizationId: orgId, deletedAt: null, parentPostId: null },
      select: {
        id: true,
        state: true,
        publishDate: true,
        releaseId: true,
        content: true,
        integration: {
          select: {
            id: true,
            name: true,
            internalId: true,
            providerIdentifier: true,
          },
        },
      },
    });
  }

  // files of the organization's media library, the only media an ad is made
  // from (never a URL from the request)
  getMedia(orgId: string, ids: string[]) {
    return this._media.model.media.findMany({
      where: { id: { in: ids }, organizationId: orgId, deletedAt: null },
      select: { id: true, path: true, thumbnail: true, type: true },
    });
  }

  // the agents (OAuth apps) connected to the organization, with what each
  // may do with ads
  async getAgents(orgId: string) {
    const [authorizations, access] = await Promise.all([
      this._oauthAuthorization.model.oAuthAuthorization.findMany({
        where: { organizationId: orgId, revokedAt: null },
        select: {
          oauthAppId: true,
          createdAt: true,
          oauthApp: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this._agentAccess.model.adAgentAccess.findMany({
        where: { organizationId: orgId },
        select: agentAccessSelect,
      }),
    ]);
    return { authorizations, access };
  }

  getAgentAccess(orgId: string, oauthAppId: string) {
    return this._agentAccess.model.adAgentAccess.findFirst({
      where: { organizationId: orgId, oauthAppId },
      select: agentAccessSelect,
    });
  }

  upsertAgentAccess(
    orgId: string,
    oauthAppId: string,
    userId: string,
    data: {
      name: string;
      level: AdAgentAccessLevel;
      maxChangesPerDay: number | null;
    }
  ) {
    return this._agentAccess.model.adAgentAccess.upsert({
      where: {
        organizationId_oauthAppId: { organizationId: orgId, oauthAppId },
      },
      create: {
        organizationId: orgId,
        oauthAppId,
        updatedById: userId,
        ...data,
      },
      update: { updatedById: userId, ...data },
      select: agentAccessSelect,
    });
  }

  async deleteAdAccount(orgId: string, id: string) {
    const { count } = await this._adAccount.model.adAccount.updateMany({
      where: { id, organizationId: orgId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return count;
  }
}
