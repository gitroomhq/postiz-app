import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { AdsService } from '@gitroom/nestjs-libraries/database/prisma/ads/ads.service';

// An activity can never change its parameters, so every one takes a single
// object with the change's id: the state lives on the change, never a token
// in the history
@Injectable()
@Activity()
export class AdsActivity {
  constructor(private _adsService: AdsService) {}

  @ActivityMethod()
  async nextAdChangeStep({ changeId }: { changeId: string }) {
    return this._adsService.nextStep(changeId);
  }

  @ActivityMethod()
  async applyAdChange({ changeId }: { changeId: string }) {
    return this._adsService.applyChange(changeId);
  }

  @ActivityMethod()
  async closeAdChange({ changeId }: { changeId: string }) {
    return this._adsService.closeChange(changeId);
  }

  @ActivityMethod()
  async readAdChangeImpact({ changeId }: { changeId: string }) {
    return this._adsService.readImpact(changeId);
  }
}
