import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { Prisma, Provider, Role } from '@prisma/client';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { UserDetailDto } from '@gitroom/nestjs-libraries/dtos/users/user.details.dto';
import { EmailNotificationsDto } from '@gitroom/nestjs-libraries/dtos/users/email-notifications.dto';
import { TimezoneDto } from '@gitroom/nestjs-libraries/dtos/users/timezone.dto';
import {
  DELETED_DATE,
  makeDeleted,
  makeId,
} from '@gitroom/nestjs-libraries/services/make.is';

@Injectable()
export class UsersRepository {
  constructor(
    private _user: PrismaRepository<'user'>,
    private _comments: PrismaRepository<'comments'>,
    private _oauthAuth: PrismaRepository<'oAuthAuthorization'>,
    private _itemUser: PrismaRepository<'itemUser'>,
    private _agency: PrismaRepository<'socialMediaAgency'>,
    private _agencyNiche: PrismaRepository<'socialMediaAgencyNiche'>,
    private _organization: PrismaRepository<'organization'>,
    private _userOrg: PrismaRepository<'userOrganization'>,
    private _transaction: PrismaTransaction
  ) {}

  async switchUserCredentials(currentUserId: string, targetUserId: string) {
    const current = await this._user.model.user.findUnique({
      where: { id: currentUserId },
    });
    const target = await this._user.model.user.findUnique({
      where: { id: targetUserId },
    });

    if (!current || !target) {
      throw new Error('User not found');
    }

    const currentCredentials = {
      email: current.email,
      password: current.password,
      providerName: current.providerName,
      providerId: current.providerId,
      account: current.account,
      connectedAccount: current.connectedAccount,
      activated: current.activated,
    };
    const targetCredentials = {
      email: target.email,
      password: target.password,
      providerName: target.providerName,
      providerId: target.providerId,
      account: target.account,
      connectedAccount: target.connectedAccount,
      activated: target.activated,
    };

    // (email, providerName) is unique and checked per-statement, so park the
    // current user on a throwaway email first, then fill each freed slot
    await this._transaction.model.$transaction([
      this._user.model.user.update({
        where: { id: current.id },
        data: { email: `switch-${makeId(10)}-${current.email}` },
      }),
      this._user.model.user.update({
        where: { id: target.id },
        data: currentCredentials,
      }),
      this._user.model.user.update({
        where: { id: current.id },
        data: targetCredentials,
      }),
    ]);

    return {
      kept: { id: current.id, email: targetCredentials.email },
      switched: { id: target.id, email: currentCredentials.email },
    };
  }

  getImpersonateUser(name: string) {
    return this._user.model.user.findMany({
      where: {
        deletedAt: null,
        OR: [
          {
            name: {
              contains: name,
            },
          },
          {
            email: {
              contains: name,
            },
          },
          {
            id: {
              contains: name,
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        email: true,
      },
      take: 10,
    });
  }

  getUserById(id: string) {
    return this._user.model.user.findFirst({
      where: {
        id,
        deletedAt: null,
      },
    });
  }

  async isAccountDeleted(id: string) {
    const user = await this._user.model.user.findUnique({
      where: { id },
      select: { deletedAt: true },
    });
    return !!user?.deletedAt;
  }

  async getUserByEmail(email: string) {
    // Postgres compares an insensitive equals with ILIKE, where "%" and "_"
    // (valid in an email) match any characters: only the address itself
    // counts
    const users = await this._user.model.user.findMany({
      where: {
        email: {
          equals: email,
          mode: 'insensitive',
        },
        providerName: Provider.LOCAL,
        deletedAt: null,
      },
      include: {
        picture: {
          select: {
            id: true,
            path: true,
          },
        },
      },
      take: 50,
    });

    return (
      users.find((user) => user.email.toLowerCase() === email.toLowerCase()) ||
      null
    );
  }

  getUserWithActiveSubscriptionByEmail(email: string, excludeUserId: string) {
    return this._user.model.user.findFirst({
      where: {
        email,
        id: { not: excludeUserId },
        deletedAt: null,
        organizations: {
          some: {
            role: Role.SUPERADMIN,
            organization: {
              subscription: { is: { deletedAt: null } },
            },
          },
        },
      },
      select: { id: true, email: true, providerName: true },
    });
  }

  activateUser(id: string) {
    return this._user.model.user.update({
      where: {
        id,
      },
      data: {
        activated: true,
        // the activation link is a sign-in token too: it stops there
        sessionsValidAfter: new Date(),
      },
      select: {
        id: true,
      },
    });
  }

  getUserByProvider(providerId: string, provider: Provider) {
    return this._user.model.user.findFirst({
      where: {
        providerId,
        providerName: provider,
        deletedAt: null,
      },
    });
  }

  // Everything is written together: when it fails the account stays as it was,
  // so the user can still sign in and try again
  async deleteAccount(
    userId: string,
    organizations: string[],
    writes: Prisma.PrismaPromise<unknown>[]
  ) {
    const user = await this._user.model.user.findUnique({
      where: {
        id: userId,
      },
    });

    if (!user || user.deletedAt) {
      return;
    }

    await this._transaction.model.$transaction([
      ...writes,
      // the members of its organizations, and the user in those of others
      this._userOrg.model.userOrganization.deleteMany({
        where: {
          OR: [
            { organizationId: { in: organizations }, userId: { not: userId } },
            {
              userId,
              organizationId: { notIn: organizations },
              organization: { deletedAt: null },
            },
          ],
        },
      }),
      this._organization.model.organization.updateMany({
        where: { id: { in: organizations } },
        data: { deletedAt: new Date() },
      }),
      ...(await this.overwriteUserDetails(userId, organizations)),
      this._user.model.user.update({
        where: {
          id: userId,
        },
        data: {
          ...this.overwrittenUser(),
          deletedAt: new Date(),
        },
      }),
    ]);
  }

  // The same for an account that was deleted before, deletedAt stays
  async overwriteDeletedAccount(
    userId: string,
    organizations: string[],
    writes: Prisma.PrismaPromise<unknown>[]
  ) {
    const user = await this._user.model.user.findUnique({
      where: {
        id: userId,
      },
    });

    if (!user?.deletedAt) {
      return;
    }

    await this._transaction.model.$transaction([
      ...writes,
      ...(await this.overwriteUserDetails(userId, organizations)),
      this._user.model.user.update({
        where: {
          id: userId,
        },
        data: this.overwrittenUser(),
      }),
    ]);
  }

  private overwrittenUser(): Prisma.UserUncheckedUpdateInput {
    return {
      email: makeDeleted(),
      password: null,
      providerName: Provider.LOCAL,
      name: null,
      lastName: null,
      isSuperAdmin: false,
      bio: null,
      audience: 0,
      pictureId: null,
      providerId: null,
      timezone: 0,
      timezoneName: null,
      lastReadNotifications: DELETED_DATE,
      inviteId: null,
      activated: false,
      account: null,
      connectedAccount: false,
      lastOnline: DELETED_DATE,
      ip: null,
      agent: null,
      sendSuccessEmails: false,
      sendFailureEmails: false,
      sendStreakEmails: false,
      sendInfoEmails: false,
      reviewAskCount: 0,
      reviewAskedAt: null,
      reviewClickedAt: null,
      reviewOptOutAt: null,
      reviewBannerClosedAt: null,
      sessionsValidAfter: null,
      createdAt: DELETED_DATE,
      updatedAt: DELETED_DATE,
    };
  }

  // The rows of a deleted user outside of an organization, and the ones in the
  // organizations of others
  private async overwriteUserDetails(userId: string, organizations: string[]) {
    const dates = { createdAt: DELETED_DATE, updatedAt: DELETED_DATE };
    const items = await this._itemUser.model.itemUser.findMany({
      where: { userId },
      select: { id: true },
    });
    const niches = await this._agencyNiche.model.socialMediaAgencyNiche.findMany(
      { where: { agency: { userId } } }
    );

    return [
      // the replies of others to these review comments stay in the review
      this._comments.model.comments.updateMany({
        where: {
          parent: { userId },
          OR: [{ userId: null }, { userId: { not: userId } }],
        },
        data: { parentId: null },
      }),
      this._comments.model.comments.updateMany({
        where: { userId },
        data: {
          content: makeDeleted(),
          displayName: null,
          anchorStart: null,
          anchorEnd: null,
          anchorQuote: null,
          resolvedAt: null,
          deletedAt: new Date(),
          ...dates,
        },
      }),
      this._oauthAuth.model.oAuthAuthorization.updateMany({
        where: { OR: [{ userId }, { organizationId: { in: organizations } }] },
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
      }),
      ...items.map(({ id }) =>
        this._itemUser.model.itemUser.update({
          where: { id },
          data: { key: makeDeleted() },
        })
      ),
      // the name is part of the key, a second purge can have changed it
      ...niches.map((niche) =>
        this._agencyNiche.model.socialMediaAgencyNiche.updateMany({
          where: niche,
          data: { niche: makeDeleted() },
        })
      ),
      this._agency.model.socialMediaAgency.updateMany({
        where: { userId },
        data: {
          name: makeDeleted(),
          logoId: null,
          website: null,
          slug: null,
          facebook: null,
          instagram: null,
          twitter: null,
          linkedIn: null,
          youtube: null,
          tiktok: null,
          otherSocialMedia: null,
          shortDescription: makeDeleted(),
          description: makeDeleted(),
          approved: false,
          ...dates,
        },
      }),
    ];
  }

  updatePassword(id: string, password: string) {
    return this._user.model.user.update({
      where: {
        id,
        providerName: Provider.LOCAL,
      },
      data: {
        password: AuthService.hashPassword(password),
        // a new password signs out every session (and reset link) before it
        sessionsValidAfter: new Date(),
      },
      select: {
        id: true,
      },
    });
  }

  changeAudienceSize(userId: string, audience: number) {
    return this._user.model.user.update({
      where: {
        id: userId,
      },
      data: {
        audience,
      },
    });
  }

  async getPersonal(userId: string) {
    const user = await this._user.model.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        name: true,
        bio: true,
        picture: {
          select: {
            id: true,
            path: true,
          },
        },
      },
    });

    return user;
  }

  async changePersonal(userId: string, body: UserDetailDto) {
    await this._user.model.user.update({
      where: {
        id: userId,
      },
      data: {
        name: body.fullname,
        bio: body.bio,
        picture: body.picture
          ? {
              connect: {
                id: body.picture.id,
              },
            }
          : {
              disconnect: true,
            },
      },
    });
  }

  async getEmailNotifications(userId: string) {
    return this._user.model.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        sendSuccessEmails: true,
        sendFailureEmails: true,
        sendStreakEmails: true,
        sendInfoEmails: true,
      },
    });
  }

  async updateEmailNotifications(userId: string, body: EmailNotificationsDto) {
    await this._user.model.user.update({
      where: {
        id: userId,
      },
      data: {
        sendSuccessEmails: body.sendSuccessEmails,
        sendFailureEmails: body.sendFailureEmails,
        sendStreakEmails: body.sendStreakEmails,
        sendInfoEmails: body.sendInfoEmails,
      },
    });
  }

  getReviewAsk(userId: string) {
    return this._user.model.user.findUnique({
      where: {
        id: userId,
        deletedAt: null,
      },
      select: {
        createdAt: true,
        reviewAskCount: true,
        reviewAskedAt: true,
        reviewClickedAt: true,
        reviewOptOutAt: true,
        reviewBannerClosedAt: true,
      },
    });
  }

  // Only one of the digests sent at the same time to a user of many
  // organizations claims the ask
  async claimReviewAsk(
    userId: string,
    lastAskedAt: Date | null,
    reviewAskCount: number
  ) {
    const { count } = await this._user.model.user.updateMany({
      where: {
        id: userId,
        reviewAskedAt: lastAskedAt,
      },
      data: {
        reviewAskedAt: new Date(),
        reviewAskCount,
      },
    });

    return count > 0;
  }

  async setReviewAsk(
    userId: string,
    field: 'reviewClickedAt' | 'reviewOptOutAt' | 'reviewBannerClosedAt'
  ) {
    await this._user.model.user.updateMany({
      where: {
        id: userId,
        [field]: null,
      },
      data: {
        [field]: new Date(),
      },
    });
  }

  async updateTimezone(userId: string, body: TimezoneDto) {
    await this._user.model.user.update({
      where: {
        id: userId,
      },
      data: {
        timezoneName: body.timezoneName || null,
      },
      select: {
        id: true,
      },
    });
  }
}
