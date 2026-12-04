import { Injectable } from '@nestjs/common';

// Money is always in the main unit of the currency (29.5, not 2950): every
// network stores it differently (cents, micros, offsets) and each provider
// converts it, so nothing outside a provider deals with the network's unit
export interface AdsMoney {
  amount: number;
  // ISO code, uppercase, the ad account's currency
  currency: string;
}

// Statuses every network is mapped to, the network's own value is kept next
// to it for display
export type AdsAccountStatus =
  | 'ACTIVE'
  | 'DISABLED'
  | 'UNSETTLED'
  | 'IN_REVIEW'
  | 'CLOSED';

export type AdsEntityStatus =
  | 'ACTIVE'
  | 'PAUSED'
  | 'IN_REVIEW'
  | 'REJECTED'
  | 'ISSUES'
  | 'ARCHIVED';

// What is happening on the network, apart from the advertiser's own switch:
// an ad set can be on while its campaign is off, a campaign can be on and
// over. Every network keeps the two apart (Meta's toggle and Delivery,
// Pinterest's status and summary_status, X's entity_status and servable).
export type AdsDeliveryState =
  | 'ACTIVE'
  | 'OFF'
  | 'SCHEDULED'
  | 'IN_REVIEW'
  | 'REJECTED'
  | 'NOT_DELIVERING'
  | 'COMPLETED'
  | 'DRAFT'
  | 'ARCHIVED'
  | 'DELETED';

// why it doesn't deliver, so the page knows whether turning it on helps
export type AdsDeliveryReason =
  | 'PARENT_OFF'
  | 'ENDED'
  | 'BUDGET_SPENT'
  | 'BILLING'
  | 'POLICY'
  | 'ACCOUNT'
  | 'OTHER';

export interface AdsDelivery {
  // the advertiser's own on/off; null when it can't be switched (it ended,
  // it was removed, or the network has no switch at this level)
  switch: 'ON' | 'OFF' | null;
  state: AdsDeliveryState;
  reason?: AdsDeliveryReason;
  // the network's own words, when it gives some
  text?: string;
}

export interface AdsAuthUrl {
  url: string;
  state: string;
  codeVerifier: string;
}

// The login that connected the ad accounts (a person on the network)
export interface AdsAuthDetails {
  id: string;
  name: string;
  picture: string;
  accessToken: string;
  refreshToken: string;
  // seconds, 0 when the token doesn't expire
  expiresIn: number;
  scopes: string[];
}

export interface AdsAccountDetails {
  // the network's id of the ad account
  id: string;
  name: string;
  currency: string;
  // IANA name, dates of the results are days in this timezone
  timezoneName: string;
  status: AdsAccountStatus;
  platformStatus: string;
  // the business (or manager account) the ad account belongs to
  business?: string;
}

// The ad account a call is about, as stored when it was selected
export interface AdsAccountReference {
  externalId: string;
  currency: string;
  timezoneName: string;
}

// Days in the ad account's timezone, YYYY-MM-DD, both included
export interface AdsDateRange {
  from: string;
  to: string;
}

// Numbers in the network's own terms, never summed with another network's
export interface AdsMetrics {
  spend: number;
  impressions: number;
  reach?: number;
  clicks: number;
  ctr?: number;
  cpc?: number;
  cpm?: number;
  frequency?: number;
}

export interface AdsResults {
  currency: string;
  totals: AdsMetrics;
  daily: Array<AdsMetrics & { date: string }>;
}

export interface AdsCampaign {
  id: string;
  name: string;
  status: AdsEntityStatus;
  platformStatus: string;
  delivery: AdsDelivery;
  objective?: string;
  dailyBudget?: AdsMoney;
  lifetimeBudget?: AdsMoney;
  startTime?: string;
  stopTime?: string;
  createdAt?: string;
  metrics?: AdsMetrics;
}

// The three levels every network has, whatever it calls them (Meta: campaign,
// ad set, ad; X: campaign, line item, promoted tweet; Pinterest: campaign, ad
// group, ad). The names to show come from the capabilities.
export type AdsLevel = 'CAMPAIGN' | 'ADSET' | 'AD';

// Goals every network is mapped to
export type AdsGoal =
  | 'AWARENESS'
  | 'TRAFFIC'
  | 'ENGAGEMENT'
  | 'VIDEO_VIEWS'
  | 'LEADS'
  | 'SALES';

// What an ad shows, as the network shares it, to recognize the ad in a list
export interface AdsCreativePreview {
  // a small picture of the ad (its image, or a frame of its video)
  thumbnail?: string;
  // the picture in full, when the network has one
  image?: string;
  video?: boolean;
  text?: string;
  headline?: string;
  // where the ad, or the post it promotes, can be seen on the network
  url?: string;
}

// One campaign, ad set or ad, read live from the network
export interface AdsEntity {
  id: string;
  level: AdsLevel;
  // the campaign of an ad set, the ad set of an ad
  parentId?: string;
  name: string;
  status: AdsEntityStatus;
  platformStatus: string;
  delivery: AdsDelivery;
  // set on the level the network (or the campaign) keeps the budget on
  dailyBudget?: AdsMoney;
  lifetimeBudget?: AdsMoney;
  startTime?: string;
  stopTime?: string;
  metrics?: AdsMetrics;
  // ads only, when the list reads it
  creative?: AdsCreativePreview;
}

// What a change can set on an existing campaign, ad set or ad. Budgets are
// in the main unit of the ad account's currency.
export interface AdsEntityChange {
  status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  dailyBudget?: number;
  lifetimeBudget?: number;
}

// Who the ad is shown as: a Facebook Page, an Instagram account, an X
// account, a Pinterest profile...
export interface AdsIdentity {
  id: string;
  name: string;
  picture?: string;
  // page, instagram, x, pinterest...
  type: string;
}

// A location or an interest found with searchTargeting. The id is the
// network's and opaque: it is sent back to the same network as it is.
export interface AdsTargetingOption {
  id: string;
  name: string;
  // country, region, city, interest...
  type: string;
  description?: string;
}

export interface AdsTargeting {
  // at least one
  locations: AdsTargetingOption[];
  ageMin?: number;
  ageMax?: number;
  // empty or missing: everyone
  genders?: Array<'male' | 'female'>;
  interests?: AdsTargetingOption[];
}

// In the main unit of the ad account's currency. A lifetime budget needs an
// end time.
export interface AdsBudget {
  type: 'DAILY' | 'LIFETIME';
  amount: number;
}

// ISO 8601 with an offset. No start: now, no end: until paused (daily only).
export interface AdsSchedule {
  startTime?: string;
  endTime?: string;
}

// A post that is already published, as the social provider that published
// it describes it (SocialProvider.adsSource)
export interface AdsPostSource {
  // the ads provider identifier: meta, x, pinterest...
  network: string;
  // facebook_post, instagram_media, tweet, pin...
  type: string;
  // the network's id of the post
  id: string;
  // the network's id of the account that published it (Page, IG user...)
  accountId: string;
}

export interface AdsBoostSpec {
  name: string;
  goal: AdsGoal;
  source: AdsPostSource;
  budget: AdsBudget;
  schedule: AdsSchedule;
  targeting: AdsTargeting;
  // a destination for goals that send people somewhere (TRAFFIC)
  link?: string;
  callToAction?: string;
  // the network's own declarations (Meta special_ad_categories...), as the
  // capabilities list them
  declarations?: Record<string, string[]>;
}

export interface AdsCreativeSpec {
  // from identities()
  identityId: string;
  text: string;
  headline?: string;
  description?: string;
  link?: string;
  callToAction?: string;
  // public URLs (the media library's), the first one is used
  media: Array<{ type: 'image' | 'video'; url: string; thumbnail?: string }>;
}

export interface AdsCampaignSpec {
  name: string;
  goal: AdsGoal;
  budget: AdsBudget;
  schedule: AdsSchedule;
  targeting: AdsTargeting;
  creative: AdsCreativeSpec;
  declarations?: Record<string, string[]>;
}

// A new ad in an ad set (an X line item, a Pinterest ad group) that already
// exists: the ad set keeps its budget, schedule and audience
export interface AdsAdSpec {
  name: string;
  adSetId: string;
  creative: AdsCreativeSpec;
}

// Everything a create made, every one of them PAUSED: activating is a
// separate step, done only when the change says so
export interface AdsCreated {
  entities: Array<{ level: AdsLevel; id: string }>;
}

// What a network supports, as data: the page and the agents build their
// forms from it, a new network never needs new code outside its provider
export interface AdsCapabilities {
  // how the network names its levels
  levels: Record<AdsLevel, string>;
  // the level that holds the budget of what Postiz creates
  budgetLevel: AdsLevel;
  goals: AdsGoal[];
  // post types (AdsPostSource.type) that can be boosted, and their goals
  boost: { sources: string[]; goals: AdsGoal[] };
  createCampaign: boolean;
  // a new ad can be added to an existing ad set (createAd)
  createAd: boolean;
  // an ad has a status of its own. Without one (X's promoted posts) an ad
  // added to a running ad set runs at once, and it can't be turned on alone.
  adStatus: boolean;
  // the picture or video of a new ad (createCampaign, createAd): whether one
  // is needed, and which kinds the network takes
  media: { required: boolean; types: Array<'image' | 'video'> };
  // how the network spends a daily budget, for the words of the spend
  // summary: 'average' a day on average (some days more), 'even' about the
  // same each day, 'target' a daily budget the network documents no ceiling of
  budgetPacing: 'average' | 'even' | 'target';
  // "per day" or "in total" can't be changed once the campaign is created
  budgetTypeLocked: boolean;
  // the longest text and headline of a new ad, where the network has a limit
  textLimits: { text?: number; headline?: number };
  // how the preview draws a new ad: a feed post, or an image-first Pin
  preview: 'feed' | 'pin';
  // what taking a campaign, ad set or ad away does on the network: archived
  // or deleted, and whether it can be brought back
  remove: { verb: 'archive' | 'delete'; reversible: boolean };
  callToActions: string[];
  targeting: {
    locationTypes: string[];
    age: boolean;
    genders: boolean;
    interests: boolean;
  };
  // the network's required declarations, with no default: one is chosen
  // (or none) every time
  declarations: Array<{
    id: string;
    label: string;
    options: Array<{ id: string; label: string }>;
  }>;
  // the smallest daily budget, in USD (the network converts it)
  minimumDailyBudgetUsd?: number;
  // side effects the person must know before approving
  notes: string[];
}

// The network refused the token (expired, revoked or the permissions were
// removed): the connection has to be made again
export class AdsTokenError extends Error {}

// Anything else the network refused, the message can be shown to the user
export class AdsProviderError extends Error {}

// An ad network (Meta, Google, TikTok...). Ads are connected separately from
// the channels: the permissions to run ads are other permissions, and asking
// for them when a channel is added would fail the connect of everyone that
// declines them.
export abstract class AdsProviderAbstract {
  abstract identifier: string;
  abstract name: string;

  // false when the network's app isn't configured on this instance
  abstract isEnabled(): boolean;

  abstract generateAuthUrl(): Promise<AdsAuthUrl>;

  abstract authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails>;

  // every ad account the login can see
  abstract adAccounts(accessToken: string): Promise<AdsAccountDetails[]>;

  // the campaigns of one ad account, with their numbers for the range
  abstract campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]>;

  // the numbers of one ad account for the range, in total and per day
  abstract results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsResults>;

  // a token that expires is renewed with its refresh token, networks whose
  // tokens don't expire leave it out
  refreshToken?(refreshToken: string): Promise<AdsAuthDetails>;

  abstract capabilities(): AdsCapabilities;

  // the ad sets of a campaign (level ADSET) or the ads of an ad set (level
  // AD, with what they show), with their numbers for the range
  abstract entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string,
    range: AdsDateRange
  ): Promise<AdsEntity[]>;

  // the ads of the whole ad account that ran in the range, with their
  // numbers and what they show: the most spent first, at most `limit`
  abstract topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]>;

  // one campaign, ad set or ad as it is now, without numbers
  abstract entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity>;

  abstract updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ): Promise<void>;

  // who ads can be shown as
  abstract identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]>;

  abstract searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest',
    query: string
  ): Promise<AdsTargetingOption[]>;

  // creates a campaign, an ad set and an ad that promote a published post,
  // all PAUSED
  abstract boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated>;

  // creates a campaign, an ad set and an ad from new content, all PAUSED
  abstract createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated>;

  // creates one ad from new content in an ad set of the ad account, PAUSED
  // when the network has a status for ads (capabilities.adStatus)
  abstract createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated>;
}

export interface AdsProviderParams {
  provider: string;
}

export function AdsProvider(params: AdsProviderParams) {
  return function (target: any) {
    Injectable()(target);

    const existingMetadata =
      Reflect.getMetadata('ads-provider', AdsProviderAbstract) || [];

    existingMetadata.push({ target, provider: params.provider });

    Reflect.defineMetadata(
      'ads-provider',
      existingMetadata,
      AdsProviderAbstract
    );
  };
}
