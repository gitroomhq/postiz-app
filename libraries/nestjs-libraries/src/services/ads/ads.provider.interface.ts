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
  // the network is still learning who to show it to (LEARNING), or can't
  // finish learning with this budget or audience (LIMITED); a big edit
  // starts the learning again. Missing: the network doesn't say.
  learning?: 'LEARNING' | 'LIMITED' | 'DONE';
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

// What people did after seeing an ad, as every network is mapped to. Counts
// of different types are never added up: a lead and a purchase are not the
// same result.
export type AdsActionType =
  | 'LINK_CLICK'
  | 'LANDING_PAGE_VIEW'
  | 'VIDEO_VIEW'
  | 'ENGAGEMENT'
  | 'LEAD'
  | 'PURCHASE'
  | 'ADD_TO_CART'
  | 'CHECKOUT'
  | 'REGISTRATION'
  | 'APP_INSTALL'
  | 'CONVERSION';

// How long after a click or a view an action still counts for the ad. Every
// number of actions comes with it: the same ads report more with a longer
// window, so two numbers are only compared with the same one.
export interface AdsAttribution {
  // days after a click, after a view (0: views don't count)
  clickDays?: number;
  viewDays?: number;
  // the network's own words ("7-day click, 1-day view")
  label: string;
}

export interface AdsActionCount {
  type: AdsActionType;
  count: number;
  // what the actions were worth, in the ad account's currency (purchases)
  value?: number;
}

// The parts results can be split into, where the network has them
export type AdsBreakdown =
  | 'AGE'
  | 'GENDER'
  | 'COUNTRY'
  | 'REGION'
  | 'PLACEMENT'
  | 'DEVICE'
  | 'PLATFORM';

// Numbers in the network's own terms, never summed with another network's.
// Money is in the main unit of the ad account's currency; ctr is a percent
// (1.5 is 1.5%).
export interface AdsMetrics {
  spend: number;
  impressions: number;
  reach?: number;
  clicks: number;
  ctr?: number;
  cpc?: number;
  cpm?: number;
  frequency?: number;
  linkClicks?: number;
  videoViews?: number;
  // every action the network counted, by type, in the attribution below
  actions?: AdsActionCount[];
  // what the campaign, ad set or ad optimizes for (resultType) and how many
  // of those it got: set on a row only, an ad account mixes result types
  results?: number;
  resultType?: AdsActionType | 'REACH' | 'IMPRESSION';
  costPerResult?: number;
  // the value of the purchases, and that value divided by the spend
  conversionValue?: number;
  roas?: number;
  // set whenever actions, results or a value are
  attribution?: AdsAttribution;
  // the ad account's currency, added by Postiz to every row with money
  currency?: string;
}

export interface AdsResults {
  currency: string;
  totals: AdsMetrics;
  daily: Array<AdsMetrics & { date: string }>;
  // the days the numbers really cover, when the network gave fewer than
  // asked (Pinterest keeps about 90 days)
  coverage?: AdsDateRange;
  // the same numbers split by one breakdown, largest spend first
  breakdown?: {
    by: AdsBreakdown;
    rows: Array<AdsMetrics & { key: string; label: string }>;
  };
}

// Which numbers to read: the whole ad account (default), or one campaign,
// ad set or ad, optionally split by a breakdown (capabilities.metrics)
export interface AdsResultsOptions {
  level?: AdsLevel;
  entityId?: string;
  breakdown?: AdsBreakdown;
}

export interface AdsCampaign {
  id: string;
  name: string;
  status: AdsEntityStatus;
  platformStatus: string;
  delivery: AdsDelivery;
  objective?: string;
  // the goal it maps to, when it maps to one
  goal?: AdsGoal;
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
  // where the ad sends people, and its button (the network's value)
  link?: string;
  callToAction?: string;
  // more than one picture (a carousel)
  cards?: number;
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
  // a daily budget already set to start later (the next day), when it
  // isn't today's: a new one replaces it, and dailyBudget is the most it
  // may spend a day until then
  nextDailyBudget?: AdsMoney;
  // ISO 8601 UTC
  startTime?: string;
  stopTime?: string;
  // campaigns: the network's objective and the goal it maps to; ad sets:
  // what the network optimizes delivery for
  objective?: string;
  goal?: AdsGoal;
  optimization?: string;
  metrics?: AdsMetrics;
  // ads only, when the list reads it
  creative?: AdsCreativePreview;
}

// What a change can set on an existing campaign, ad set or ad. Budgets are
// in the main unit of the ad account's currency. Only what the network can
// edit at that level (capabilities.edit) is sent.
export interface AdsEntityChange {
  status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  dailyBudget?: number;
  lifetimeBudget?: number;
  name?: string;
  // ISO 8601 with an offset; null runs it until it is paused
  endTime?: string | null;
  // locations added to what the ad set already leaves out
  excludeLocations?: AdsTargetingOption[];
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
  // left out of the locations above
  excludedLocations?: AdsTargetingOption[];
  // within capabilities.targeting.ageRange
  ageMin?: number;
  ageMax?: number;
  // empty or missing: everyone
  genders?: Array<'male' | 'female'>;
  interests?: AdsTargetingOption[];
  // the ad account's saved audiences (customer lists, website visitors,
  // lookalikes), found with searchTargeting('audience')
  audiences?: AdsTargetingOption[];
  excludedAudiences?: AdsTargetingOption[];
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

// What LEADS and SALES campaigns count: a lead form (LEADS), or a website
// event of a pixel or a custom conversion (SALES, and LEADS on a website)
export interface AdsConversionSpec {
  // from conversionEvents()
  eventId?: string;
  // from leadForms()
  leadFormId?: string;
}

export interface AdsBoostSpec {
  name: string;
  goal: AdsGoal;
  source: AdsPostSource;
  budget: AdsBudget;
  schedule: AdsSchedule;
  targeting: AdsTargeting;
  // a destination for goals that send people somewhere (TRAFFIC), only on
  // networks that take one for a boost (capabilities.boost.link)
  link?: string;
  callToAction?: string;
  conversion?: AdsConversionSpec;
  // the network's own declarations (Meta special_ad_categories...), as the
  // capabilities list them
  declarations?: Record<string, string[]>;
}

// One picture or video of a new ad. With more than one (up to
// capabilities.media.max) the ad is a carousel, and each card can have its
// own headline and link.
export interface AdsCreativeMedia {
  type: 'image' | 'video';
  url: string;
  thumbnail?: string;
  headline?: string;
  link?: string;
}

export interface AdsCreativeSpec {
  // from identities()
  identityId: string;
  text: string;
  headline?: string;
  description?: string;
  link?: string;
  callToAction?: string;
  // public URLs (the media library's)
  media: AdsCreativeMedia[];
}

export interface AdsCampaignSpec {
  name: string;
  goal: AdsGoal;
  budget: AdsBudget;
  schedule: AdsSchedule;
  targeting: AdsTargeting;
  creative: AdsCreativeSpec;
  conversion?: AdsConversionSpec;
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

// A copy of a campaign, ad set or ad, PAUSED, in the same parent
export interface AdsDuplicateSpec {
  name: string;
}

// Something changed on the network, by whoever changed it (a person in the
// network's own manager, its automation, or an app such as Postiz)
export interface AdsHistoryEvent {
  // ISO 8601 UTC
  time: string;
  level: AdsLevel;
  entityId: string;
  entityName?: string;
  // the network's words for what happened ("Budget updated")
  event: string;
  from?: string;
  to?: string;
  // who did it, as the network names them
  actor?: string;
}

// An audience saved in the ad account (a customer list, website visitors,
// a lookalike), to target or leave out
export interface AdsAudience {
  id: string;
  name: string;
  // customer_list, website, engagement, lookalike, saved...
  type: string;
  // people it reaches, as the network estimates them (a lower bound)
  size?: number;
  // ready to be used, or still being built
  ready: boolean;
}

// A lookalike made from a saved audience, in one country
export interface AdsLookalikeSpec {
  name: string;
  sourceAudienceId: string;
  // ISO 3166 two letters
  country: string;
  // 1 to 10: the 1% of the country most like the source, up to 10%
  percent: number;
}

// A form people fill in inside the network (Meta Instant Forms, LinkedIn
// Lead Gen Forms, TikTok Instant Forms)
export interface AdsLeadForm {
  id: string;
  name: string;
  status: string;
  // the identity (Page...) it belongs to
  identityId?: string;
  // filled forms, when the network counts them
  leads?: number;
}

// One filled form, field name to answer. Personal data: only for an admin's
// download in the app, never shared with agents.
export type AdsLead = { id: string; createdAt: string } & Record<
  string,
  string
>;

// A website event that counts as a conversion (a pixel's event, a custom
// conversion, a Google conversion action)
export interface AdsConversionEvent {
  id: string;
  name: string;
  // PURCHASE, LEAD, REGISTRATION...
  type: AdsActionType;
  // the pixel or tag it comes from
  source?: string;
  // the network received it recently
  active?: boolean;
}

// An ad found in the network's public library (competitors' ads)
export interface AdsLibraryAd {
  id: string;
  // who runs it
  advertiser: string;
  text?: string;
  headline?: string;
  // ISO 8601 UTC, missing end: still running
  startTime?: string;
  endTime?: string;
  // where it can be seen in the library
  url?: string;
  platforms?: string[];
}

// What the network would draw for an ad, in one placement
export interface AdsPreview {
  // the network's own page drawing the ad, shown in a frame, and the height
  // the network gives it
  url: string;
  height?: number;
}

// How many people the targeting could reach, as ranges the network gives
export interface AdsReachEstimate {
  min?: number;
  max?: number;
  // the network's daily estimate for the budget, when it gives one
  dailyResults?: { min?: number; max?: number; type?: string };
}

// What a network supports, as data: the page and the agents build their
// forms from it, a new network never needs new code outside its provider
export interface AdsCapabilities {
  // how the network names its levels
  levels: Record<AdsLevel, string>;
  // the level that holds the budget of what Postiz creates
  budgetLevel: AdsLevel;
  goals: AdsGoal[];
  // post types (AdsPostSource.type) that can be boosted, and their goals;
  // link: a boost takes a destination link and a button (otherwise the
  // post's own are used)
  boost: { sources: string[]; goals: AdsGoal[]; link: boolean };
  createCampaign: boolean;
  // a new ad can be added to an existing ad set (createAd)
  createAd: boolean;
  // an ad has a status of its own. Without one (X's promoted posts) an ad
  // added to a running ad set runs at once, and it can't be turned on alone.
  adStatus: boolean;
  // the picture or video of a new ad (createCampaign, createAd): whether one
  // is needed, which kinds the network takes, and how many (more than one
  // makes a carousel)
  media: { required: boolean; types: Array<'image' | 'video'>; max: number };
  // the numbers the network gives: the action types it counts, the
  // attribution they are counted with, whether one campaign, ad set or ad
  // can be read alone (results with an entity), the breakdowns, and how
  // many days back it keeps (missing: no limit Postiz knows of)
  metrics: {
    actions: AdsActionType[];
    attribution?: AdsAttribution;
    entityResults: boolean;
    breakdowns: AdsBreakdown[];
    maxDaysBack?: number;
  };
  // what LEADS and SALES need: a lead form, a website conversion event
  conversions: { leadForms: boolean; events: boolean };
  // what an existing campaign, ad set or ad can have changed besides its
  // status and budget, per level
  edit: Record<
    AdsLevel,
    { name: boolean; endTime: boolean; excludeLocations: boolean }
  >;
  // a paused copy can be made (duplicate)
  duplicate: boolean;
  // ad sets and ads can be listed for the whole ad account, without
  // choosing their campaign or ad set first
  listWithoutParent: boolean;
  // after a big edit (a budget moved by more than about 20%, a new
  // audience) the network learns again for about this long: edits to the
  // same thing inside it are held for a person (missing: no such phase)
  editCooldownHours?: number;
  // the optional readers this network has (the methods below)
  history: boolean;
  // placements a network preview can be drawn for, empty: none
  previews: Array<{ id: string; label: string }>;
  // false: only an ad that exists can be previewed, not one being written
  // (missing: both)
  previewNewAds?: boolean;
  reachEstimate: boolean;
  audiences: { read: boolean; lookalike: boolean };
  adLibrary: boolean;
  // how the network spends a daily budget, for the words of the spend
  // summary: 'average' a day on average (some days more), 'even' about the
  // same each day, 'target' a daily budget the network documents no ceiling of
  budgetPacing: 'average' | 'even' | 'target';
  // "per day" or "in total" can't be changed once the campaign is created
  budgetTypeLocked: boolean;
  // the longest text and headline of a new ad, where the network has a limit
  textLimits: { text?: number; headline?: number };
  // the parts of a new ad besides its text the network takes (missing: a
  // headline and a description both)
  creativeFields?: { headline: boolean; description: boolean };
  // how the preview draws a new ad: a feed post, or an image-first Pin
  preview: 'feed' | 'pin';
  // what taking a campaign, ad set or ad away does on the network: archived
  // or deleted, and whether it can be brought back
  remove: { verb: 'archive' | 'delete'; reversible: boolean };
  callToActions: string[];
  targeting: {
    locationTypes: string[];
    // locations can be left out
    excludeLocations: boolean;
    age: boolean;
    // the youngest and oldest age the network takes (65 means 65 and over)
    ageRange: { min: number; max: number };
    genders: boolean;
    interests: boolean;
    // saved audiences can be targeted and left out
    audiences: boolean;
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

// What kind of refusal it was, for the page and agents to act on:
// RATE_LIMITED try again later, POLICY the network's rules refused the ad,
// INVALID what was sent can't be used, PERMISSION the login lacks a
// permission, OTHER anything else
export type AdsProviderErrorCode =
  | 'RATE_LIMITED'
  | 'POLICY'
  | 'INVALID'
  | 'PERMISSION'
  | 'OTHER';

// Anything else the network refused, the message can be shown to the user
export class AdsProviderError extends Error {
  constructor(
    message: string,
    public code: AdsProviderErrorCode = 'OTHER',
    // trying the same request again later can work
    public retryable = code === 'RATE_LIMITED'
  ) {
    super(message);
  }
}

// An ad network (Meta, Google, TikTok...). Ads are connected separately from
// the channels: the permissions to run ads are other permissions, and asking
// for them when a channel is added would fail the connect of everyone that
// declines them.
export abstract class AdsProviderAbstract {
  abstract identifier: string;
  abstract name: string;

  // A list with pages left after the last page a provider reads (its
  // maxPages) is refused, never used incomplete: "pause everything" would
  // leave the rest running and say it paused it all, and a spend check
  // would count part of the ad account.
  static incompleteList() {
    return new AdsProviderError(
      'This ad account has more than Postiz can read in one list, so it is not used incomplete',
      'OTHER'
    );
  }

  // The daily budget the network also sets for a lifetime one, in the main
  // unit (X spreads it over the days of the schedule): what it may spend a
  // day. None where a lifetime budget has no daily one of its own.
  lifetimeDaily(
    budget: AdsBudget,
    schedule: AdsSchedule | undefined,
    currency: string
  ): number | undefined {
    return undefined;
  }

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

  // the numbers of one ad account for the range, in total and per day; with
  // options, of one campaign, ad set or ad (capabilities.metrics
  // .entityResults) and split by a breakdown (capabilities.metrics
  // .breakdowns)
  abstract results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options?: AdsResultsOptions
  ): Promise<AdsResults>;

  // a token that expires is renewed with its refresh token, networks whose
  // tokens don't expire leave it out
  refreshToken?(refreshToken: string): Promise<AdsAuthDetails>;

  abstract capabilities(): AdsCapabilities;

  // the ad sets of a campaign (level ADSET) or the ads of an ad set (level
  // AD, with what they show), with their numbers for the range. Without a
  // parent, every ad set or ad of the ad account
  // (capabilities.listWithoutParent).
  abstract entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string | undefined,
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

  // locations, interests, or the ad account's saved audiences (an empty
  // query lists the audiences)
  abstract searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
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

  // The readers and writers below are optional: a network that has them
  // says so in its capabilities, Postiz never calls one that is missing.

  // a PAUSED copy of a campaign (with its ad sets and ads), an ad set (with
  // its ads) or an ad, next to the original (capabilities.duplicate)
  duplicate?(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    spec: AdsDuplicateSpec
  ): Promise<AdsCreated>;

  // After a create whose answer was lost (a timeout), what it made: the
  // campaign (or ad) with exactly this name created since `since` (ISO
  // 8601), with what is under it. Null when nothing was made.
  findCreated?(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null>;

  // what changed on the network in the range, newest first
  // (capabilities.history)
  history?(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsHistoryEvent[]>;

  // the network's own drawing of an existing ad, or of a new one from its
  // creative, in one of capabilities.previews
  preview?(
    accessToken: string,
    account: AdsAccountReference,
    request: { adId?: string; creative?: AdsCreativeSpec; placement: string }
  ): Promise<AdsPreview>;

  // how many people a targeting could reach (capabilities.reachEstimate)
  reachEstimate?(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate>;

  // the saved audiences, with their size (capabilities.audiences.read)
  audiences?(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]>;

  // makes a lookalike audience, it costs nothing until an ad uses it
  // (capabilities.audiences.lookalike)
  createLookalike?(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsLookalikeSpec
  ): Promise<AdsAudience>;

  // lead forms of the ad account's identities (capabilities.conversions
  // .leadForms)
  leadForms?(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsLeadForm[]>;

  // the filled forms of one lead form in the range, for an admin's download
  leads?(
    accessToken: string,
    account: AdsAccountReference,
    formId: string,
    range: AdsDateRange
  ): Promise<AdsLead[]>;

  // website events that can be optimized for (capabilities.conversions
  // .events)
  conversionEvents?(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]>;

  // ads in the network's public library (capabilities.adLibrary)
  adLibrary?(
    accessToken: string,
    query: { q: string; country: string }
  ): Promise<AdsLibraryAd[]>;
}

export interface AdsProviderParams {
  provider: string;
  // what calls the network (apply a change, read its numbers after) runs on
  // the network's own queue: how many at once across every worker, and how
  // many start per second, under the network's write limits
  maxConcurrentJob: number;
  perSecond: number;
}

export function AdsProvider(params: AdsProviderParams) {
  return function (target: any) {
    Injectable()(target);

    const existingMetadata =
      Reflect.getMetadata('ads-provider', AdsProviderAbstract) || [];

    existingMetadata.push({ target, ...params });

    Reflect.defineMetadata(
      'ads-provider',
      existingMetadata,
      AdsProviderAbstract
    );
  };
}
