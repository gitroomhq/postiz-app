import { getCookieUrlFromDomain } from '@gitroom/helpers/subdomain/subdomain.management';

const DAY = 1000 * 60 * 60 * 24;

// The visitor cookies live on the root domain, so postiz.com and
// platform.postiz.com share them.
export const trackCookieOptions = (
  expiresInDays: number,
  httpOnly: boolean
) => ({
  domain: getCookieUrlFromDomain(process.env.FRONTEND_URL!),
  ...(!process.env.NOT_SECURED
    ? {
        secure: true,
        httpOnly,
        sameSite: 'none' as const,
      }
    : {}),
  expires: new Date(Date.now() + DAY * expiresInDays),
});
