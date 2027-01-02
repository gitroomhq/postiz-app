import { Injectable, Logger } from '@nestjs/common';
import { UsersRepository } from '@gitroom/nestjs-libraries/database/prisma/users/users.repository';
import { Integration, Prisma, Provider, Role } from '@prisma/client';
import { UserDetailDto } from '@gitroom/nestjs-libraries/dtos/users/user.details.dto';
import { EmailNotificationsDto } from '@gitroom/nestjs-libraries/dtos/users/email-notifications.dto';
import { TimezoneDto } from '@gitroom/nestjs-libraries/dtos/users/timezone.dto';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import {
  ReviewAskDto,
  ReviewAskLinkDto,
} from '@gitroom/nestjs-libraries/dtos/users/review-ask.dto';
import { createHmac, timingSafeEqual } from 'crypto';
import dayjs from 'dayjs';

@Injectable()
export class UsersService {
  private storage = UploadFactory.createStorage();
  constructor(
    private _usersRepository: UsersRepository,
    private _organizationRepository: OrganizationRepository,
    private _integrationRepository: IntegrationRepository,
    private _notificationService: NotificationService,
    private _mediaRepository: MediaRepository,
    private _integrationManager: IntegrationManager,
    private _automationRepository: AutomationRepository
  ) {}

  private readonly _logger = new Logger(UsersService.name);

  getUserByEmail(email: string) {
    return this._usersRepository.getUserByEmail(email);
  }

  getUserById(id: string) {
    return this._usersRepository.getUserById(id);
  }

  isAccountDeleted(id: string) {
    return this._usersRepository.isAccountDeleted(id);
  }

  getUserWithActiveSubscriptionByEmail(email: string, excludeUserId: string) {
    return this._usersRepository.getUserWithActiveSubscriptionByEmail(
      email,
      excludeUserId
    );
  }

  getImpersonateUser(name: string) {
    return this._organizationRepository.getImpersonateUser(name);
  }

  getUserByProvider(providerId: string, provider: Provider) {
    return this._usersRepository.getUserByProvider(providerId, provider);
  }

  async switchUser(
    currentUserId: string,
    targetUserId: string,
    adminId: string
  ) {
    const { kept, switched } =
      await this._usersRepository.switchUserCredentials(
        currentUserId,
        targetUserId
      );

    this._logger.log(
      `User login switch performed by admin ${adminId}: account ${
        kept.id
      } login ${switched.email} -> ${kept.email}; account ${
        switched.id
      } login ${kept.email} -> ${switched.email}`
    );

    // the swap is already committed; a notification failure must not fail it
    if (this._notificationService.hasEmailProvider()) {
      await Promise.all(
        [kept, switched].map((account) =>
          this._notificationService
            .sendEmail(
              account.email,
              'Your Postiz login was changed',
              `An administrator changed the login for your Postiz account. ` +
                `You can now sign in using ${account.email}. ` +
                `Your subscription and plan were not changed by this switch — ` +
                `if you intended to cancel a subscription, please do that ` +
                `separately from your billing settings.`
            )
            .catch((err) =>
              this._logger.error(`Failed to notify ${account.email}`, err)
            )
        )
      );
    }

    return { kept, switched };
  }

  async getOrgsToDeleteForAccount(userId: string) {
    const orgs = await this._organizationRepository.getOrgsByUserId(userId);
    const ownedOrgs = orgs.filter(
      (org) => org.users[0].role === Role.SUPERADMIN
    );

    const teams = await Promise.all(
      ownedOrgs.map((org) => this._organizationRepository.getTeam(org.id))
    );

    return ownedOrgs.filter(
      (org, index) =>
        !teams[index]?.users?.some(
          (member) =>
            member.user.id !== userId && member.role === Role.SUPERADMIN
        )
    );
  }

  async getDeleteAccountInfo(userId: string) {
    const ownedOrgs = await this.getOrgsToDeleteForAccount(userId);
    const teams = await Promise.all(
      ownedOrgs.map((org) => this._organizationRepository.getTeam(org.id))
    );

    return {
      hasSubscription: ownedOrgs.some((org) => !!org.subscription),
      hasAdditionalMembers: teams.some((team) =>
        team?.users?.some((member) => member.user.id !== userId)
      ),
    };
  }

  async deleteAccount(userId: string) {
    const deletedOrgs = await this.getOrgsToDeleteForAccount(userId);
    const organizations = deletedOrgs.map((org) => org.id);

    await this._usersRepository.deleteAccount(
      userId,
      organizations,
      await this.deleteChannels(organizations)
    );

    this._logger.log(
      `Account ${userId} deleted, organizations removed: ${deletedOrgs
        .map((org) => org.id)
        .join(', ')}`
    );

    return { deletedOrgs };
  }

  // For an account deleted before its values were overwritten, can run again
  async purgeDeletedAccount(userId: string, safetyNets: boolean) {
    const organizations = (
      await this._organizationRepository.getDeletedOrgsOfAccount(userId)
    ).map((org) => org.id);

    await this._usersRepository.overwriteDeletedAccount(userId, organizations, [
      ...(await this.deleteChannels(organizations, true)),
      ...(safetyNets ? await this.overwriteSafetyNets(organizations) : []),
    ]);

    return organizations;
  }

  // What a deleted account keeps as md5: the ids of its channels, they stop a
  // trial from connecting them again, and the ones of the STOP answers
  private async overwriteSafetyNets(organizations: string[]) {
    const writes: Prisma.PrismaPromise<unknown>[] = [];
    for (const org of organizations) {
      const overwrite = await this._integrationRepository.overwriteChannelIds(
        org
      );
      writes.push(
        ...overwrite.writes,
        ...(await this._automationRepository.overwriteOptOuts(
          overwrite.accountIds
        ))
      );
    }

    return writes;
  }

  private async deleteChannels(organizations: string[], onlyLeft = false) {
    const writes: Prisma.PrismaPromise<unknown>[] = [];
    for (const org of organizations) {
      const deletion =
        await this._integrationRepository.deleteIntegrationsForAccount(
          org,
          onlyLeft
        );
      await this.recordChannelPictures(org, deletion.channels);
      writes.push(
        ...deletion.writes,
        ...(await this._automationRepository.hashOptOuts(
          deletion.channels.map((channel) => channel.internalId)
        ))
      );
    }

    return writes;
  }

  // The channels of a deleted account lose their picture, the older ones have
  // no media row yet: with one, the media deletion of the account finds them
  private async recordChannelPictures(
    org: string,
    channels: Pick<Integration, 'picture' | 'providerIdentifier'>[]
  ) {
    try {
      const pictures = [
        ...new Set(
          channels
            .filter(
              (channel) =>
                !!channel.picture &&
                this.storage.isStoredUrl(channel.picture) &&
                // links the user sent, the file can belong to someone else
                channel.picture.indexOf('imagedelivery.net') === -1 &&
                !this._integrationManager.getSocialIntegration(
                  channel.providerIdentifier
                )?.changeProfilePicture
            )
            .map((channel) => channel.picture!)
        ),
      ];
      const recorded = (
        await this._mediaRepository.getOrganizationMediaByPaths(org, pictures)
      ).map((media) => media.path);

      for (const picture of pictures.filter((p) => !recorded.includes(p))) {
        await this._mediaRepository.saveHiddenFile(org, picture);
      }
    } catch (err) {
      console.error(`Could not record the channel pictures of ${org}:`, err);
    }
  }

  activateUser(id: string) {
    return this._usersRepository.activateUser(id);
  }

  updatePassword(id: string, password: string) {
    return this._usersRepository.updatePassword(id, password);
  }

  getPersonal(userId: string) {
    return this._usersRepository.getPersonal(userId);
  }

  changePersonal(userId: string, body: UserDetailDto) {
    return this._usersRepository.changePersonal(userId, body);
  }

  getEmailNotifications(userId: string) {
    return this._usersRepository.getEmailNotifications(userId);
  }

  updateEmailNotifications(userId: string, body: EmailNotificationsDto) {
    return this._usersRepository.updateEmailNotifications(userId, body);
  }

  updateTimezone(userId: string, body: TimezoneDto) {
    return this._usersRepository.updateTimezone(userId, body);
  }

  // Asked on the hosted Postiz only (billing on), never on a self-hosted
  // install. Every user is asked on the same schedule, whatever their posts
  // did: review platforms don't allow asking only the customers who are happy
  private reviewAskSettings() {
    return {
      url: process.env.STRIPE_PUBLISHABLE_KEY
        ? 'https://www.trustpilot.com/evaluate/postiz.com'
        : '',
      platform: 'Trustpilot',
      firstDays: 30,
      intervalDays: 30,
      maxPerYear: 3,
    };
  }

  // The email links work without a login, they are signed for the user
  private reviewAskSignature(userId: string) {
    return createHmac('sha256', process.env.JWT_SECRET!)
      .update(`review-ask:${userId}`)
      .digest('hex');
  }

  private reviewAskLink(userId: string, action: 'review' | 'stop') {
    const params = new URLSearchParams({
      user: userId,
      sig: this.reviewAskSignature(userId),
    });
    return `${
      process.env.FRONTEND_URL
    }/review-ask/${action}?${params.toString()}`;
  }

  // Not clicked or opted out, and the user is old enough to be asked
  private reviewAskOpen(
    user: Awaited<ReturnType<UsersRepository['getReviewAsk']>>,
    firstDays: number
  ) {
    return (
      !!user &&
      !user.reviewClickedAt &&
      !user.reviewOptOutAt &&
      dayjs(user.createdAt).add(firstDays, 'day').isBefore(dayjs())
    );
  }

  async getReviewAsk(userId: string) {
    const { url, platform, firstDays } = this.reviewAskSettings();
    if (!url) {
      return { show: false };
    }

    const user = await this._usersRepository.getReviewAsk(userId);
    const show =
      this.reviewAskOpen(user, firstDays) && !user!.reviewBannerClosedAt;

    return show ? { show, platform, url } : { show: false };
  }

  setReviewAsk(userId: string, body: ReviewAskDto) {
    return this._usersRepository.setReviewAsk(
      userId,
      body.action === 'review' ? 'reviewClickedAt' : 'reviewBannerClosedAt'
    );
  }

  // Sent by the page that the links of the review ask email open, null when
  // there is nothing to open
  async reviewAskLinkOpened(action: string, body: ReviewAskLinkDto) {
    const { url } = this.reviewAskSettings();
    if (!url || (action !== 'review' && action !== 'stop')) {
      return null;
    }

    const expected = Buffer.from(this.reviewAskSignature(body.user));
    const received = Buffer.from(body.sig);
    const valid =
      expected.length === received.length &&
      timingSafeEqual(expected, received);

    if (valid) {
      await this._usersRepository.setReviewAsk(
        body.user,
        action === 'review' ? 'reviewClickedAt' : 'reviewOptOutAt'
      );
    }

    // a link that doesn't check out still takes the user to the review page
    return action === 'review' ? { url } : { done: valid };
  }

  // Claims the ask for the digest email and returns the block added at its
  // bottom, empty when the user is not due. It never throws, the digest is
  // sent anyway.
  async claimReviewAskEmail(userId: string) {
    const { url, platform, firstDays, intervalDays, maxPerYear } =
      this.reviewAskSettings();
    if (!url) {
      return '';
    }

    try {
      const user = await this._usersRepository.getReviewAsk(userId);
      if (!this.reviewAskOpen(user, firstDays)) {
        return '';
      }

      const lastAsked = user!.reviewAskedAt ? dayjs(user!.reviewAskedAt) : null;
      if (lastAsked && lastAsked.add(intervalDays, 'day').isAfter(dayjs())) {
        return '';
      }

      // The count starts over a year after the last ask
      const count =
        lastAsked && lastAsked.add(1, 'year').isAfter(dayjs())
          ? user!.reviewAskCount
          : 0;
      if (count >= maxPerYear) {
        return '';
      }

      if (
        !(await this._usersRepository.claimReviewAsk(
          userId,
          user!.reviewAskedAt,
          count + 1
        ))
      ) {
        return '';
      }

      return `
      <div style="margin-top: 32px; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">
        <div style="font-size: 16px; font-weight: 600; color: #1f2937; margin-bottom: 4px;">How is Postiz working for you?</div>
        <div style="font-size: 14px; color: #4b5563; margin-bottom: 16px;">We'd love an honest review on ${platform}. It takes about 2 minutes.</div>
        <a href="${this.reviewAskLink(
          userId,
          'review'
        )}" style="display: inline-block; padding: 8px 16px; border: 1px solid #612bd3; border-radius: 6px; color: #612bd3; font-size: 14px; font-weight: 500; text-decoration: none;">Review us on ${platform}</a>
        <div style="margin-top: 12px; font-size: 12px;">
          <a href="${this.reviewAskLink(
            userId,
            'stop'
          )}" style="color: #6b7280;">Don't ask me again</a>
        </div>
      </div>
      `;
    } catch (err) {
      this._logger.error(`Could not prepare the review ask of ${userId}`, err);
      return '';
    }
  }
}
