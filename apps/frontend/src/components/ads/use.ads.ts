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

export interface AdsMetricsInterface {
  spend: number;
  impressions: number;
  reach?: number;
  clicks: number;
  ctr?: number;
  cpc?: number;
  cpm?: number;
  frequency?: number;
}

export interface AdsResultsInterface {
  currency: string;
  totals: AdsMetricsInterface;
  daily: Array<AdsMetricsInterface & { date: string }>;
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
}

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

// a failed request (the network refused, the connection expired: 409) carries
// the message to show
const json = async (response: Response) => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AdsRequestError(
      typeof body?.message === 'string' ? body.message : 'Something went wrong',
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

// nothing to ask while the connection needs to be connected again
export const useAdsResults = (
  adAccountId: string,
  range: AdsDateRange,
  expired: boolean
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/results?from=${range.from}&to=${range.to}`
      )
    );
  }, [adAccountId, range.from, range.to]);
  return useSWR<AdsResultsInterface, AdsRequestError>(
    expired ? null : `ads-results-${adAccountId}-${range.from}-${range.to}`,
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
  levels: Record<AdsLevel, string>;
  budgetLevel: AdsLevel;
  goals: string[];
  boost: { sources: string[]; goals: string[] };
  createCampaign: boolean;
  // a new ad can be added to an existing ad set
  createAd: boolean;
  // false: an ad has no status, added to a running ad set it runs at once
  adStatus: boolean;
  // the picture or video of a new ad
  media: { required: boolean; types: Array<'image' | 'video'> };
  // how a daily budget is spent: on average, evenly, or as a target
  budgetPacing: 'average' | 'even' | 'target';
  // "per day" / "in total" is fixed once created
  budgetTypeLocked: boolean;
  textLimits: { text?: number; headline?: number };
  preview: 'feed' | 'pin';
  callToActions: string[];
  targeting: {
    locationTypes: string[];
    age: boolean;
    genders: boolean;
    interests: boolean;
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
  lifetimeBudget?: number;
}

export interface AdsChangeInterface {
  id: string;
  adAccountId: string;
  provider: string;
  action: string;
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
  // JSON: what the network created, or how the target looks after it
  // ({after}) or now ({now}, when it changed on the network meanwhile)
  result?: string;
  createdAt: string;
  updatedAt: string;
  adAccount: { name: string; currency: string };
  // what it changes, from and to (lists only)
  target?: { level: AdsLevel; entityId: string; entityName?: string };
  set?: AdsChangeValuesInterface;
  before?: AdsChangeValuesInterface;
  // when a change waiting for approval stops waiting
  expiresAt?: string;
}

export interface AdsSpendLimitInterface {
  currency: string;
  limit: {
    maxDailyBudget: number | null;
    maxLifetimeBudget: number | null;
    maxIncreasePercent: number | null;
    agentApply: boolean;
  } | null;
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

// the ad sets of a campaign or the ads of an ad set, asked when expanded
export const useAdsEntities = (
  adAccountId: string,
  level: 'ADSET' | 'AD',
  parentId: string,
  range: AdsDateRange
) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return json(
      await fetch(
        `/ads/accounts/${adAccountId}/entities?level=${level}&parentId=${encodeURIComponent(
          parentId
        )}&from=${range.from}&to=${range.to}`
      )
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

// nothing to ask under two letters
export const useAdsTargetingSearch = (
  adAccountId: string,
  type: 'location' | 'interest',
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
    q.trim().length >= 2 ? `ads-targeting-${adAccountId}-${type}-${q}` : null,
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
    (kind: 'ads-changes-' | 'ads-entities-') =>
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
    return json(await fetch(`/ads/changes?${query.toString()}`));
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
