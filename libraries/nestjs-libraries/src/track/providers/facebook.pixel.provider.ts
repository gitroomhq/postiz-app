import { Request, Response } from 'express';
import { randomInt } from 'crypto';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { META_GRAPH_API_VERSION } from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import { trackCookieOptions } from '@gitroom/nestjs-libraries/track/track.cookies';
import {
  PixelEvent,
  PixelProvider,
  PixelProviderAbstract,
} from '@gitroom/nestjs-libraries/track/pixel.provider.interface';

// The Conversions API is called directly instead of through
// facebook-nodejs-business-sdk: the SDK registers a process wide
// uncaughtException handler on first use that re-throws every error of the
// app (killing the process before Sentry reports it), and its requests have
// no timeout.
@PixelProvider({ provider: 'facebook' })
export class FacebookPixelProvider extends PixelProviderAbstract {
  isEnabled() {
    return (
      !!process.env.FACEBOOK_PIXEL_ACCESS_TOKEN &&
      !!process.env.NEXT_PUBLIC_FACEBOOK_PIXEL
    );
  }

  // _fbc / _fbp are written by the server in Meta's own format instead of
  // waiting for the pixel: when an adblocker kills the pixel nothing else would
  // create them, and the server events would lose the ad click and the browser
  // id. They are not httpOnly because the pixel (when it loads) reuses them and
  // the billing page reads them for the Stripe metadata.
  identify(req: Request, res: Response, body: Record<string, any>) {
    const fbclid = body.fbclid;

    // a new ad click replaces the old one, the same click keeps its creation time
    const currentFbc = req?.cookies?._fbc;
    const isNewClick = !!fbclid && !currentFbc?.endsWith(`.${fbclid}`);
    const fbc = isNewClick
      ? `fb.1.${Date.now()}.${fbclid}`
      : // the fbclid cookie was set by older versions of this endpoint
        currentFbc || req?.cookies?.fbclid;
    if (isNewClick) {
      res.cookie('_fbc', fbc, trackCookieOptions(90, false));
    }

    const fbp =
      req?.cookies?._fbp || `fb.1.${Date.now()}.${randomInt(2 ** 31)}`;
    if (!req?.cookies?._fbp) {
      res.cookie('_fbp', fbp, trackCookieOptions(90, false));
    }

    return { fbc, fbp };
  }

  async track(event: PixelEvent) {
    const { fbc, fbp } = event.identifiers || {};
    const user = event.user;
    const userAgent = event.userAgent || user?.agent;
    // website events are rejected without a user agent
    if (!userAgent) {
      return;
    }

    try {
      const clientIp = event.ip || user?.ip;
      const response = await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${process.env.NEXT_PUBLIC_FACEBOOK_PIXEL}/events`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            access_token: process.env.FACEBOOK_PIXEL_ACCESS_TOKEN,
            data: [
              {
                event_name: TrackEnum[event.event],
                event_time: Math.floor(Date.now() / 1000),
                event_id: event.eventId || user?.id,
                event_source_url: process.env.FRONTEND_URL,
                action_source: 'website',
                user_data: {
                  client_user_agent: userAgent,
                  ...(clientIp ? { client_ip_address: clientIp } : {}),
                  ...(user?.email?.includes('@')
                    ? { em: [this.hashValue(user.email)] }
                    : {}),
                  ...(fbc ? { fbc: FacebookPixelProvider.toFbc(fbc) } : {}),
                  ...(fbp ? { fbp } : {}),
                },
                ...(event.value
                  ? {
                      custom_data: {
                        value: event.value,
                        currency: (event.currency || 'USD').toUpperCase(),
                      },
                    }
                  : {}),
              },
            ],
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!response.ok) {
        console.error(
          `Facebook pixel rejected ${TrackEnum[event.event]}:`,
          await response.text()
        );
        return;
      }

      await response.body?.cancel();
    } catch (err) {
      console.error(
        `Facebook pixel failed to send ${TrackEnum[event.event]}:`,
        err
      );
    }
  }

  // A _fbc cookie is sent as is, a bare fbclid has to be wrapped as
  // fb.<subdomainIndex>.<creationTime ms>.<fbclid> (index 1 when built on a server)
  private static toFbc(fbc: string) {
    return fbc.startsWith('fb.') ? fbc : `fb.1.${Date.now()}.${fbc}`;
  }
}
