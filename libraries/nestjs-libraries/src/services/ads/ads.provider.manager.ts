import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AdsProviderAbstract } from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

@Injectable()
export class AdsProviderManager {
  constructor(private _moduleRef: ModuleRef) {}

  // Only the networks configured on this instance
  getProviders(): AdsProviderAbstract[] {
    const metadata: { target: any; provider: string }[] =
      Reflect.getMetadata('ads-provider', AdsProviderAbstract) || [];

    return metadata
      .map((m) =>
        this._moduleRef.get<AdsProviderAbstract>(m.target, {
          strict: false,
        })
      )
      .filter((p) => p.isEnabled());
  }

  getProvider(identifier: string): AdsProviderAbstract | undefined {
    return this.getProviders().find((p) => p.identifier === identifier);
  }
}
