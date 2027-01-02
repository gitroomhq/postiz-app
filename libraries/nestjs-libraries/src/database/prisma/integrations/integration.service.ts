import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import {
  AnalyticsData,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { Integration, Organization } from '@prisma/client';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import dayjs from 'dayjs';
import { timer } from '@gitroom/helpers/utils/timer';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import {
  NotEnoughScopes,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import { difference, isObject, isPlainObject, uniq, uniqBy } from 'lodash';
import utc from 'dayjs/plugin/utc';
import { AutopostRepository } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { TemporalService } from 'nestjs-temporal-core';
import { randomBytes } from 'crypto';
import { ApplicationFailure } from '@temporalio/common';
import {
  EncryptionService,
  integrationEncryptedFields,
} from '@gitroom/nestjs-libraries/services/encryption.service';

dayjs.extend(utc);

@Injectable()
export class IntegrationService {
  private storage = UploadFactory.createStorage();
  constructor(
    private _integrationRepository: IntegrationRepository,
    private _autopostsRepository: AutopostRepository,
    private _integrationManager: IntegrationManager,
    private _notificationService: NotificationService,
    @Inject(forwardRef(() => RefreshIntegrationService))
    private _refreshIntegrationService: RefreshIntegrationService,
    private _temporalService: TemporalService,
    private _encryptionService: EncryptionService,
    private _mediaRepository: MediaRepository
  ) {}

  async changeActiveCron(orgId: string) {
    const data = await this._autopostsRepository.getAutoposts(orgId);

    for (const item of data.filter((f) => f.active)) {
      try {
        await this._temporalService.terminateWorkflow(`autopost-${item.id}`);
      } catch (err) {}
    }

    return true;
  }

  getMentions(platform: string, q: string) {
    return this._integrationRepository.getMentions(platform, q);
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    return this._integrationRepository.insertMentions(platform, mentions);
  }

  async setTimes(
    orgId: string,
    integrationId: string,
    times: IntegrationTimeDto
  ) {
    return this._integrationRepository.setTimes(orgId, integrationId, times);
  }

  updateProviderSettings(org: string, id: string, additionalSettings: string) {
    return this._integrationRepository.updateProviderSettings(
      org,
      id,
      additionalSettings
    );
  }

  checkPreviousConnections(org: string, id: string) {
    return this._integrationRepository.checkPreviousConnections(org, id);
  }

  async createOrUpdateIntegration(
    additionalSettings:
      | {
          title: string;
          description: string;
          type: 'checkbox' | 'text' | 'textarea';
          value: any;
          regex?: string;
        }[]
      | undefined,
    oneTimeToken: boolean,
    org: string,
    name: string,
    picture: string | undefined,
    type: 'article' | 'social',
    internalId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn?: number,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string,
    rootInternalId?: string,
    expectedRootInternalId?: string | null
  ) {
    // a refresh passes the picture the channel had when it was read, the
    // channel keeps the one it has now. A connect can pass a stored file of
    // another organization and needs its own copy
    const isRefresh = expectedRootInternalId !== undefined;
    const keepPicture =
      !!picture &&
      picture.indexOf('imagedelivery.net') > -1 &&
      !this.storage.isStoredUrl(picture);
    const uploadedPicture =
      picture && !(isRefresh && this.storage.isStoredUrl(picture))
        ? keepPicture
          ? picture
          : await this.storage.uploadSimple(picture).catch((err) => {
              console.log('Failed to upload profile picture:', picture, err);
              return undefined;
            })
        : undefined;
    if (uploadedPicture && !keepPicture) {
      await this._mediaRepository.saveHiddenFile(org, uploadedPicture);
    }
    const previous = uploadedPicture
      ? await this._integrationRepository
          .getChannelPicture(org, internalId)
          .catch(() => null)
      : null;

    const saved = await this._integrationRepository.createOrUpdateIntegration(
      additionalSettings,
      oneTimeToken,
      org,
      name,
      uploadedPicture,
      type,
      internalId,
      provider,
      token,
      refreshToken,
      expiresIn,
      username,
      isBetweenSteps,
      refresh,
      timezone,
      customInstanceDetails,
      rootInternalId,
      expectedRootInternalId
    );
    await this.removeChannelPicture(org, previous);

    return saved;
  }

  // The stored picture of a channel that was deleted or got another one. Never
  // throws, the channel itself is already saved
  private async removeChannelPicture(
    org: string,
    channel: Pick<Integration, 'picture' | 'providerIdentifier'> | null
  ) {
    const picture = channel?.picture;
    // a link with imagedelivery.net was kept as it was sent, it is not our copy
    if (
      !picture ||
      !this.storage.isStoredUrl(picture) ||
      picture.indexOf('imagedelivery.net') > -1
    ) {
      return;
    }

    try {
      // a picture the user can change is a link the user sent, the file can
      // belong to the media library or to someone else
      if (
        this._integrationManager.getSocialIntegration(
          channel.providerIdentifier
        )?.changeProfilePicture ||
        (await this._integrationRepository.isPictureInUse(org, picture))
      ) {
        return;
      }

      await this.storage.removeFile(picture);
      await this._integrationRepository.clearPictureOfDeletedChannels(
        org,
        picture
      );
    } catch (err) {
      console.error(`Could not remove the channel picture ${picture}:`, err);
    }
  }

  saveScopes(org: string, id: string, scopes: string[]) {
    return this._integrationRepository.saveScopes(org, id, scopes);
  }

  // Channels connected before their permissions were saved: the platform is
  // asked what their token has, in the background and once a day at most per
  // channel, so a channel that already has a permission is not asked to
  // reconnect for it. Only when a feature needs them (automations).
  async fillMissingScopes(
    org: string,
    integrations: Pick<
      Integration,
      'id' | 'scopes' | 'providerIdentifier' | 'disabled' | 'refreshNeeded'
    >[]
  ) {
    if (!automationsEnabled()) {
      return;
    }

    for (const integration of integrations) {
      if (
        integration.scopes ||
        integration.disabled ||
        integration.refreshNeeded ||
        !this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        )?.grantedScopes
      ) {
        continue;
      }

      try {
        if (
          !(await ioRedis.set(
            `fill_scopes:${integration.id}`,
            '1',
            'EX',
            86400,
            'NX'
          ))
        ) {
          continue;
        }

        const full = await this._integrationRepository.getIntegrationById(
          org,
          integration.id
        );
        if (!full || full.scopes || full.deletedAt) {
          continue;
        }

        const scopes = await this._integrationManager.getSocialIntegration(
          full.providerIdentifier
        ).grantedScopes!(full);
        if (scopes?.length) {
          await this._integrationRepository.fillScopes(org, full.id, scopes);
        }
      } catch (err) {
        /** tried again tomorrow **/
      }
    }
  }

  // The permissions a channel has: the ones it was connected with, or for
  // channels connected before they were saved, the required ones (a connect
  // without them fails) except those a reconnect feature needs: these were
  // added after it was connected
  getGrantedScopes(integration: Pick<Integration, 'scopes' | 'providerIdentifier'>) {
    try {
      const scopes = JSON.parse(integration.scopes || 'null');
      if (Array.isArray(scopes)) {
        return scopes as string[];
      }
    } catch (err) {
      /** saved before **/
    }

    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    return (provider?.scopes || []).filter(
      (scope) =>
        !(provider?.features || []).some(
          (feature) =>
            feature.pages?.length && feature.scopes.includes(scope)
        )
    );
  }

  // A channel that works but would gain features from a reconnect
  reconnectSuggested(
    integration: Pick<
      Integration,
      | 'scopes'
      | 'providerIdentifier'
      | 'disabled'
      | 'refreshNeeded'
      | 'inBetweenSteps'
      | 'internalId'
      | 'rootInternalId'
    >
  ) {
    return (
      !integration.disabled &&
      !integration.refreshNeeded &&
      !this.needsPageSelection(
        integration,
        this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        )
      ) &&
      !!this.missingFeatures(integration).length
    );
  }

  // The features a reconnect would add to a channel
  missingFeatures(integration: Pick<Integration, 'scopes' | 'providerIdentifier'>) {
    const granted = this.getGrantedScopes(integration);
    return (
      this._integrationManager.getSocialIntegration(
        integration.providerIdentifier
      )?.features || []
    )
      .filter(
        (feature) =>
          feature.pages?.length &&
          !feature.scopes.every((s) => granted.includes(s))
      )
      .map(({ key, title, description, pages }) => ({
        key,
        title,
        description,
        pages,
      }));
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integrationRepository.updateIntegrationGroup(org, id, group);
  }

  updateOnCustomerName(org: string, id: string, name: string) {
    return this._integrationRepository.updateOnCustomerName(org, id, name);
  }

  getIntegrationsList(org: string) {
    return this._integrationRepository.getIntegrationsList(org);
  }

  getChannelHealth(org: string, includeDeleted = false) {
    return this._integrationRepository.getChannelHealth(org, includeDeleted);
  }

  // Only for providers that cannot post without a selected page: the channel
  // is still in between steps, or its internalId still equals the account id
  // because a token refresh flipped inBetweenSteps off
  needsPageSelection(
    integration: Pick<
      Integration,
      'inBetweenSteps' | 'internalId' | 'rootInternalId'
    >,
    provider: SocialProvider
  ) {
    return (
      !!provider?.pageRequiredToPost &&
      (integration.inBetweenSteps ||
        this.pageNeverSelected(integration, provider))
    );
  }

  // Unlike needsPageSelection, a channel that already holds its page id is not
  // caught when inBetweenSteps was left on. Same check postSocial does
  pageNeverSelected(
    integration: Pick<Integration, 'internalId' | 'rootInternalId'>,
    provider: SocialProvider
  ) {
    return (
      !!provider?.pageRequiredToPost &&
      !!integration.rootInternalId &&
      integration.internalId === integration.rootInternalId &&
      !provider.isPageId?.(integration.internalId)
    );
  }

  getIntegrationForOrder(id: string, order: string, user: string, org: string) {
    return this._integrationRepository.getIntegrationForOrder(
      id,
      order,
      user,
      org
    );
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integrationRepository.updateCustomName(org, id, name);
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integrationRepository.updateNameAndUrl(id, name, url);
  }

  getIntegrationById(org: string, id: string) {
    return this._integrationRepository.getIntegrationById(org, id);
  }

  getIntegrationByInternalId(org: string, internalId: string) {
    return this._integrationRepository.getIntegrationByInternalId(
      org,
      internalId
    );
  }

  async refreshToken(provider: SocialProvider, refresh: string) {
    try {
      const { refreshToken, accessToken, expiresIn } =
        await provider.refreshToken(refresh);

      if (!refreshToken || !accessToken || !expiresIn) {
        return false;
      }

      return { refreshToken, accessToken, expiresIn };
    } catch (e) {
      return false;
    }
  }

  async disconnectChannel(orgId: string, integration: Integration, err = '') {
    await this._integrationRepository.disconnectChannel(orgId, integration.id);
    await this.informAboutRefreshError(orgId, integration, err);
  }

  // A reconnect that came back from a different provider (MIGRATE_PROVIDERS):
  // match the disconnected channel by profile and move it to the new provider
  // in place, so scheduled posts, settings and customers survive. Throws the
  // same error as a mismatched reconnect when the migration is not configured
  // or the user connected a different account.
  async migrateIntegration(
    org: string,
    oldInternalId: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const existing = await this._integrationRepository.getIntegrationByInternalId(
      org,
      oldInternalId
    );

    if (!existing) {
      throw new NotEnoughScopes(
        'Please refresh the channel that needs to be refreshed'
      );
    }

    if (
      this._integrationManager.getMigrationTarget(
        existing.providerIdentifier
      ) !== newProvider
    ) {
      throw new NotEnoughScopes(
        `Please connect the same account (@${existing.profile}) that needs to be refreshed`
      );
    }

    const oldProvider = this._integrationManager.getSocialIntegration(
      existing.providerIdentifier
    );

    if (!oldProvider.migrationMatch(auth, existing)) {
      throw new NotEnoughScopes(
        `Please connect the same account (@${existing.profile}) that needs to be refreshed`
      );
    }

    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      throw new NotEnoughScopes(
        'This account is already connected as another channel, please delete one of them first'
      );
    }

    return this._integrationRepository.migrateIntegration(
      org,
      existing.id,
      auth.id,
      newProvider,
      existing.rootInternalId === existing.internalId
        ? auth.id
        : existing.rootInternalId
    );
  }

  // A fresh connect of a migration target (MIGRATE_PROVIDERS) for an account
  // the org already has on the source provider: adopt that channel instead of
  // creating a confusing duplicate - the channel is migrated in place exactly
  // like a reconnect, and the follow-up upsert stores the fresh tokens. A no-op
  // when nothing matches, so a genuinely new account still creates a channel.
  async migrateIntegrationOnConnect(
    org: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const sources = this._integrationManager.getMigrationSources(newProvider);
    if (
      !sources.length ||
      this._integrationManager.getSocialIntegration(newProvider).isBetweenSteps
    ) {
      return;
    }

    // the account already exists on the new provider: the normal upsert
    // updates it, nothing to adopt
    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      return;
    }

    const existing = (
      await this._integrationRepository.getIntegrationsList(org)
    ).find(
      (p) =>
        sources.includes(p.providerIdentifier) &&
        this._integrationManager
          .getSocialIntegration(p.providerIdentifier)
          .migrationMatch(auth, p)
    );

    if (!existing) {
      return;
    }

    return this._integrationRepository.migrateIntegration(
      org,
      existing.id,
      auth.id,
      newProvider,
      existing.rootInternalId === existing.internalId
        ? auth.id
        : existing.rootInternalId
    );
  }

  async informAboutRefreshError(
    orgId: string,
    integration: Integration,
    err = ''
  ) {
    // some names are split in two lines, e.g. "Instagram\n(Standalone)"
    const platform =
      this._integrationManager
        .getSocialIntegration(integration.providerIdentifier)
        ?.name.replace('\n', ' ') || integration.providerIdentifier;
    // the notification already ends with "Please reconnect it"
    const cause = err
      .trim()
      .replace(
        /(^|[,.] (After that, )?)please re-?(connect|authenticate)( (your|the|this) [\w ]*(account|channel))?\.?$/i,
        ''
      );
    const reason = cause
      ? ` Reason: ${cause}${/[.!?]$/.test(cause) ? '' : '.'}`
      : '';

    await this._notificationService.inAppNotification(
      orgId,
      `Your ${platform} channel was disconnected`,
      `Your ${platform} channel "${integration.customName || integration.name}" was disconnected.${reason} Please reconnect it: ${process.env.FRONTEND_URL}/launches`,
      true,
      false,
      'info'
    );
  }

  async refreshNeeded(org: string, id: string) {
    return this._integrationRepository.refreshNeeded(org, id);
  }

  async setBetweenRefreshSteps(id: string) {
    return this._integrationRepository.setBetweenRefreshSteps(id);
  }

  async refreshTokens() {
    const integrations = await this._integrationRepository.needsToBeRefreshed();
    for (const integration of integrations) {
      const provider = this._integrationManager.getSocialIntegration(
        integration.providerIdentifier
      );

      const data = await this.refreshToken(provider, integration.refreshToken!);

      if (!data) {
        const flagged = await this._integrationRepository.refreshNeeded(
          integration.organizationId,
          integration.id
        );
        if (flagged) {
          await this.informAboutRefreshError(
            integration.organizationId,
            integration
          );
        }
        continue;
      }

      const { refreshToken, accessToken, expiresIn } = data;

      await this.createOrUpdateIntegration(
        undefined,
        // a root that is a page id (older channels) names no login: other
        // organizations' channels of that page can belong to other logins
        !!provider.oneTimeToken &&
          !provider.isPageId?.(integration.rootInternalId || ''),
        integration.organizationId,
        integration.name,
        undefined,
        'social',
        integration.internalId,
        integration.providerIdentifier,
        accessToken,
        refreshToken,
        expiresIn,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        // stored only if no reconnect moved the channel meanwhile
        integration.rootInternalId
      );
    }
  }

  async disableChannel(org: string, id: string) {
    return this._integrationRepository.disableChannel(org, id);
  }

  async enableChannel(org: string, totalChannels: number, id: string) {
    const integrations = (
      await this._integrationRepository.getIntegrationsList(org)
    ).filter((f) => !f.disabled);
    if (
      !!process.env.STRIPE_PUBLISHABLE_KEY &&
      integrations.length >= totalChannels
    ) {
      throw new Error('You have reached the maximum number of channels');
    }

    return this._integrationRepository.enableChannel(org, id);
  }

  async getPostsForChannel(org: string, id: string) {
    return this._integrationRepository.getPostsForChannel(org, id);
  }

  async deleteChannel(org: string, id: string) {
    const deleted = await this._integrationRepository.deleteChannel(org, id);
    await this.removeChannelPicture(org, deleted);

    return { id: deleted.id };
  }

  async disableIntegrations(org: string, totalChannels: number) {
    return this._integrationRepository.disableIntegrations(org, totalChannels);
  }

  async enableAllIntegrations(org: string) {
    return this._integrationRepository.enableAllIntegrations(org);
  }

  async checkForDeletedOnceAndUpdate(org: string, page: string) {
    return this._integrationRepository.checkForDeletedOnceAndUpdate(org, page);
  }

  // The page a user picks is a flat object of ids. Each provider names its
  // fields differently, so there is no DTO to check it and it is checked here.
  // A list of strings is let through: the callback's query parameters travel
  // with the selection, and a repeated one arrives as a list.
  private isPageSelection(page: any) {
    return (
      isPlainObject(page) &&
      !Object.values(page).some(
        (value) =>
          isObject(value) &&
          !(Array.isArray(value) && value.every((v) => typeof v === 'string'))
      )
    );
  }

  async saveProviderPage(org: string, id: string, data: any) {
    if (!this.isPageSelection(data)) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }

    const getIntegration = await this._integrationRepository.getIntegrationById(
      org,
      id
    );
    if (!getIntegration) {
      throw new HttpException('Integration not found', HttpStatus.NOT_FOUND);
    }
    const provider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    if (
      !getIntegration.inBetweenSteps &&
      !this.needsPageSelection(getIntegration, provider)
    ) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }

    if (!provider.fetchPageInformation) {
      throw new HttpException(
        'Provider does not support page selection',
        HttpStatus.BAD_REQUEST
      );
    }

    const getIntegrationInformation = await provider.fetchPageInformation(
      getIntegration.token,
      data
    );

    // a page the login cannot read comes back without an id
    if (!getIntegrationInformation?.id) {
      throw new HttpException(
        'This page could not be loaded, please try again',
        HttpStatus.BAD_REQUEST
      );
    }

    await this.checkForDeletedOnceAndUpdate(
      org,
      String(getIntegrationInformation.id)
    );

    // The account is already a channel of another provider (the other login
    // of the same platform): updateIntegration only takes over a channel of
    // the same provider, the save would fail on the unique account id
    const connected =
      await this._integrationRepository.getIntegrationByInternalId(
        org,
        String(getIntegrationInformation.id)
      );
    if (
      connected &&
      connected.id !== id &&
      connected.providerIdentifier !== getIntegration.providerIdentifier
    ) {
      throw new HttpException(
        'This account is already connected as another channel, please delete one of them first',
        HttpStatus.BAD_REQUEST
      );
    }

    const previous = await this._integrationRepository
      .getChannelPicture(org, String(getIntegrationInformation.id))
      .catch(() => null);
    const saved = await this._integrationRepository.updateIntegration(
      id,
      {
        picture: getIntegrationInformation.picture,
        internalId: String(getIntegrationInformation.id),
        organizationId: org,
        name: getIntegrationInformation.name,
        inBetweenSteps: false,
        token: getIntegrationInformation.access_token,
        profile: getIntegrationInformation.username,
      },
      getIntegration
    );

    if (!saved) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }

    if (saved.picture) {
      await this._mediaRepository.saveHiddenFile(org, saved.picture);
      // the picture of the login, and of the channel when it was reconnected
      await this.removeChannelPicture(org, getIntegration);
      await this.removeChannelPicture(org, previous);
    }

    return { success: true };
  }

  // Several pages of one login (multiAdd providers). The login's row takes
  // the first page that is not a channel yet and is saved last; every other
  // page gets a copy of it, made and saved one by one while it still holds
  // the login's token. A page that is already a channel of the workspace is a
  // reconnect: its save updates that channel and drops the copy, so it needs
  // no free slot. A page that fails leaves the others saved.
  async saveProviderPages(
    org: string,
    id: string,
    allPages: any[],
    canAddChannel: () => Promise<boolean>
  ) {
    if (allPages.length > 100) {
      throw new HttpException('Too many pages selected', HttpStatus.BAD_REQUEST);
    }
    if (
      !allPages.length ||
      !allPages.every((page) => this.isPageSelection(page))
    ) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }
    const pages = uniqBy(allPages, (page) => JSON.stringify(page));

    const getIntegration = await this._integrationRepository.getIntegrationById(
      org,
      id
    );
    if (!getIntegration) {
      throw new HttpException('Integration not found', HttpStatus.NOT_FOUND);
    }
    const provider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );
    if (
      !provider.multiAdd ||
      !provider.fetchPageInformation ||
      !this.needsPageSelection(getIntegration, provider)
    ) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }

    // one page at a time, the provider rate-limits the login's token
    const connected: boolean[] = [];
    const loaded: boolean[] = [];
    for (const page of pages) {
      try {
        const information = await provider.fetchPageInformation(
          getIntegration.token,
          page
        );
        const existing = information?.id
          ? await this._integrationRepository.getIntegrationByInternalId(
              org,
              String(information.id)
            )
          : null;
        // a disconnected channel holds no slot, reviving it needs one
        const isConnected = !!existing && !existing.refreshNeeded;
        loaded.push(!!information?.id);
        connected.push(isConnected);
      } catch (err) {
        loaded.push(false);
        connected.push(false);
      }
    }

    const firstNew = loaded.findIndex((ok, i) => ok && !connected[i]);
    const own =
      firstNew > -1 ? firstNew : Math.max(0, loaded.indexOf(true));
    const failed: { index: number; error: string }[] = [];
    const fail = (index: number, err: any) =>
      failed.push({
        index,
        error: err instanceof HttpException ? err.message : 'Could not add page',
      });

    for (let i = 0; i < pages.length; i++) {
      if (i === own) {
        continue;
      }
      let copy: { id: string } | null = null;
      try {
        if (!connected[i] && !(await canAddChannel())) {
          failed.push({
            index: i,
            error: 'The channel limit of your plan was reached',
          });
          continue;
        }
        copy = await this._integrationRepository.copyInBetweenIntegration(
          org,
          id
        );
        if (!copy) {
          fail(i, null);
          continue;
        }
        await this.saveProviderPage(org, copy.id, pages[i]);
      } catch (err) {
        if (copy) {
          await this._integrationRepository
            .removeInBetweenIntegration(org, copy.id)
            .catch(() => null);
        }
        fail(i, err);
      }
    }

    try {
      await this.saveProviderPage(org, id, pages[own]);
    } catch (err) {
      fail(own, err);
    }

    return { success: !failed.length, failed };
  }

  // Connect links (public API): the link opens a Postiz page that explains what
  // connecting the channel means, and only from there the person is sent to
  // the platform. Like the invite links of the dashboard, only providers that
  // connect with a plain redirect can be linked.
  async createConnectLink(
    org: string,
    integration: string,
    redirectUrl?: string,
    allowMultiple?: boolean
  ) {
    if (
      !this._integrationManager
        .getAllowedSocialsIntegrations()
        .includes(integration) ||
      this._integrationManager.isHiddenProvider(integration)
    ) {
      throw new HttpException('Integration not allowed', HttpStatus.BAD_REQUEST);
    }

    if (
      !this._integrationManager
        .getLinkableSocialsIntegrations()
        .includes(integration)
    ) {
      throw new HttpException(
        'This integration cannot be connected with a link',
        HttpStatus.BAD_REQUEST
      );
    }

    const token = randomBytes(32).toString('hex');
    await ioRedis.set(
      `connectLink:${token}`,
      JSON.stringify({
        org,
        integration,
        redirectUrl,
        allowMultiple: !!allowMultiple,
        redirectTo: redirectUrl
          ? this.connectLinkRedirectHost(redirectUrl)
          : undefined,
      }),
      'EX',
      3600
    );

    return { url: `${process.env.FRONTEND_URL}/integrations/connect/${token}` };
  }

  // The browser is sent to this URL with the result added to its query string,
  // and the page shows its host: it has to be http(s), parse the way a browser
  // reads it and carry no fragment
  private connectLinkRedirectHost(redirectUrl: string) {
    try {
      const { protocol, host } = new URL(redirectUrl);
      if (
        ['http:', 'https:'].includes(protocol) &&
        !redirectUrl.includes('#')
      ) {
        return host;
      }
    } catch (err) {}

    throw new HttpException(
      'The redirect URL must be an http(s) URL without a fragment',
      HttpStatus.BAD_REQUEST
    );
  }

  private async loadConnectLink(token: string) {
    const link = JSON.parse(
      (await ioRedis.get(`connectLink:${token}`)) || 'null'
    ) as {
      org: string;
      integration: string;
      redirectUrl?: string;
      allowMultiple?: boolean;
      redirectTo?: string;
    } | null;
    if (!link) {
      throw new HttpException(
        'This connection link expired, please ask for a new one',
        HttpStatus.NOT_FOUND
      );
    }
    return link;
  }

  // The organization the channel is added to, the controller checks its plan
  async getConnectLinkOrganization(token: string) {
    return (await this.loadConnectLink(token)).org;
  }

  // What the page shows: the platform, and where the person ends up afterwards
  async getConnectLink(token: string) {
    const { integration, redirectTo } = await this.loadConnectLink(token);
    const provider = this._integrationManager.getSocialIntegration(integration);
    return {
      identifier: provider.identifier,
      name: provider.name,
      ...(redirectTo ? { redirectTo } : {}),
    };
  }

  // The person agreed: from here it is the same flow as connecting from the
  // dashboard, the platform sends them back to /integrations/social/:provider.
  // The link stays valid until it expires, so they can come back and try again
  async startConnectLink(token: string, browser: string) {
    const { org, integration, redirectUrl, allowMultiple } =
      await this.loadConnectLink(token);
    const provider = this._integrationManager.getSocialIntegration(integration);

    try {
      const { codeVerifier, state, url } = await provider.generateAuthUrl();

      await ioRedis.set(`organization:${state}`, org, 'EX', 3600);
      await ioRedis.set(`login:${state}`, codeVerifier, 'EX', 3600);
      await ioRedis.set(`browser:${state}`, browser, 'EX', 3600);
      await ioRedis.set(`provider:${state}`, provider.identifier, 'EX', 3600);
      if (redirectUrl) {
        await ioRedis.set(`redirect:${state}`, redirectUrl, 'EX', 3600);
      }
      if (!allowMultiple) {
        await ioRedis.set(`singlePage:${state}`, '1', 'EX', 3600);
      }

      return { url };
    } catch (err) {
      throw new HttpException(
        'Failed to generate auth URL',
        HttpStatus.INTERNAL_SERVER_ERROR
      );
    }
  }

  async checkAnalytics(
    org: Organization,
    integration: string,
    date: string,
    forceRefresh = false,
    cause = ''
  ): Promise<AnalyticsData[]> {
    // Days to load, missing or invalid on some public API calls (same default as the app)
    const days = Number(date) > 0 ? Number(date) : 7;
    const getIntegration = await this.getIntegrationById(org.id, integration);

    if (!getIntegration) {
      throw new Error('Invalid integration');
    }

    if (getIntegration.type !== 'social') {
      return [];
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    // A deleted channel is neither refreshed nor called
    if (getIntegration.deletedAt) {
      return [];
    }

    if (
      (dayjs(getIntegration?.tokenExpiration).isBefore(dayjs()) &&
        !integrationProvider.noRefreshBeforeCall) ||
      forceRefresh
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration,
        cause
      );
      if (!data) {
        return [];
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this.disconnectChannel(org.id, getIntegration);
        return [];
      }
    }

    const getIntegrationData = await ioRedis.get(
      `integration:${org.id}:${integration}:${days}`
    );
    if (getIntegrationData) {
      return JSON.parse(getIntegrationData);
    }

    if (integrationProvider.analytics) {
      try {
        const loadAnalytics = await integrationProvider.analytics(
          getIntegration.internalId,
          getIntegration.token,
          days
        );

        // The same window one period earlier, for the comparison, when the
        // provider can load it, for the ranges the app offers and only when
        // there is something to compare. Otherwise no comparison.
        const previousAnalytics =
          integrationProvider.analyticsPreviousPeriod &&
          loadAnalytics?.length &&
          integrationProvider.analyticsDays?.().includes(days)
            ? await integrationProvider
                .analytics(
                  getIntegration.internalId,
                  getIntegration.token,
                  days,
                  days
                )
                .catch((): AnalyticsData[] => [])
            : [];

        const analytics = this.withPeriodTotals(
          loadAnalytics,
          previousAnalytics,
          days
        );

        await ioRedis.set(
          `integration:${org.id}:${integration}:${days}`,
          JSON.stringify(analytics),
          'EX',
          !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
            ? 1
            : // an empty result can be a failed request, don't keep it for long
              (analytics.length && integrationProvider.analyticsCache?.()) ||
                3600
        );
        return analytics;
      } catch (e) {
        if (e instanceof RefreshToken) {
          return this.checkAnalytics(org, integration, date, true, e.message);
        }
      }
    }

    return [];
  }

  // Analytics loaded before a reconnect can be empty or miss metrics
  async clearAnalyticsCache(org: string, integration: string, days: number[]) {
    await Promise.all(
      days.map((day) => ioRedis.del(`integration:${org}:${integration}:${day}`))
    );
  }

  // Each metric's value for the whole period (the sum of its points, their
  // average or the latest one, as the provider says), and the same value one
  // period earlier when it was loaded
  withPeriodTotals(
    analytics: AnalyticsData[],
    previous: AnalyticsData[] = [],
    days = 0
  ): AnalyticsData[] {
    return (analytics || []).map((metric) => {
      const total = this.periodTotal(metric);
      const earlier = previous.find((p) => p.label === metric.label);

      // Platforms that report days late (YouTube, LinkedIn followers) return
      // fewer days for the current period: compare the same number of days
      // from the start of each period, not a full period with a partial one
      const comparable =
        earlier &&
        metric.data?.length > 1 &&
        earlier.data?.length > metric.data.length
          ? { ...earlier, data: earlier.data.slice(0, metric.data.length) }
          : earlier;

      const before = days ? this.periodTotal(comparable) : undefined;

      return {
        ...metric,
        ...(total !== undefined ? { total } : {}),
        ...(before !== undefined
          ? {
              previous: {
                total: before,
                from: dayjs()
                  .subtract(days * 2, 'day')
                  .format('YYYY-MM-DD'),
                to: dayjs().subtract(days, 'day').format('YYYY-MM-DD'),
              },
            }
          : {}),
      };
    });
  }

  private periodTotal(metric?: AnalyticsData): string | undefined {
    const values = (metric?.data || [])
      .map((point) => Number(point.total))
      .filter((point) => Number.isFinite(point));

    if (!metric || !values.length) {
      return undefined;
    }

    if (metric.aggregation === 'latest') {
      return String(values[values.length - 1]);
    }

    const sum = values.reduce((all, point) => all + point, 0);
    if (metric.average || metric.aggregation === 'average') {
      return String(Math.round((sum / values.length) * 100) / 100);
    }

    return String(sum);
  }

  customers(orgId: string) {
    return this._integrationRepository.customers(orgId);
  }

  async updateCustomerName(orgId: string, id: string, name: string) {
    const exists = await this._integrationRepository.getCustomerByName(
      orgId,
      name
    );
    if (exists && exists.id !== id) {
      throw new HttpException(
        'A group with this name already exists',
        HttpStatus.BAD_REQUEST
      );
    }
    return this._integrationRepository.updateCustomerName(orgId, id, name);
  }

  getPlugsByIntegrationId(org: string, integrationId: string) {
    return this._integrationRepository.getPlugsByIntegrationId(
      org,
      integrationId
    );
  }

  async processInternalPlug(
    data: {
      post: string;
      originalIntegration: string;
      integration: string;
      plugName: string;
      orgId: string;
      delay: number;
      information: any;
    },
    forceRefresh = false
  ): Promise<any> {
    const originalIntegration =
      await this._integrationRepository.getIntegrationById(
        data.orgId,
        data.originalIntegration
      );

    const getIntegration = await this._integrationRepository.getIntegrationById(
      data.orgId,
      data.integration
    );

    if (!getIntegration || !originalIntegration) {
      return;
    }

    // the plug comes from the settings of the post: it has to be one of the
    // platform the post was published on
    if (
      !this._integrationManager
        .getInternalPlugs(originalIntegration.providerIdentifier)
        .internalPlugs.some((p: any) => p.identifier === data.plugName)
    ) {
      return;
    }

    const getAllInternalPlugs = this._integrationManager
      .getInternalPlugs(getIntegration.providerIdentifier)
      .internalPlugs.find((p: any) => p.identifier === data.plugName);

    if (!getAllInternalPlugs) {
      return;
    }

    const getSocialIntegration = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    // @ts-ignore
    await getSocialIntegration?.[getAllInternalPlugs.methodName]?.(
      getIntegration,
      originalIntegration,
      data.post,
      data.information
    );

    return;
  }

  async processPlugs(data: {
    plugId: string;
    postId: string;
    delay: number;
    totalRuns: number;
    currentRun: number;
  }) {
    const getPlugById = await this._integrationRepository.getPlug(data.plugId);
    if (!getPlugById) {
      return true;
    }

    const integration = this._integrationManager.getSocialIntegration(
      getPlugById.integration.providerIdentifier
    );

    // @ts-ignore
    const process = await integration[getPlugById.plugFunction](
      getPlugById.integration,
      data.postId,
      JSON.parse(getPlugById.data).reduce((all: any, current: any) => {
        all[current.name] = current.value;
        return all;
      }, {})
    );

    if (process) {
      return true;
    }

    if (data.totalRuns === data.currentRun) {
      return true;
    }

    return false;
  }

  async createOrUpdatePlug(
    orgId: string,
    integrationId: string,
    body: PlugDto
  ) {
    const { activated } = await this._integrationRepository.createOrUpdatePlug(
      orgId,
      integrationId,
      body
    );

    return {
      activated,
    };
  }

  async changePlugActivation(orgId: string, plugId: string, status: boolean) {
    const { id, integrationId, plugFunction } =
      await this._integrationRepository.changePlugActivation(
        orgId,
        plugId,
        status
      );

    return { id };
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._integrationRepository.getPlugs(orgId, integrationId);
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    const exisingData = await this._integrationRepository.loadExisingData(
      methodName,
      integrationId,
      id
    );
    const loadOnlyIds = exisingData.map((p) => p.value);
    return difference(id, loadOnlyIds);
  }

  // The tokens of a channel that came from a workflow. A workflow carries the
  // channel from one activity to the next, so an activity can get its tokens
  // encrypted (an activity handed them out that way) or plain (the workflow
  // started before the tokens were encrypted, or the install has no
  // encryption), and even one of each. Every activity that uses a token of a
  // channel it got from a workflow goes through here first; a plain token is
  // used as it is.
  async decryptTokens<T extends Partial<Integration>>(integration: T) {
    return integration
      ? this._encryptionService.decryptFields(
          integration,
          integrationEncryptedFields
        )
      : integration;
  }

  // One page of the encryptTokensWorkflow: encrypts the tokens that are still
  // stored plain. New tokens are already stored encrypted, this is for the
  // ones that were stored before the encryption.
  async encryptStoredTokens(afterId?: string) {
    if (!this._encryptionService.canEncrypt()) {
      // a configuration that has to change first, no retry will fix it
      throw ApplicationFailure.nonRetryable(
        'The encryption is off, set ENCRYPTION_PROVIDER and remove ENCRYPTION_READ_ONLY'
      );
    }

    const integrations = await this._integrationRepository.getPlainTokens(
      afterId
    );

    // A channel that cannot be encrypted is counted and skipped, it must not
    // stop all the channels after it
    let changed = 0;
    let failed = 0;
    for (const integration of integrations) {
      try {
        if (
          await this._integrationRepository.encryptStoredTokens(integration)
        ) {
          changed++;
        }
      } catch (err) {
        failed++;
        console.error(
          `Could not encrypt the stored tokens of integration ${integration.id}:`,
          (err as Error)?.message
        );
      }
    }

    return {
      changed,
      failed,
      lastId: integrations[integrations.length - 1]?.id,
    };
  }

  async findFreeDateTime(
    orgId: string,
    integrationsId?: string
  ): Promise<number[]> {
    const findTimes = await this._integrationRepository.getPostingTimes(
      orgId,
      integrationsId
    );
    return uniq(
      findTimes.reduce((all: any, current: any) => {
        return [
          ...all,
          ...JSON.parse(current.postingTimes).map(
            (p: { time: number }) => p.time
          ),
        ];
      }, [] as number[])
    );
  }
}
