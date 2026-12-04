import { Injectable } from '@nestjs/common';
import { AdChangeAction, AdChangeStatus, AdRiskClass } from '@prisma/client';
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
  createdAt: true,
  updatedAt: true,
  adAccount: { select: { name: true, currency: true } },
} as const;

const spendLimitSelect = {
  maxDailyBudget: true,
  maxLifetimeBudget: true,
  maxIncreasePercent: true,
  agentApply: true,
  updatedAt: true,
} as const;

@Injectable()
export class AdsRepository {
  constructor(
    private _connection: PrismaRepository<'adsConnection'>,
    private _adAccount: PrismaRepository<'adAccount'>,
    private _adChange: PrismaRepository<'adChange'>,
    private _adSpendLimit: PrismaRepository<'adSpendLimit'>,
    private _post: PrismaRepository<'post'>,
    private _media: PrismaRepository<'media'>,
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
      const data = {
        connectionId,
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
  }) {
    return this._adChange.model.adChange.create({
      data,
      select: changeSelect,
    });
  }

  // with what each change targets (the payload), so a list can link it to
  // its row and show before and after
  getChanges(
    orgId: string,
    filter: { adAccountId?: string; status?: AdChangeStatus[]; take: number }
  ) {
    return this._adChange.model.adChange.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        ...(filter.adAccountId ? { adAccountId: filter.adAccountId } : {}),
        ...(filter.status?.length ? { status: { in: filter.status } } : {}),
      },
      select: { ...changeSelect, payload: true },
      orderBy: { createdAt: 'desc' },
      take: filter.take,
    });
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
      select: { ...changeSelect, organizationId: true, payload: true },
    });
  }

  // moves a change on only from the status it is expected to be in, so two
  // approvals (or an approval and a rejection) never both go through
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
      result?: string;
      rejectedById?: string;
      note?: string | null;
    }
  ) {
    const { count } = await this._adChange.model.adChange.updateMany({
      where: { id, status: { in: from }, deletedAt: null },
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

  async deleteAdAccount(orgId: string, id: string) {
    const { count } = await this._adAccount.model.adAccount.updateMany({
      where: { id, organizationId: orgId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return count;
  }
}
