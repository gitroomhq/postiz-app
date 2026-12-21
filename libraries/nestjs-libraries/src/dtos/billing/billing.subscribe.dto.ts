import { IsIn } from 'class-validator';
import { Transform } from 'class-transformer';

export class BillingSubscribeDto {
  @IsIn(['MONTHLY', 'YEARLY'])
  period: 'MONTHLY' | 'YEARLY';

  @IsIn(['STANDARD', 'PRO', 'TEAM', 'ULTIMATE'])
  billing: 'STANDARD' | 'PRO' | 'TEAM' | 'ULTIMATE';

  utm: string;

  // Dub click id, sent to Stripe as the checkout's client_reference_id
  // (dub_id_ + the id, which Stripe caps at 200 chars). A value that isn't a
  // plain id of up to 100 chars is dropped instead of failing the checkout.
  @Transform(({ value }) =>
    typeof value === 'string' && /^[\w-]{1,100}$/.test(value)
      ? value
      : undefined
  )
  dub: string;

  datafast_session_id: string;
  datafast_visitor_id: string;

  // Ads pixel ids (Facebook _fbc / _fbp, X _twclid, LinkedIn li_fat_id),
  // saved on the subscription for the trial and conversion events. A value
  // that doesn't fit Stripe metadata (500 chars) is dropped instead of failing
  // the checkout.
  @Transform(({ value }) =>
    typeof value === 'string' && value.length <= 500 ? value : undefined
  )
  fbc: string;

  @Transform(({ value }) =>
    typeof value === 'string' && value.length <= 500 ? value : undefined
  )
  fbp: string;

  @Transform(({ value }) =>
    typeof value === 'string' && value.length <= 500 ? value : undefined
  )
  twclid: string;

  @Transform(({ value }) =>
    typeof value === 'string' && value.length <= 500 ? value : undefined
  )
  li_fat_id: string;
}
