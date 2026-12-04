import { Injectable } from '@nestjs/common';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import dayjs from 'dayjs';

@Injectable()
export class SubscriptionRepository {
  constructor(
    private readonly _subscription: PrismaRepository<'subscription'>,
    private readonly _organization: PrismaRepository<'organization'>,
    private readonly _user: PrismaRepository<'user'>,
    private readonly _credits: PrismaRepository<'credits'>,
    private _usedCodes: PrismaRepository<'usedCodes'>,
    private _media: PrismaRepository<'media'>,
    private _clipping: PrismaRepository<'clipping'>,
    private _transaction: PrismaTransaction
  ) {}

  getUserAccount(userId: string) {
    return this._user.model.user.findFirst({
      where: {
        id: userId,
      },
      select: {
        account: true,
        connectedAccount: true,
      },
    });
  }

  getCode(code: string) {
    return this._usedCodes.model.usedCodes.findFirst({
      where: {
        code,
      },
    });
  }

  updateAccount(userId: string, account: string) {
    return this._user.model.user.update({
      where: {
        id: userId,
      },
      data: {
        account,
      },
    });
  }

  getSubscriptionByOrganizationId(organizationId: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        organizationId,
        deletedAt: null,
      },
    });
  }

  updateConnectedStatus(account: string, accountCharges: boolean) {
    return this._user.model.user.updateMany({
      where: {
        account,
      },
      data: {
        connectedAccount: accountCharges,
      },
    });
  }

  getCustomerIdByOrgId(organizationId: string) {
    return this._organization.model.organization.findFirst({
      where: {
        id: organizationId,
      },
      select: {
        paymentId: true,
      },
    });
  }

  checkSubscription(organizationId: string, subscriptionId: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        organizationId,
        identifier: subscriptionId,
        deletedAt: null,
      },
    });
  }

  deleteSubscriptionByCustomerId(customerId: string, provider: string) {
    return this._subscription.model.subscription.deleteMany({
      where: {
        provider,
        organization: {
          paymentId: customerId,
        },
      },
    });
  }

  deleteSubscriptionByOrgId(organizationId: string, provider: string) {
    return this._subscription.model.subscription.deleteMany({
      where: {
        organizationId,
        provider,
      },
    });
  }

  updateCustomerId(organizationId: string, customerId: string) {
    return this._organization.model.organization.update({
      where: {
        id: organizationId,
      },
      data: {
        paymentId: customerId,
      },
    });
  }

  updateCancelAt(organizationId: string, cancelAt: number | null) {
    return this._subscription.model.subscription.updateMany({
      where: {
        organizationId,
        deletedAt: null,
      },
      data: {
        cancelAt: cancelAt ? new Date(cancelAt * 1000) : null,
      },
    });
  }

  async getSubscriptionByOrgId(orgId: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        organizationId: orgId,
      },
    });
  }

  async getSubscriptionByCustomerId(customerId: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        organization: {
          paymentId: customerId,
        },
      },
    });
  }

  async getOrganizationByCustomerId(customerId: string) {
    return this._organization.model.organization.findFirst({
      where: {
        paymentId: customerId,
      },
    });
  }

  async createOrUpdateSubscription(
    provider: string,
    isTrailing: boolean,
    identifier: string,
    customerId: string,
    totalChannels: number,
    billing: 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE',
    period: 'MONTHLY' | 'YEARLY',
    cancelAt: number | null,
    code?: string,
    org?: { id: string }
  ) {
    const findOrg =
      org || (await this.getOrganizationByCustomerId(customerId))!;

    if (!findOrg) {
      return;
    }

    await this._subscription.model.subscription.upsert({
      where: {
        organizationId: findOrg.id,
        ...(!code && customerId
          ? {
              organization: {
                paymentId: customerId,
              },
            }
          : {}),
      },
      update: {
        subscriptionTier: billing,
        provider,
        totalChannels,
        period,
        identifier,
        isLifetime: !!code,
        cancelAt: cancelAt ? new Date(cancelAt * 1000) : null,
        deletedAt: null,
      },
      create: {
        organizationId: findOrg.id,
        subscriptionTier: billing,
        provider,
        isLifetime: !!code,
        totalChannels,
        period,
        cancelAt: cancelAt ? new Date(cancelAt * 1000) : null,
        identifier,
        deletedAt: null,
      },
    });

    await this._organization.model.organization.update({
      where: {
        id: findOrg.id,
      },
      data: {
        isTrailing,
        allowTrial: false,
      },
    });

    if (code) {
      await this._usedCodes.model.usedCodes.create({
        data: {
          code,
          orgId: findOrg.id,
        },
      });
    }
  }

  getSubscriptionByIdentifier(identifier: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        identifier,
        deletedAt: null,
      },
      include: {
        organization: true,
      },
    });
  }

  getSubscription(organizationId: string) {
    return this._subscription.model.subscription.findFirst({
      where: {
        organizationId,
        deletedAt: null,
      },
    });
  }

  async getCreditsFrom(
    organizationId: string,
    from: dayjs.Dayjs,
    type = 'ai_images'
  ) {
    const load = await this._credits.model.credits.groupBy({
      by: ['organizationId'],
      where: {
        organizationId,
        type,
        createdAt: {
          gte: from.toDate(),
        },
      },
      _sum: {
        credits: true,
      },
    });

    return load?.[0]?._sum?.credits || 0;
  }

  // Requests at the same moment would all see the same sum and all get a
  // credit, so the update takes the row of the organization first: the next
  // request waits on it until this one commits and then counts its credit too
  reserveCredit(
    organizationId: string,
    type: string,
    limit?: { from: dayjs.Dayjs; max: number }
  ) {
    const data = {
      organizationId,
      credits: 1,
      type,
    };

    if (!limit) {
      return this._credits.model.credits.create({
        data,
        select: { id: true },
      });
    }

    return this._transaction.model.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });

      const used = await tx.credits.groupBy({
        by: ['organizationId'],
        where: {
          organizationId,
          type,
          createdAt: {
            gte: limit.from.toDate(),
          },
        },
        _sum: {
          credits: true,
        },
      });

      if ((used?.[0]?._sum?.credits || 0) >= limit.max) {
        return null;
      }

      return tx.credits.create({
        data,
        select: { id: true },
      });
    });
  }

  // The caller picks the id, so charging the same work twice is one row
  chargeCredits(
    id: string,
    organizationId: string,
    type: string,
    credits: number
  ) {
    return this._credits.model.credits.upsert({
      where: {
        id,
      },
      create: {
        id,
        organizationId,
        credits,
        type,
      },
      update: {},
      select: {
        id: true,
      },
    });
  }

  refundCredits(organizationId: string, id: string) {
    return this._credits.model.credits.deleteMany({
      where: {
        id,
        organizationId,
      },
    });
  }

  // A grant is a negative usage row, so past usage rows stay untouched
  grantCredits(
    organizationId: string,
    grants: { type: string; credits: number }[]
  ) {
    return this._credits.model.credits.createMany({
      data: grants.map((grant) => ({
        organizationId,
        type: grant.type,
        credits: -grant.credits,
      })),
    });
  }

  async getGrantedCreditsFrom(
    organizationId: string,
    from: dayjs.Dayjs,
    type: string
  ) {
    const load = await this._credits.model.credits.aggregate({
      where: {
        organizationId,
        type,
        credits: {
          lt: 0,
        },
        createdAt: {
          gte: from.toDate(),
        },
      },
      _sum: {
        credits: true,
      },
    });

    return -(load?._sum?.credits || 0);
  }

  // Only unlinked image and video usage of the same organization, so an id
  // sent by a client cannot point another organization's credit at its media
  updateCreditsUsage(
    organizationId: string,
    ids: string[],
    data: { mediaId?: string; source?: string }
  ) {
    return this._credits.model.credits.updateMany({
      where: {
        id: { in: ids },
        organizationId,
        type: { in: ['ai_images', 'ai_videos'] },
        credits: { gt: 0 },
        mediaId: null,
      },
      data,
    });
  }

  getCreditsUsage(organizationId: string, from: dayjs.Dayjs, to?: dayjs.Dayjs) {
    return this._credits.model.credits.findMany({
      where: {
        organizationId,
        createdAt: {
          gte: from.toDate(),
          ...(to ? { lt: to.toDate() } : {}),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        type: true,
        credits: true,
        createdAt: true,
        mediaId: true,
        source: true,
      },
    });
  }

  async hasCreditsBefore(organizationId: string, before: dayjs.Dayjs) {
    return !!(await this._credits.model.credits.findFirst({
      where: {
        organizationId,
        createdAt: { lt: before.toDate() },
      },
      select: { id: true },
    }));
  }

  getMediaPaths(organizationId: string, ids: string[]) {
    return this._media.model.media.findMany({
      where: { id: { in: ids }, organizationId },
      select: { id: true, path: true },
    });
  }

  getClippingsClips(organizationId: string, ids: string[]) {
    return this._clipping.model.clipping.findMany({
      where: { id: { in: ids }, organizationId },
      select: {
        id: true,
        clips: {
          where: { status: 'completed', path: { not: null } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, title: true, path: true },
        },
      },
    });
  }

  deleteCreditsFrom(organizationId: string, from: dayjs.Dayjs, type: string) {
    return this._credits.model.credits.deleteMany({
      where: {
        organizationId,
        type,
        createdAt: {
          gte: from.toDate(),
        },
      },
    });
  }

  setCustomerId(orgId: string, customerId: string) {
    return this._organization.model.organization.update({
      where: {
        id: orgId,
      },
      data: {
        paymentId: customerId,
      },
    });
  }
}
