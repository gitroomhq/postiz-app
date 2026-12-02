import { Request, Response } from 'express';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { trackCookieOptions } from '@gitroom/nestjs-libraries/track/track.cookies';
import {
  PixelEvent,
  PixelProvider,
  PixelProviderAbstract,
} from '@gitroom/nestjs-libraries/track/pixel.provider.interface';

// X (Twitter) Conversions API, authenticated with the access token X Events
// Manager generates for the pixel (Install Pixel > Manual > Conversion API),
// sent raw in X-Pixel-Token like X's official server-side tag does. It needs
// no developer app, so the OAuth 1.0a retirement doesn't affect it.
// https://docs.x.com/x-ads-api/measurement/web-conversions
// https://docs.x.com/x-ads-api/measurement/gtm-server-side
//
// X has no fixed event names: every conversion type is an event created in
// Events Manager with its own id. NEXT_PUBLIC_X_PIXEL_EVENTS maps the Postiz
// events to them ("CompleteRegistration:o8z2x,Purchase:o8z31"), an event
// that isn't mapped isn't sent to X.
@PixelProvider({ provider: 'x' })
export class XPixelProvider extends PixelProviderAbstract {
  isEnabled() {
    return (
      !!process.env.X_PIXEL_ACCESS_TOKEN && !!process.env.NEXT_PUBLIC_X_PIXEL
    );
  }

  // The X pixel keeps the ad click in the _twclid cookie of the root domain,
  // as URL encoded JSON ({"twclid": ...}). The server writes it in the same
  // format when the website passes a new click on, so the click survives an
  // adblocker and the pixel (when it loads) reuses it.
  identify(req: Request, res: Response, body: Record<string, any>) {
    const currentTwclid = XPixelProvider.twclidFromCookie(
      req?.cookies?._twclid
    );
    const twclid =
      typeof body.twclid === 'string' && body.twclid.length <= 500
        ? body.twclid
        : '';

    if (twclid && twclid !== currentTwclid) {
      res.cookie(
        '_twclid',
        JSON.stringify({
          timestamp: Date.now().toString(),
          twclid,
          // the click came in the url
          source: 1,
        }),
        trackCookieOptions(390, false)
      );
    }

    return { twclid: twclid || currentTwclid };
  }

  async track(event: PixelEvent) {
    const eventId = XPixelProvider.eventId(event.event);
    if (!eventId) {
      return;
    }

    try {
      const twclid = event.identifiers?.twclid;
      const user = event.user;
      const email = user?.email?.includes('@') ? user.email : '';
      const ip = XPixelProvider.ipv4(event.ip || user?.ip);
      const userAgent = event.userAgent || user?.agent;
      // X matches a conversion by the ad click, the email, or the ip and the
      // user agent together
      if (!twclid && !email && !(ip && userAgent)) {
        return;
      }

      const response = await fetch(
        `https://ads-api.x.com/12/measurement/conversions/${process.env.NEXT_PUBLIC_X_PIXEL}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Pixel-Token': process.env.X_PIXEL_ACCESS_TOKEN!,
          },
          body: JSON.stringify({
            conversions: [
              {
                conversion_time: new Date().toISOString(),
                event_id: eventId,
                conversion_id: event.eventId || user?.id,
                identifiers: [
                  ...(twclid ? [{ twclid }] : []),
                  ...(email ? [{ hashed_email: this.hashValue(email) }] : []),
                  ...(ip || userAgent
                    ? [
                        {
                          ...(ip ? { ip_address: ip } : {}),
                          ...(userAgent ? { user_agent: userAgent } : {}),
                        },
                      ]
                    : []),
                ],
                ...(Number(event.value) > 0
                  ? {
                      value: Number(event.value).toFixed(2),
                      price_currency: (event.currency || 'USD').toUpperCase(),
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
          `X pixel rejected ${TrackEnum[event.event]}:`,
          response.status,
          await response.text()
        );
        return;
      }

      // a 200 can still drop the conversion, X support asks for the debug_id
      const result = await response.json().catch(() => ({}));
      if (!result?.data?.conversions_processed) {
        console.error(
          `X pixel didn't process ${TrackEnum[event.event]}:`,
          JSON.stringify(result)
        );
      }
    } catch (err) {
      console.error(`X pixel failed to send ${TrackEnum[event.event]}:`, err);
    }
  }

  // The event's code as Events Manager shows it (tw-<pixel id>-<event id>),
  // the env can hold the code or only the event id
  private static eventId(event: TrackEnum) {
    const pair = (process.env.NEXT_PUBLIC_X_PIXEL_EVENTS || '')
      .split(',')
      .map((p) => p.split(':').map((s) => s.trim()))
      .find(([name]) => name === TrackEnum[event]);

    const id = pair?.[1]?.split('-').pop();
    return id ? `tw-${process.env.NEXT_PUBLIC_X_PIXEL}-${id}` : '';
  }

  // X documents ip_address as dotted decimal, an IPv6 address could get the
  // whole conversion rejected
  private static ipv4(ip?: string | null) {
    const value = (ip || '').replace(/^::ffff:/i, '');
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) ? value : '';
  }

  private static twclidFromCookie(value?: string) {
    try {
      const twclid = JSON.parse(value || '{}')?.twclid;
      return typeof twclid === 'string' ? twclid : '';
    } catch (err) {
      return '';
    }
  }
}
