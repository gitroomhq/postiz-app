import { HttpException, Injectable } from '@nestjs/common';
import { Provider, User } from '@prisma/client';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import dayjs from 'dayjs';
import { ForgotReturnPasswordDto } from '@gitroom/nestjs-libraries/dtos/auth/forgot-return.password.dto';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { NewsletterService } from '@gitroom/nestjs-libraries/newsletter/newsletter.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { TrackService } from '@gitroom/nestjs-libraries/track/track.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { isDisposableEmailDomain } from 'disposable-email-domains-js';
import { isFakeDomain } from 'fakefilter';
import { OrganizationDeletionService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.deletion.service';
import { BlockedDomainsService } from '@gitroom/nestjs-libraries/database/prisma/blocked-domains/blocked-domains.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

@Injectable()
export class AuthService {
  constructor(
    private _userService: UsersService,
    private _organizationService: OrganizationService,
    private _emailService: EmailService,
    private _providerManager: AuthProviderManager,
    private _attributionService: AttributionService,
    private _trackService: TrackService,
    private _paymentService: PaymentService,
    private _organizationDeletionService: OrganizationDeletionService,
    private _blockedDomainsService: BlockedDomainsService
  ) {}

  // both packages ship their list and match subdomains of a listed domain,
  // BLOCKED_EMAIL_DOMAINS and the super admins' list (/admin/blocked-domains)
  // do the same for the domains they don't have (yet)
  private async isBlockedEmail(email: string) {
    const domain = email.split('@').pop();

    return (
      (process.env.DISALLOW_DISPOSABLE_EMAILS === 'true' &&
        (isDisposableEmailDomain(domain) || !!isFakeDomain(domain))) ||
      (await this._blockedDomainsService.isBlockedDomain(domain))
    );
  }

  async canRegister(provider: string) {
    if (
      process.env.DISABLE_REGISTRATION !== 'true' ||
      provider === Provider.GENERIC
    ) {
      return true;
    }

    return (await this._organizationService.getCount()) === 0;
  }

  async routeAuth(
    provider: Provider,
    body: CreateOrgUserDto | LoginUserDto,
    ip: string,
    userAgent: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string },
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (provider === Provider.LOCAL) {
      if (process.env.DISALLOW_PLUS && body.email.includes('+')) {
        throw new Error('Email with plus sign is not allowed');
      }
      if (body instanceof CreateOrgUserDto) {
        body.email = body.email.toLowerCase();
        if (await this.isBlockedEmail(body.email)) {
          throw new Error('This email domain is not allowed');
        }
      }
      const user = await this._userService.getUserByEmail(body.email);
      if (body instanceof CreateOrgUserDto) {
        if (user) {
          throw new Error('Email already exists');
        }

        if (!(await this.canRegister(provider))) {
          throw new Error('Registration is disabled');
        }

        const create = await this._organizationService.createOrgAndUser(
          body,
          ip,
          userAgent
        );

        this._attributionService
          .lead(create.users[0].user, body.attribution)
          .catch((err) => {});

        this.trackRegistration(create.users[0].user, ip, userAgent, pixel);

        const addedOrg =
          addToOrg && typeof addToOrg !== 'boolean'
            ? await this._organizationService.addUserToOrg(
                create.users[0].user.id,
                addToOrg.id,
                addToOrg.orgId,
                addToOrg.role
              )
            : false;

        const obj = { addedOrg, jwt: await this.jwt(create.users[0].user) };
        await this._emailService.sendEmailSync(
          body.email,
          'Activate your account',
          `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${obj.jwt}">here</a> to activate your account`
        );
        return obj;
      }

      if (!user || !AuthChecker.comparePassword(body.password, user.password)) {
        throw new Error('Invalid user name or password');
      }

      // Existing user logging in with a valid team invite: join the inviting
      // org. Done BEFORE the activation gate on purpose, so a not-yet-activated
      // user still gets the membership recorded -- the same model as a brand-new
      // signup via invite, which is also added to the org while still
      // unactivated. Activation remains required to actually use it: the throw
      // below (and the auth middleware) keep an unactivated user out until they
      // verify their email.
      const addedOrg =
        addToOrg && typeof addToOrg !== 'boolean'
          ? await this._organizationService.addUserToOrg(
              user.id,
              addToOrg.id,
              addToOrg.orgId,
              addToOrg.role
            )
          : false;

      if (!user.activated) {
        throw new Error('User is not activated');
      }

      return { addedOrg, jwt: await this.jwt(user) };
    }

    const user = await this.loginOrRegisterProvider(
      provider,
      body as CreateOrgUserDto,
      ip,
      userAgent,
      pixel
    );

    const addedOrg =
      addToOrg && typeof addToOrg !== 'boolean'
        ? await this._organizationService.addUserToOrg(
            user.id,
            addToOrg.id,
            addToOrg.orgId,
            addToOrg.role
          )
        : false;
    return { addedOrg, jwt: await this.jwt(user) };
  }

  public getOrgFromCookie(cookie?: string) {
    if (!cookie) {
      return false;
    }

    try {
      const getOrg: any = AuthChecker.verifyJWT(cookie);
      if (
        typeof getOrg.orgId !== 'string' ||
        typeof getOrg.id !== 'string' ||
        !['USER', 'ADMIN'].includes(getOrg.role) ||
        !getOrg.timeLimit ||
        dayjs(getOrg.timeLimit).isBefore(dayjs())
      ) {
        return false;
      }

      return getOrg as {
        email: string;
        role: 'USER' | 'ADMIN';
        orgId: string;
        id: string;
      };
    } catch (err) {
      return false;
    }
  }

  private async loginOrRegisterProvider(
    provider: Provider,
    body: CreateOrgUserDto,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    const providerInstance = this._providerManager.getProvider(provider);
    const providerToken = await this.loadProviderToken(
      provider,
      body.providerToken
    );
    const providerUser = await providerInstance.getUser(providerToken);

    if (!providerUser || !providerUser.id) {
      throw new Error('Invalid provider token');
    }

    const user = await this._userService.getUserByProvider(
      providerUser.id,
      provider
    );
    if (user) {
      return user;
    }

    if (
      await this.isBlockedEmail((providerUser.email || '').toLowerCase())
    ) {
      throw new Error('This email domain is not allowed');
    }

    if (!(await this.canRegister(provider))) {
      throw new Error('Registration is disabled');
    }

    const create = await this._organizationService.createOrgAndUser(
      {
        company: body.company,
        email: providerUser.email,
        password: '',
        provider,
        providerId: providerUser.id,
        datafast_visitor_id: body.datafast_visitor_id,
      },
      ip,
      userAgent
    );

    this._track('register', providerUser.email, body.datafast_visitor_id).catch(
      (err) => {}
    );

    this._attributionService
      .lead(create.users[0].user, body.attribution)
      .catch((err) => {});

    this.trackRegistration(create.users[0].user, ip, userAgent, pixel);

    await NewsletterService.register(providerUser.email);

    try {
      if (providerInstance?.postRegistration) {
        await providerInstance.postRegistration(providerToken, create.id);
      }
    } catch (err) {
      // Don't fail registration if postRegistration fails
    }

    return create.users[0].user;
  }

  private async storeProviderToken(provider: string, token: string) {
    const id = makeSecureId(64);
    await ioRedis.set(`providerToken:${provider}:${id}`, token, 'EX', 3600);
    return id;
  }

  private async loadProviderToken(provider: string, id: string) {
    const token = await ioRedis.get(`providerToken:${provider}:${id}`);
    if (!token) {
      throw new Error('Invalid provider token');
    }

    return token;
  }

  private async _track(
    name: string,
    email: string,
    datafast_visitor_id: string
  ) {
    if (email && datafast_visitor_id && process.env.DATAFAST_API_KEY) {
      try {
        await fetch('https://datafa.st/api/v1/goals', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.DATAFAST_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            datafast_visitor_id: datafast_visitor_id,
            name: name,
            metadata: {
              email,
            },
          }),
        });
      } catch (err) {}
    }
  }

  // The web app's sign-up goes to the ads platforms from here, where the user
  // (and the email every platform matches with) exists, with the event id the
  // browser pixels get in the response
  private trackRegistration(
    user: User,
    ip: string,
    userAgent: string,
    pixel?: ReturnType<TrackService['identify']>
  ) {
    if (!pixel) {
      return;
    }

    this._trackService
      .track({
        eventId: pixel.uniqueId,
        event: TrackEnum.CompleteRegistration,
        ip,
        userAgent,
        user,
        identifiers: pixel.identifiers,
      })
      .catch((err) => {});
  }

  async forgot(email: string) {
    const user = await this._userService.getUserByEmail(email);
    if (!user || user.providerName !== Provider.LOCAL) {
      return false;
    }

    const resetValues = AuthChecker.signJWT(
      {
        id: user.id,
        type: 'forgot',
        expires: dayjs().add(20, 'minutes').format('YYYY-MM-DD HH:mm:ss'),
      },
      // it carries the user id, so it is only good for as long as the link
      { expiresIn: '20m' }
    );

    await this._emailService.sendEmailSync(
      user.email,
      'Reset your password',
      `You have requested to reset your password. <br />Click <a href="${process.env.FRONTEND_URL}/auth/forgot/${resetValues}">here</a> to reset your password<br />The link will expire in 20 minutes`
    );
  }

  async sendDeletionLink(user: User) {
    const expires = dayjs().add(24, 'hours');
    const token = AuthChecker.signJWT(
      {
        id: user.id,
        type: 'delete-account',
        expires: expires.toISOString(),
      },
      { expiresIn: '24h' }
    );

    const format = (timeZone: string) =>
      new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
        timeZoneName: 'short',
      }).format(expires.toDate());

    let validUntil: string;
    try {
      validUntil = format(user.timezoneName || 'UTC');
    } catch {
      // an unknown stored time zone name
      validUntil = format('UTC');
    }

    await this._emailService.sendEmailSync(
      user.email,
      'Confirm your account deletion',
      `You have asked us to delete your account (${user.email}).<br />To confirm, open <a href="${process.env.FRONTEND_URL}/delete-account/${token}">this link</a>, then click Delete Account.<br />This deletion link is valid until ${validUntil}. If it has expired, you can delete your account yourself from Settings in the app, or contact support for a new deletion link.<br />If you did not ask for this, you can ignore this email.`
    );
    console.log(`Deletion link issued for account ${user.id}`);
  }

  // Opened without signing in: the link itself is the proof, like a reset link
  async getDeletionLink(token: string) {
    let payload: { id?: string; type?: string; expires?: string };
    try {
      // still answered after the link expired
      payload = AuthChecker.verifyJWT(token, {
        ignoreExpiration: true,
      }) as typeof payload;
    } catch {
      return { deleted: false, valid: false };
    }

    if (payload?.type !== 'delete-account' || typeof payload.id !== 'string') {
      return { deleted: false, valid: false };
    }

    if (await this._userService.isAccountDeleted(payload.id)) {
      console.log(
        `Deletion link opened for account ${payload.id}: already deleted`
      );
      return { deleted: true, valid: false };
    }

    const user = await this._userService.getUserById(payload.id);
    if (
      !user ||
      !payload.expires ||
      dayjs(payload.expires).isBefore(dayjs())
    ) {
      console.log(`Deletion link opened for account ${payload.id}: expired`);
      return { deleted: false, valid: false };
    }

    console.log(`Deletion link opened for account ${payload.id}: valid`);
    return {
      deleted: false,
      valid: true,
      expires: payload.expires,
      email: user.email,
      providerName: user.providerName,
      ...(await this._userService.getDeleteAccountInfo(user.id)),
    };
  }

  async deleteAccountFromLink(token: string) {
    const link = await this.getDeletionLink(token);
    if (!link.valid) {
      throw new HttpException(
        'This deletion link has expired. You can delete your account yourself from Settings in the app, or contact support for a new deletion link.',
        400
      );
    }

    const { id } = AuthChecker.verifyJWT(token) as { id: string };
    await this.cancelBillingAndDeleteAccount(id);
    console.log(`Account ${id} deleted from its deletion link`);
  }

  async cancelBillingAndDeleteAccount(userId: string) {
    // Cancel billing before scrubbing the account — once the account is
    // deleted there is no way to retry a failed cancellation
    const ownedOrgs = await this._userService.getOrgsToDeleteForAccount(userId);

    for (const org of ownedOrgs) {
      try {
        await this._paymentService.cancelAllSubscriptions(org.id);
      } catch (err) {
        console.log(err);
        throw new HttpException(
          'Could not cancel your subscription, please try again or contact support',
          400
        );
      }
    }

    const { deletedOrgs } = await this._userService.deleteAccount(userId);
    for (const org of deletedOrgs) {
      // not awaited and never throws: the account is deleted either way
      this._organizationDeletionService.startDeleteOrganization(org.id);
    }
  }

  async purgeDeletedAccount(userId: string, safetyNets: boolean) {
    for (const org of await this._userService.purgeDeletedAccount(
      userId,
      safetyNets
    )) {
      await this._organizationDeletionService.startWorkflow(org);
    }
  }

  async forgotReturn(body: ForgotReturnPasswordDto) {
    let user: { id: string; type: string; expires: string };
    try {
      user = AuthChecker.verifyJWT(body.token) as typeof user;
    } catch {
      // an expired (or forged) link
      return false;
    }

    // a session or an activation link is signed with the same secret
    if (
      user.type !== 'forgot' ||
      typeof user.id !== 'string' ||
      dayjs(user.expires).isBefore(dayjs())
    ) {
      return false;
    }

    // a link is used once: the reset it makes ends the links sent before it
    const getUser = await this._userService.getUserById(user.id);
    if (
      !getUser ||
      AuthChecker.issuedBefore(user, getUser.sessionsValidAfter)
    ) {
      return false;
    }

    return this._userService.updatePassword(user.id, body.password);
  }

  async activate(code: string, tracking: string) {
    let user: { id: string; activated: boolean; email: string };
    try {
      user = AuthChecker.verifyJWT(code) as typeof user;
    } catch {
      // a missing, expired or forged code: "cannot activate", not a 500
      return false;
    }

    if (
      user &&
      typeof user === 'object' &&
      typeof user.id === 'string' &&
      typeof user.email === 'string' &&
      !user.activated
    ) {
      const getUserAgain = await this._userService.getUserByEmail(user.email);
      if (!getUserAgain || getUserAgain.activated) {
        return false;
      }
      await this._userService.activateUser(user.id);
      user.activated = true;
      this._track('register', user.email, tracking).catch((err) => {});
      await NewsletterService.register(user.email);
      return this.jwt(user as any);
    }

    return false;
  }

  async resendActivationEmail(email: string) {
    const user = await this._userService.getUserByEmail(email);

    if (!user) {
      throw new Error('User not found');
    }

    if (user.activated) {
      throw new Error('Account is already activated');
    }

    const jwt = await this.jwt(user);

    await this._emailService.sendEmailSync(
      user.email,
      'Activate your account',
      `Click <a href="${process.env.FRONTEND_URL}/auth/activate/${jwt}">here</a> to activate your account`
    );

    return true;
  }

  oauthLink(provider: string, query?: any) {
    const providerInstance = this._providerManager.getProvider(provider);
    return providerInstance.generateLink(query);
  }

  async checkExists(
    provider: string,
    code: string,
    redirectUri?: string,
    state?: string,
    stateCookie?: string,
    addToOrg?: boolean | { orgId: string; role: 'USER' | 'ADMIN'; id: string }
  ) {
    // the mobile app keeps no cookies and passes the backend's mobile callback
    // as redirect_uri, the web flow never passes one, so the state nonce is
    // enforced for everything but that callback
    if (
      !process.env.NOT_SECURED &&
      !redirectUri?.endsWith('/auth/oauth-mobile-callback') &&
      (!state || state !== stateCookie)
    ) {
      // the callback opened in another browser, or too late
      throw new HttpException('Sign-in expired, please sign in again', 400);
    }

    const providerInstance = this._providerManager.getProvider(provider);
    const token = await providerInstance.getToken(code, redirectUri);
    const user = !!token && (await providerInstance.getUser(token));
    if (!user || !user.id) {
      throw new HttpException('Sign-in expired, please sign in again', 400);
    }
    const checkExists = await this._userService.getUserByProvider(
      user.id,
      provider as Provider
    );
    if (checkExists) {
      // Existing user signing in via OAuth while holding a valid team invite.
      // This path bypasses routeAuth, so join the inviting org here too (OAuth
      // accounts are always activated, so there is no activation gate to clear).
      const addedOrg =
        addToOrg && typeof addToOrg !== 'boolean'
          ? await this._organizationService.addUserToOrg(
              checkExists.id,
              addToOrg.id,
              addToOrg.orgId,
              addToOrg.role
            )
          : false;
      return { jwt: await this.jwt(checkExists), addedOrg };
    }

    return { token: await this.storeProviderToken(provider, token) };
  }

  private async jwt(user: User) {
    if (user.password) {
      delete user.password;
    }

    // a user read back from a token (activation) still has its times, the
    // new token gets its own
    const { iat, exp, ...payload } = user as User & {
      iat?: number;
      exp?: number;
    };

    // as long as the auth cookie lives
    return AuthChecker.signJWT(payload, { expiresIn: '365d' });
  }
}
