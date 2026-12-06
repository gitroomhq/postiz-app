'use client';

import { useCallback } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';

export interface AdsProviderInterface {
  identifier: string;
  name: string;
  // the channels whose posts it promotes
  channels: string[];
}

export interface AdsConnectionInterface {
  id: string;
  provider: string;
  internalId: string;
  name: string;
  picture?: string;
  refreshNeeded: boolean;
  tokenExpiration?: string;
  createdAt: string;
}

export type AdsAccountStatus =
  | 'ACTIVE'
  | 'DISABLED'
  | 'UNSETTLED'
  | 'IN_REVIEW'
  | 'CLOSED';

export interface AdsAvailableAccountInterface {
  id: string;
  name: string;
  currency: string;
  timezoneName: string;
  status: AdsAccountStatus;
  platformStatus: string;
  business?: string;
  selected: boolean;
}

export interface AdAccountInterface {
  id: string;
  connectionId: string;
  provider: string;
  externalId: string;
  name: string;
  currency: string;
  timezoneName: string;
  status: AdsAccountStatus;
  platformStatus?: string;
  business?: string;
  // who its ads run as (its Page...), when the network has a picture
  picture?: string | null;
  connection: { name: string; picture?: string; refreshNeeded: boolean };
}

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

export type AdsBreakdown =
  | 'AGE'
  | 'GENDER'
  | 'COUNTRY'
  | 'REGION'
  | 'PLACEMENT'
  | 'DEVICE'
  | 'PLATFORM';

// how conversions are counted (7-day click, 1-day view...)
export interface AdsAttributionInterface {
  clickDays?: number;
  viewDays?: number;
  label: string;
}

export interface AdsMetricsInterface {
  spend: number;
  impressions: number;
  reach?: number;
  clicks: number;
  // a percent
  ctr?: number;
  cpc?: number;
  cpm?: number;
  frequency?: number;
  linkClicks?: number;
  videoViews?: number;
  actions?: Array<{ type: AdsActionType; count: number; value?: number }>;
  // what the campaign optimizes for, counted
  results?: number;
  resultType?: AdsActionType | 'REACH' | 'IMPRESSION';
  costPerResult?: number;
  conversionValue?: number;
  roas?: number;
  attribution?: AdsAttributionInterface;
  currency?: string;
}

export interface AdsResultsInterface {
  currency: string;
  totals: AdsMetricsInterface;
  // per day, or per week (from Monday) with timeIncrement week
  daily: Array<AdsMetricsInterface & { date: string }>;
  // the days the network still has, when fewer than asked
  coverage?: AdsDateRange;
  breakdown?: {
    by: AdsBreakdown;
    rows: Array<AdsMetricsInterface & { key: string; label: string }>;
  };
  timeIncrement?: 'week';
  // when the network was read (the numbers are kept up to 15 minutes)
  fetchedAt?: string;
}

export interface AdsMoneyInterface {
  amount: number;
  currency: string;
}

// the advertiser's own switch, apart from what is delivering and why
export interface AdsDeliveryInterface {
  switch: 'ON' | 'OFF' | null;
  state:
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
  reason?:
    | 'PARENT_OFF'
    | 'ENDED'
    | 'BUDGET_SPENT'
    | 'BILLING'
    | 'POLICY'
    | 'ACCOUNT'
    | 'OTHER';
  text?: string;
  // still learning who to show it to, or can't finish learning
  learning?: 'LEARNING' | 'LIMITED' | 'DONE';
}

export type AdsGoal =
  | 'AWARENESS'
  | 'TRAFFIC'
  | 'ENGAGEMENT'
  | 'VIDEO_VIEWS'
  | 'LEADS'
  | 'SALES';

export interface AdsCampaignInterface {
  id: string;
  name: string;
  status:
    | 'ACTIVE'
    | 'PAUSED'
    | 'IN_REVIEW'
    | 'REJECTED'
    | 'ISSUES'
    | 'ARCHIVED';
  platformStatus: string;
  // missing in numbers cached before it was added
  delivery?: AdsDeliveryInterface;
  objective?: string;
  goal?: AdsGoal;
  dailyBudget?: AdsMoneyInterface;
  lifetimeBudget?: AdsMoneyInterface;
  startTime?: string;
  stopTime?: string;
  metrics?: AdsMetricsInterface;
}

export interface AdsDateRange {
  from: string;
  to: string;
}

const swrOptions = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  revalidateIfStale: false,
  revalidateOnMount: true,
  refreshWhenHidden: false,
  refreshWhenOffline: false,
};

export class AdsRequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// what a refused request says: the ad network's or the server's words, or
// the fields a check of the request refused (a list)
export const adsErrorMessage = (body: any, fallback: string): string =>
  typeof body?.message === 'string'
    ? body.message
    : Array.isArray(body?.message) && body.message.length
    ? body.message
        .filter((message: unknown) => typeof message === 'string')
        .join(', ')
    : fallback;

// an amount as typed: digits with one decimal point or comma, never a
// thousands separator ("1,000" is refused, not read as 1, even in a
// currency with 3 decimals), with no more decimals than the currency has.
// null when it isn't one
export const parseAdsAmount = (value: string, decimals = 2): number | null => {
  const text = value.trim();
  if (!/^\d+([.,]\d+)?$/.test(text)) {
    return null;
  }
  const [whole, fraction = ''] = text.split(/[.,]/);
  if (
    fraction.length > decimals ||
    (text.includes(',') && fraction.length === 3)
  ) {
    return null;
  }
  return Number(`${whole}.${fraction || '0'}`);
};

// an amount kept to the currency's decimals (3 for KWD, 0 for JPY)
export const roundAdsAmount = (amount: number, decimals = 2) =>
  Math.round(amount * 10 ** decimals) / 10 ** decimals;

// a failed request (the network refused, the connection expired: 409) carries
// the message to show
const json = async (response: Response) => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AdsRequestError(
      adsErrorMessage(body, 'Something went wrong'),
      response.status
    );
  }
  return body;
};

// nothing to ask while the organization can't use ads (ADS_ENABLED and
// ADS_ORGANIZATIONS)
export const useAdsProviders = () => {
  const fetch = useFetch();
  const user = useUser();
  const load = useCallback(async () => {
    return json(await fetch('/ads/providers'));
  }, []);
  return useSWR<AdsProviderInterface[], AdsRequestError>(
    user?.ads ? 'ads-providers' : null,
    load,
    swrOptions
  );
};

export const useAdsConnections = () => {
  const fetch = useFetch();
  const user = useUser();
  const load = useCallback(async () => {
    return json(await fetch('/ads/connections'));
  }, []);
  return useSWR<AdsConnectionInterface[], AdsRequestError>(
    user?.ads ? 'ads-connections' : null,
    load,
    swrOptions
  );
};

export const useAdAccounts = () => {
  const fetch = useFetch();
  const user = useUser();
  const load = useCallback(async () => {
    return json(await fetch('/ads/accounts'));
  }, []);
  return useSWR<AdAccountInterface[], AdsRequestError>(
    user?.ads ? 'ads-accounts' : null,
    load,
    swrOptions
  );
};

// the ad accounts a connection can see on the network
export const useAdsAvailableAccounts = (connectionId?: string) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/connections/${connectionId}/accounts`));
  }, [connectionId]);
  return useSWR<AdsAvailableAccountInterface[]>(
    connectionId ? `ads-available-${connectionId}` : null,
    load,
    swrOptions
  );
};

export interface AdsResultsOptions {
  // one campaign, ad set or ad
  level?: AdsLevel;
  entityId?: string;
  breakdown?: AdsBreakdown;
  timeIncrement?: 'day' | 'week';
}

const resultsQuery = (range: AdsDateRange, options: AdsResultsOptions = {}) =>
  new URLSearchParams({
    from: range.from,
    to: range.to,
    ...(options.level && options.entityId
      ? { level: options.level, entityId: options.entityId }
      : {}),
    ...(options.breakdown ? { breakdown: options.breakdown } : {}),
    ...(options.timeIncrement ? { timeIncrement: options.timeIncrement } : {}),
  }).toString();

// nothing to ask while the connection needs to be connected again
export const useAdsResults = (
  adAccountId: string,
  range: AdsDateRange,
  expired: boolean,
  options: AdsResultsOptions = {}
) => {
  const fetch = useFetch();
  const query = resultsQuery(range, options);
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/results?${query}`));
  }, [adAccountId, query]);
  return useSWR<AdsResultsInterface, AdsRequestError>(
    expired ? null : `ads-results-${adAccountId}-${query}`,
    load,
    swrOptions
  );
};

// the account check over the range: what to fix, with the change for it
export const useAdsCheck = (
  adAccountId: string,
  range: AdsDateRange,
  expired: boolean
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/check?from=${range.from}&to=${range.to}`
      )
    );
  }, [adAccountId, range.from, range.to]);
  return useSWR<AdsCheckInterface, AdsRequestError>(
    expired ? null : `ads-check-${adAccountId}-${range.from}-${range.to}`,
    load,
    swrOptions
  );
};

// what changed on the network itself in the range (capabilities.history)
export const useAdsHistory = (
  adAccountId: string,
  range: AdsDateRange,
  enabled: boolean
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/history?from=${range.from}&to=${range.to}`
      )
    );
  }, [adAccountId, range.from, range.to]);
  return useSWR<AdsHistoryEventInterface[], AdsRequestError>(
    enabled ? `ads-history-${adAccountId}-${range.from}-${range.to}` : null,
    load,
    swrOptions
  );
};

// the last days of the ad account: the network counts the results in its
// timezone, not the browser's
export const adsLastDays = (
  days: number,
  timezoneName: string
): AdsDateRange => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezoneName,
  }).format(new Date());
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: from.toISOString().slice(0, 10), to: today };
};

// nothing to ask while the connection needs to be connected again
export const useAdsCampaigns = (
  adAccountId: string,
  range: AdsDateRange,
  expired: boolean
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/campaigns?from=${range.from}&to=${range.to}`
      )
    );
  }, [adAccountId, range.from, range.to]);
  return useSWR<AdsCampaignInterface[], AdsRequestError>(
    expired ? null : `ads-campaigns-${adAccountId}-${range.from}-${range.to}`,
    load,
    swrOptions
  );
};

export type AdsLevel = 'CAMPAIGN' | 'ADSET' | 'AD';

export interface AdsEntityInterface {
  id: string;
  level: AdsLevel;
  parentId?: string;
  name: string;
  status: AdsCampaignInterface['status'];
  platformStatus: string;
  delivery?: AdsDeliveryInterface;
  dailyBudget?: AdsMoneyInterface;
  lifetimeBudget?: AdsMoneyInterface;
  startTime?: string;
  stopTime?: string;
  objective?: string;
  goal?: AdsGoal;
  // what the network optimizes delivery for (ad sets)
  optimization?: string;
  metrics?: AdsMetricsInterface;
  // ads only
  creative?: AdsCreativeInterface;
}

// what an ad shows, as the network shares it
export interface AdsCreativeInterface {
  thumbnail?: string;
  image?: string;
  video?: boolean;
  text?: string;
  headline?: string;
  url?: string;
  // where the ad sends people, and its button
  link?: string;
  callToAction?: string;
  // more than one picture (a carousel)
  cards?: number;
}

// the switch and delivery of a row, from its status when the numbers were
// cached before the network said them
export const adsDeliveryOf = (
  entity: Pick<AdsEntityInterface, 'status' | 'delivery'>
): AdsDeliveryInterface =>
  entity.delivery ||
  (
    {
      ACTIVE: { switch: 'ON', state: 'ACTIVE' },
      PAUSED: { switch: 'OFF', state: 'OFF' },
      IN_REVIEW: { switch: 'ON', state: 'IN_REVIEW' },
      REJECTED: { switch: 'ON', state: 'REJECTED', reason: 'POLICY' },
      ISSUES: { switch: 'ON', state: 'NOT_DELIVERING', reason: 'OTHER' },
      ARCHIVED: { switch: null, state: 'ARCHIVED' },
    } as Record<AdsEntityInterface['status'], AdsDeliveryInterface>
  )[entity.status] || {
    switch: null,
    state: 'NOT_DELIVERING',
    reason: 'OTHER',
  };

export interface AdsTargetingOptionInterface {
  id: string;
  name: string;
  type: string;
  description?: string;
}

export interface AdsCapabilitiesInterface {
  currency: string;
  // the decimals a budget takes in this currency (0 for JPY)
  currencyDecimals: number;
  // the smallest daily budget in the account's currency, when known
  minimumDailyBudget?: AdsMoneyInterface;
  levels: Record<AdsLevel, string>;
  budgetLevel: AdsLevel;
  goals: string[];
  // link: a promoted post takes a link and a button of its own
  boost: { sources: string[]; goals: string[]; link: boolean };
  createCampaign: boolean;
  // a new ad can be added to an existing ad set
  createAd: boolean;
  // false: an ad has no status, added to a running ad set it runs at once
  adStatus: boolean;
  // the picture or video of a new ad; more than one (up to max) makes a
  // carousel
  media: { required: boolean; types: Array<'image' | 'video'>; max: number };
  metrics: {
    actions: AdsActionType[];
    attribution?: AdsAttributionInterface;
    // one campaign, ad set or ad can be read alone
    entityResults: boolean;
    breakdowns: AdsBreakdown[];
    maxDaysBack?: number;
  };
  // what LEADS and SALES count
  conversions: { leadForms: boolean; events: boolean };
  // what can be changed besides status and budget, per level
  edit: Record<
    AdsLevel,
    { name: boolean; endTime: boolean; excludeLocations: boolean }
  >;
  duplicate: boolean;
  // ad sets and ads can be listed for the whole account
  listWithoutParent: boolean;
  // edits rest this long after a big one (the network's learning)
  editCooldownHours?: number;
  history: boolean;
  previews: Array<{ id: string; label: string }>;
  // false: only an ad that exists can be previewed (missing: both)
  previewNewAds?: boolean;
  reachEstimate: boolean;
  audiences: { read: boolean; lookalike: boolean };
  adLibrary: boolean;
  // how a daily budget is spent: on average, evenly, or as a target
  budgetPacing: 'average' | 'even' | 'target';
  // "per day" / "in total" is fixed once created
  budgetTypeLocked: boolean;
  textLimits: { text?: number; headline?: number };
  // the parts of a new ad besides its text (missing: both)
  creativeFields?: { headline: boolean; description: boolean };
  preview: 'feed' | 'pin';
  callToActions: string[];
  targeting: {
    locationTypes: string[];
    excludeLocations: boolean;
    age: boolean;
    // 65 (or 55) means and older
    ageRange: { min: number; max: number };
    genders: boolean;
    interests: boolean;
    audiences: boolean;
  };
  declarations: Array<{
    id: string;
    label: string;
    options: Array<{ id: string; label: string }>;
  }>;
  minimumDailyBudgetUsd?: number;
  // archived or deleted on the network, and whether it can come back
  remove?: { verb: 'archive' | 'delete'; reversible: boolean };
  notes: string[];
}

export interface AdsIdentityInterface {
  id: string;
  name: string;
  picture?: string;
  type: string;
}

export interface AdsBoostablePostInterface {
  id: string;
  content: string;
  image?: string;
  publishDate: string;
  releaseURL?: string;
  integration: {
    id: string;
    name: string;
    picture?: string;
    providerIdentifier: string;
  };
}

export type AdsChangeStatus =
  | 'WAITING_FOR_POST'
  | 'PROPOSED'
  | 'APPROVED'
  | 'APPLYING'
  | 'APPLIED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'EXPIRED'
  | 'DRIFTED'
  | 'FAILED';

// how a campaign, ad set or ad looked, or what a change sets on it
export interface AdsChangeValuesInterface {
  status?: string;
  dailyBudget?: number;
  // a daily budget set to start later (the next day): what a new one
  // replaces
  nextDailyBudget?: number;
  lifetimeBudget?: number;
  name?: string;
  // ISO, null: no end
  stopTime?: string | null;
  endTime?: string | null;
  excludeLocations?: AdsTargetingOptionInterface[];
}

export type AdsChangeAction =
  | 'PAUSE'
  | 'ACTIVATE'
  | 'SET_BUDGET'
  | 'ARCHIVE'
  | 'BOOST_POST'
  | 'CREATE_CAMPAIGN'
  | 'CREATE_AD'
  | 'DUPLICATE'
  | 'UPDATE'
  | 'CREATE_AUDIENCE';

export interface AdsChangeInterface {
  id: string;
  adAccountId: string;
  provider: string;
  action: AdsChangeAction;
  riskClass: 'REDUCES_SPEND' | 'NO_SPEND' | 'ADDS_SPEND' | 'DESTRUCTIVE';
  summary: string;
  status: AdsChangeStatus;
  postId?: string;
  createdById?: string;
  createdByAgent: boolean;
  // the agent's app and why it asked
  agentName?: string;
  reason?: string;
  approvedById?: string;
  approvedAt?: string;
  appliedAt?: string;
  // who rejected or withdrew it, and the admin's note
  rejectedById?: string;
  note?: string;
  error?: string;
  // what the network created ({entities}), or how the target looks after
  // it ({after}) or now ({now}, when it changed on the network meanwhile);
  // recovered: found on the network after its answer was lost
  result?: {
    entities?: Array<{ level: AdsLevel; id: string }>;
    after?: AdsChangeValuesInterface;
    now?: AdsChangeValuesInterface;
    recovered?: boolean;
  };
  // names of who asked, approved and rejected it
  createdByName?: string;
  approvedByName?: string;
  rejectedByName?: string;
  // proposed together with others (a batch, pause everything)
  groupId?: string;
  // the account check finding it answers
  findingId?: string;
  // the applied change it takes back
  undoOf?: string;
  // what it adds to the spend
  spend?: {
    daily?: number;
    lifetime?: number;
    increasePercent?: number;
    addedDaily?: number;
    // a new budget in total, or what a raise of one adds
    addedLifetime?: number;
  };
  // shown to whoever approves it (learning phase, month's pace)
  warnings: string[];
  // a week after it was applied: the numbers before and after
  impact?: {
    before?: AdsMetricsInterface;
    after?: AdsMetricsInterface;
    days?: number;
    readAt?: string;
    unavailable?: boolean;
  };
  createdAt: string;
  updatedAt: string;
  adAccount: { name: string; currency: string };
  // what it changes, from and to
  target?: { level: AdsLevel; entityId: string; entityName?: string };
  set?: AdsChangeValuesInterface;
  before?: AdsChangeValuesInterface;
  // when a change waiting for approval stops waiting
  expiresAt?: string;
}

// the answer to a proposal: the change, and where an admin approves it
export type AdsProposalResponse = AdsChangeInterface & {
  approvalUrl?: string;
  // the same idempotency key was sent before
  repeated?: boolean;
};

export interface AdsProtectedEntityInterface {
  level: AdsLevel;
  id: string;
  name: string;
}

export interface AdsSpendLimitInterface {
  currency: string;
  currencyDecimals: number;
  limit: {
    maxDailyBudget: number | null;
    maxLifetimeBudget: number | null;
    maxIncreasePercent: number | null;
    agentApply: boolean;
    // everything running together, a day
    maxAccountDailyBudget: number | null;
    // hours between two budget or setting changes of the same thing
    cooldownHours: number | null;
    // only a person may change these
    protectedEntities: AdsProtectedEntityInterface[];
    // the account's goals
    targetCpa: number | null;
    targetRoas: number | null;
    monthlyBudget: number | null;
    monthlyBudgetHard: boolean;
    mainConversion: AdsActionType | null;
  } | null;
}

export type AdsCheckStatus =
  | 'pass'
  | 'fail'
  | 'unknown'
  | 'not_applicable'
  | 'too_early';

// one problem the account check found, and the change that answers it
export interface AdsFindingInterface {
  id: string;
  checkId: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  entity?: { level: AdsLevel; id: string; name: string };
  evidence: Array<{
    metric: string;
    value: number;
    compareTo?: number;
    window: string;
  }>;
  atStake?: number;
  suggestedChange?: {
    action: 'PAUSE' | 'SET_BUDGET';
    level: AdsLevel;
    entityId: string;
    budgetType?: 'DAILY' | 'LIFETIME';
    amount?: number;
    // the budget it was worked out from, sent back with it
    from?: number;
  };
  // the answer is a new picture or text: write a new post
  refreshCreative?: boolean;
}

export interface AdsCheckInterface {
  currency: string;
  range: AdsDateRange;
  fetchedAt?: string;
  checks: Array<{
    id: string;
    severity: 'high' | 'medium' | 'low';
    title: string;
    status: AdsCheckStatus;
    // why it couldn't be judged
    why?: string;
    findings: AdsFindingInterface[];
  }>;
}

// what changed on the network, by anyone
export interface AdsHistoryEventInterface {
  time: string;
  level: AdsLevel;
  entityId: string;
  entityName?: string;
  event: string;
  from?: string;
  to?: string;
  actor?: string;
}

export interface AdsAudienceInterface {
  id: string;
  name: string;
  type: string;
  size?: number;
  ready: boolean;
}

export interface AdsLeadFormInterface {
  id: string;
  name: string;
  status: string;
  identityId?: string;
  leads?: number;
}

export interface AdsConversionEventInterface {
  id: string;
  name: string;
  type: AdsActionType;
  source?: string;
  active?: boolean;
}

export interface AdsLibraryAdInterface {
  id: string;
  advertiser: string;
  text?: string;
  headline?: string;
  startTime?: string;
  endTime?: string;
  url?: string;
  platforms?: string[];
}

export interface AdsReachEstimateInterface {
  min?: number;
  max?: number;
  dailyResults?: { min?: number; max?: number; type?: string };
}

export interface AdsPreviewInterface {
  url: string;
  height?: number;
}

// an AI agent connected to the organization and what it may do with ads
export interface AdsAgentInterface {
  oauthAppId: string;
  name: string;
  connectedAt: string;
  level: 'STANDARD' | 'PROPOSE_ONLY' | 'READ_ONLY';
  maxChangesPerDay: number | null;
  changesToday: number;
}

// no numbers is not zero
export const formatAdsNumber = (value: number | undefined, digits = 0) =>
  value === undefined
    ? '—'
    : new Intl.NumberFormat(undefined, {
        maximumFractionDigits: digits,
      }).format(value);

export const formatAdsMoney = (
  amount: number | undefined,
  currency: string
) => {
  if (amount === undefined) {
    return '—';
  }
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
};

// a change still on its way: the list is asked again until it is done
export const adsChangeOpen = (status: AdsChangeStatus) =>
  ['WAITING_FOR_POST', 'PROPOSED', 'APPROVED', 'APPLYING'].includes(status);

// a change an admin still has to decide (a boost waiting for its post may
// be approved already)
export const adsChangeWaiting = (
  change: Pick<AdsChangeInterface, 'status' | 'approvedAt'>
) =>
  change.status === 'PROPOSED' ||
  (change.status === 'WAITING_FOR_POST' && !change.approvedAt);

// the ad sets of a campaign or the ads of an ad set, asked when expanded;
// parentId 'all': every ad set or ad of the account (the level views, where
// capabilities.listWithoutParent), empty: nothing to ask
export const useAdsEntities = (
  adAccountId: string,
  level: 'ADSET' | 'AD',
  parentId: string,
  range: AdsDateRange
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const query = new URLSearchParams({
      level,
      from: range.from,
      to: range.to,
      ...(parentId !== 'all' ? { parentId } : {}),
    });
    return json(
      await fetch(`/ads/accounts/${adAccountId}/entities?${query.toString()}`)
    );
  }, [adAccountId, level, parentId, range.from, range.to]);
  return useSWR<AdsEntityInterface[], AdsRequestError>(
    parentId
      ? `ads-entities-${adAccountId}-${level}-${parentId}-${range.from}-${range.to}`
      : null,
    load,
    swrOptions
  );
};

// the ads that spent the most in the range (reloaded with the ads of the
// expanded rows: the key starts the same)
export const useAdsTopAds = (adAccountId: string, range: AdsDateRange) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/top-ads?from=${range.from}&to=${range.to}`
      )
    );
  }, [adAccountId, range.from, range.to]);
  return useSWR<AdsEntityInterface[], AdsRequestError>(
    `ads-entities-top-${adAccountId}-${range.from}-${range.to}`,
    load,
    swrOptions
  );
};

export const useAdsCapabilities = (adAccountId: string) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/capabilities`));
  }, [adAccountId]);
  return useSWR<AdsCapabilitiesInterface, AdsRequestError>(
    `ads-capabilities-${adAccountId}`,
    load,
    swrOptions
  );
};

export const useAdsIdentities = (adAccountId: string, enabled: boolean) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/identities`));
  }, [adAccountId]);
  return useSWR<AdsIdentityInterface[], AdsRequestError>(
    enabled ? `ads-identities-${adAccountId}` : null,
    load,
    swrOptions
  );
};

export const useAdsBoostablePosts = (adAccountId: string, enabled: boolean) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/posts`));
  }, [adAccountId]);
  return useSWR<AdsBoostablePostInterface[], AdsRequestError>(
    enabled ? `ads-posts-${adAccountId}` : null,
    load,
    swrOptions
  );
};

// nothing to ask under two letters (saved audiences: all of them)
export const useAdsTargetingSearch = (
  adAccountId: string,
  type: 'location' | 'interest' | 'audience',
  q: string
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/targeting?type=${type}&q=${encodeURIComponent(
          q
        )}`
      )
    );
  }, [adAccountId, type, q]);
  return useSWR<AdsTargetingOptionInterface[], AdsRequestError>(
    q.trim().length >= 2 || type === 'audience'
      ? `ads-targeting-${adAccountId}-${type}-${q}`
      : null,
    load,
    swrOptions
  );
};

// Asks again every list of one kind: the page shows several lists of
// changes (the open ones, the newest, the organization's), and the ad sets
// and ads of every expanded row
export const useAdsReload = () => {
  const { mutate } = useSWRConfig();
  return useCallback(
    (
      kind: 'ads-changes-' | 'ads-entities-' | 'ads-campaigns-' | 'ads-check-'
    ) =>
      mutate((key: string) => typeof key === 'string' && key.startsWith(kind)),
    [mutate]
  );
};

// the newest changes (status 'all'), the ones still on their way ('open') or
// the finished ones ('closed'); without an ad account, the organization's.
// Asked again every few seconds while one is being applied
export const useAdsChanges = (
  adAccountId?: string,
  status: 'open' | 'closed' | 'all' = 'all',
  limit = 100
) => {
  const fetch = useFetch();
  const user = useUser();
  const load = useCallback(async () => {
    const query = new URLSearchParams({
      status,
      limit: String(limit),
      ...(adAccountId ? { adAccountId } : {}),
    });
    // the newest page: "Show earlier changes" asks with a higher limit
    return (await json(await fetch(`/ads/changes?${query.toString()}`)))
      .changes;
  }, [adAccountId, status, limit]);
  return useSWR<AdsChangeInterface[], AdsRequestError>(
    user?.ads ? `ads-changes-${adAccountId || 'all'}-${status}-${limit}` : null,
    load,
    {
      ...swrOptions,
      // "Show earlier changes" asks with a higher limit: keep the list on
      // screen meanwhile
      keepPreviousData: true,
      refreshInterval: (data) =>
        (data || []).some(
          (change) =>
            change.status === 'APPROVED' || change.status === 'APPLYING'
        )
          ? 3000
          : 0,
    }
  );
};

export const useAdsSpendLimit = (adAccountId: string) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/limit`));
  }, [adAccountId]);
  return useSWR<AdsSpendLimitInterface, AdsRequestError>(
    `ads-limit-${adAccountId}`,
    load,
    swrOptions
  );
};

// the lead forms and how many filled them (capabilities.conversions)
export const useAdsLeadForms = (adAccountId: string, enabled: boolean) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/lead-forms`));
  }, [adAccountId]);
  return useSWR<AdsLeadFormInterface[], AdsRequestError>(
    enabled ? `ads-lead-forms-${adAccountId}` : null,
    load,
    swrOptions
  );
};

// website events LEADS and SALES can count (capabilities.conversions)
export const useAdsConversionEvents = (
  adAccountId: string,
  enabled: boolean
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(await fetch(`/ads/accounts/${adAccountId}/conversion-events`));
  }, [adAccountId]);
  return useSWR<AdsConversionEventInterface[], AdsRequestError>(
    enabled ? `ads-conversion-events-${adAccountId}` : null,
    load,
    swrOptions
  );
};

// ads others run, from the network's public library (nothing under two
// letters)
export const useAdsLibrary = (
  adAccountId: string,
  q: string,
  country: string
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const query = new URLSearchParams({ q, country });
    return json(
      await fetch(`/ads/accounts/${adAccountId}/ad-library?${query.toString()}`)
    );
  }, [adAccountId, q, country]);
  return useSWR<AdsLibraryAdInterface[], AdsRequestError>(
    q.trim().length >= 2 && /^[A-Z]{2}$/.test(country)
      ? `ads-library-${adAccountId}-${country}-${q}`
      : null,
    load,
    swrOptions
  );
};

// how many people an audience could reach, asked again when it changes
export const useAdsReach = (
  adAccountId: string,
  request: {
    goal: string;
    targeting: Record<string, unknown>;
    budget?: { type: 'DAILY' | 'LIFETIME'; amount: number };
  } | null
) => {
  const fetch = useFetch();
  const body = request ? JSON.stringify(request) : '';
  const load = useCallback(async () => {
    return json(
      await fetch(`/ads/accounts/${adAccountId}/reach`, {
        method: 'POST',
        body,
      })
    );
  }, [adAccountId, body]);
  return useSWR<AdsReachEstimateInterface, AdsRequestError>(
    body ? `ads-reach-${adAccountId}-${body}` : null,
    load,
    swrOptions
  );
};

// the network's drawing of an ad in one placement (capabilities.previews)
export const useAdsPreview = (
  adAccountId: string,
  request: {
    placement: string;
    adId?: string;
    creative?: Record<string, unknown>;
  } | null
) => {
  const fetch = useFetch();
  const body = request ? JSON.stringify(request) : '';
  const load = useCallback(async () => {
    return json(
      await fetch(`/ads/accounts/${adAccountId}/preview`, {
        method: 'POST',
        body,
      })
    );
  }, [adAccountId, body]);
  return useSWR<AdsPreviewInterface, AdsRequestError>(
    body ? `ads-preview-${adAccountId}-${body}` : null,
    load,
    swrOptions
  );
};

// the AI agents connected to the organization and what each may do
export const useAdsAgents = (enabled: boolean) => {
  const fetch = useFetch();
  const user = useUser();
  const load = useCallback(async () => {
    return json(await fetch('/ads/agents'));
  }, []);
  return useSWR<AdsAgentInterface[], AdsRequestError>(
    user?.ads && enabled ? 'ads-agents' : null,
    load,
    swrOptions
  );
};
