import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Request, Response } from 'express';
import { User } from '@prisma/client';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

// One conversion, in an ads platform neutral shape
export interface PixelEvent {
  // the browser pixels get the same id for the event, the platform keeps
  // only one of the two copies
  eventId: string;
  event: TrackEnum;
  ip?: string;
  userAgent?: string;
  user?: User;
  // main unit of the currency (29.5, not 2950)
  value?: number;
  currency?: string;
  // the ad click / browser ids of every platform (fbc, fbp, twclid, ...),
  // each provider reads its own
  identifiers: Record<string, any>;
}

// Ads platforms (Facebook, X, ...) get the sign-ups, checkouts, trials and
// purchases from the server (Conversions API) next to their browser pixel,
// so the events survive adblockers and the payment webhooks.
export abstract class PixelProviderAbstract {
  // false when the platform isn't configured on this instance
  abstract isEnabled(): boolean;

  // Keeps the ad click the website or the app passed in the body in the
  // platform's own first party cookie, and returns the ids of the visitor
  // (the same keys the checkout saves on the subscription).
  abstract identify(
    req: Request,
    res: Response,
    body: Record<string, any>
  ): Record<string, string | undefined>;

  // Called in the background, an event the platform has nothing to match
  // with is skipped.
  abstract track(event: PixelEvent): Promise<void>;

  // sha256 of the trimmed, lowercased value (emails), the format every
  // platform matches hashed user data with
  protected hashValue(value: string) {
    return createHash('sha256')
      .update(value.trim().toLowerCase())
      .digest('hex');
  }
}

export interface PixelProviderParams {
  provider: string;
}

export function PixelProvider(params: PixelProviderParams) {
  return function (target: any) {
    Injectable()(target);

    const existingMetadata =
      Reflect.getMetadata('pixel-provider', PixelProviderAbstract) || [];

    existingMetadata.push({ target, provider: params.provider });

    Reflect.defineMetadata(
      'pixel-provider',
      existingMetadata,
      PixelProviderAbstract
    );
  };
}
