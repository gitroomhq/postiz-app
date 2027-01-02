import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AdsProviderAbstract } from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';
import { adsProviders } from '@gitroom/helpers/utils/ads.enabled';

@Injectable()
export class AdsProviderManager {
  constructor(private _moduleRef: ModuleRef) {}

  // Only the networks configured on this instance, and only the ones
  // ADS_PROVIDERS names when it is set
  getProviders(): AdsProviderAbstract[] {
    const allowed = adsProviders();
    const metadata: { target: any; provider: string }[] =
      Reflect.getMetadata('ads-provider', AdsProviderAbstract) || [];

    return metadata
      .map((m) =>
        this._moduleRef.get<AdsProviderAbstract>(m.target, {
          strict: false,
        })
      )
      .filter((p) => p.isEnabled())
      .filter((p) => !allowed.length || allowed.includes(p.identifier));
  }

  getProvider(identifier: string): AdsProviderAbstract | undefined {
    return this.getProviders().find((p) => p.identifier === identifier);
  }
}
