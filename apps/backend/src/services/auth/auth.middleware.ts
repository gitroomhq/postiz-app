import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { User } from '@prisma/client';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';
import { HttpForbiddenException } from '@gitroom/nestjs-libraries/services/exception.filter';
import { MastraService } from '@gitroom/nestjs-libraries/chat/mastra.service';
import { setSentryUserContext } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
import { BlockedDomainsService } from '@gitroom/nestjs-libraries/database/prisma/blocked-domains/blocked-domains.service';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';

export const removeAuth = (res: Response) => {
  res.cookie('auth', '', {
    domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
    ...(!process.env.NOT_SECURED
      ? {
          secure: true,
          httpOnly: true,
          sameSite: 'none',
        }
      : {}),
    expires: new Date(0),
    maxAge: -1,
  });
  res.header('logout', 'true');
};

// The browser that asks for a channel connection keeps a cookie, stored with
// the connection state: when the platform sends another browser back, that
// one is asked before the channel is connected
export const connectBrowser = (req: Request, res: Response) => {
  const browser = req.cookies?.connect || makeSecureId(32);
  res.cookie('connect', browser, {
    domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
    ...(!process.env.NOT_SECURED
      ? {
          secure: true,
          httpOnly: true,
          sameSite: 'none',
        }
      : {}),
    expires: new Date(Date.now() + 1000 * 60 * 60),
  });
  return browser;
};

// the selected org or impersonated user is gone: refuse the request instead
// of running it elsewhere, and let the app reload without the stale cookie
const refuseStaleSelection = (res: Response, cookie: string) => {
  res.cookie(cookie, '', {
    domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
    ...(!process.env.NOT_SECURED
      ? {
          secure: true,
          httpOnly: true,
          sameSite: 'none',
        }
      : {}),
    expires: new Date(0),
    maxAge: -1,
  });
  res.header('reload', 'true');
  res.status(403).send();
};

// the main website only reports page views (with the visitor's tracking
// cookies), so that is all it may call with cookies
const mainUrlPaths = ['/public/t'];

// the origins main.ts lets call a path of the API with the visitor's cookies
export const trustedOrigins = (path?: string) => [
  process.env.FRONTEND_URL,
  'http://localhost:6274',
  ...(process.env.MAIN_URL && path && mainUrlPaths.includes(path)
    ? [process.env.MAIN_URL]
    : []),
  // Optional: the Canva app calls the public API from its iframe origin
  // (browsers send it lowercase, e.g. https://app-aabbcc.canva-apps.com)
  ...(process.env.CANVA_APP_ORIGIN
    ? [process.env.CANVA_APP_ORIGIN.trim().replace(/\/+$/, '').toLowerCase()]
    : []),
];

// A form on another website is sent with the visitor's session cookie and
// without a CORS preflight, so CORS never sees it. The cookie is
// SameSite=None only when secured, and a browser names the page that wrote
// the request in Origin on everything that is not a GET or HEAD
const crossSiteWrite = (req: Request) => {
  if (
    process.env.NOT_SECURED ||
    ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
    req.headers['sec-fetch-site'] === 'same-origin'
  ) {
    return false;
  }

  const { origin } = req.headers;
  if (!origin) {
    // not a browser, unless it says where the request came from
    return req.headers['sec-fetch-site'] === 'cross-site';
  }

  return !trustedOrigins(req.originalUrl.split('?')[0]).includes(origin);
};

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(
    private _organizationService: OrganizationService,
    private _userService: UsersService,
    private _blockedDomainsService: BlockedDomainsService
  ) {}
  async use(req: Request, res: Response, next: NextFunction) {
    // The browser's own (httpOnly) session first: a page can set the header,
    // so it never replaces the visitor's account. Clients without cookies
    // (the mobile app) send the header
    const auth = req.cookies.auth || req.headers.auth;
    if (!auth) {
      throw new HttpForbiddenException();
    }

    // only the cookie rides along by itself: a request that signs in with
    // the header was written by its sender. Answered here, the forbidden
    // exception would also sign the visitor out
    if (req.cookies.auth && crossSiteWrite(req)) {
      res.status(403).json({ msg: 'Cross-site request refused' });
      return;
    }

    try {
      // Verify the JWT signature only. Never trust authorization-relevant
      // claims (id, isSuperAdmin, activated) from the token body — always
      // re-resolve the user from the database using the id.
      const payload = AuthService.verifyJWT(auth) as
        | (User & { type?: string })
        | null;
      const orgHeader = req.cookies.showorg || req.headers.showorg;

      if (!payload?.id || typeof payload.id !== 'string') {
        throw new HttpForbiddenException();
      }

      // a reset, deletion or activation link is not a session
      if (
        payload.type === 'forgot' ||
        payload.type === 'delete-account' ||
        payload.activated === false
      ) {
        throw new HttpForbiddenException();
      }

      let user = (await this._userService.getUserById(payload.id)) as User | null;

      if (!user) {
        throw new HttpForbiddenException();
      }

      if (!user.activated) {
        throw new HttpForbiddenException();
      }

      // signed before the password was reset or the account was activated
      if (AuthService.issuedBefore(payload, user.sessionsValidAfter)) {
        throw new HttpForbiddenException();
      }

      // a domain listed after the account signed up. Answered here: the
      // forbidden exception would sign the account out and let it sign in
      // again. Super admins stay in, they are the ones who can unlist it
      if (
        !user.isSuperAdmin &&
        (await this._blockedDomainsService.isBlockedDomain(
          user.email.split('@').pop()
        ))
      ) {
        res.status(400).json({ msg: 'This email domain is not allowed' });
        return;
      }

      const impersonate = req.cookies.impersonate || req.headers.impersonate;
      if (user?.isSuperAdmin && impersonate) {
        const loadImpersonate = await this._organizationService.getUserOrg(
          impersonate
        );

        if (loadImpersonate) {
          user = loadImpersonate.user;
          user.isSuperAdmin = true;
          delete user.password;

          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-expect-error
          req.user = user;

          // @ts-ignore
          loadImpersonate.organization.users =
            loadImpersonate.organization.users.filter(
              (f) => f.userId === user.id
            );
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-expect-error
          req.org = loadImpersonate.organization;

          setSentryUserContext({
            userId: user.id,
            email: user.email,
            orgId: loadImpersonate.organization.id,
            paymentId: loadImpersonate.organization.paymentId,
          });
          next();
          return;
        }

        refuseStaleSelection(res, 'impersonate');
        return;
      }

      delete user.password;
      const organization = (
        await this._organizationService.getOrgsByUserId(user.id)
      ).filter((f) => !f.users[0].disabled);
      const selectedOrg = orgHeader
        ? organization.find((org) => org.id === orgHeader)
        : undefined;

      if (orgHeader && !selectedOrg) {
        refuseStaleSelection(res, 'showorg');
        return;
      }

      const setOrg =
        selectedOrg ||
        organization.find((org) => org.subscription) ||
        organization[0];

      if (!setOrg) {
        throw new HttpForbiddenException();
      }

      if (!setOrg.apiKey) {
        await this._organizationService.updateApiKey(setOrg.id);
      }

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      req.user = user;

      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      req.org = setOrg;

      setSentryUserContext({
        userId: user.id,
        email: user.email,
        orgId: setOrg.id,
        paymentId: setOrg.paymentId,
      });
    } catch (err) {
      throw new HttpForbiddenException();
    }
    next();
  }
}
