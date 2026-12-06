import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAccountStatus,
  AdsActionCount,
  AdsActionType,
  AdsAdSpec,
  AdsAttribution,
  AdsAudience,
  AdsAuthDetails,
  AdsBoostSpec,
  AdsBreakdown,
  AdsBudget,
  AdsCampaign,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsConversionEvent,
  AdsConversionSpec,
  AdsCreated,
  AdsCreativePreview,
  AdsCreativeSpec,
  AdsDateRange,
  AdsDelivery,
  AdsEntity,
  AdsEntityChange,
  AdsEntityStatus,
  AdsGoal,
  AdsIdentity,
  AdsLeadForm,
  AdsLevel,
  AdsMetrics,
  AdsMoney,
  AdsProvider,
  AdsProviderAbstract,
  AdsProviderError,
  AdsReachEstimate,
  AdsResults,
  AdsResultsOptions,
  AdsSchedule,
  AdsTargeting,
  AdsTargetingOption,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// TikTok API for Business (v1.3, https://business-api.tiktok.com/portal/docs).
// It needs its own developer app (TIKTOK_ADS_APP_ID / TIKTOK_ADS_APP_SECRET),
// not the channels' TikTok app: the app's redirect URL has to be
// <FRONTEND_URL>/ads/connect/tiktok. Every answer is HTTP 200 with a `code`,
// 0 is success (return codes: docs?id=1737172488964097).
//
// Ads run as Spark Ads (organic TikTok posts used as ads): ads with a custom
// identity can't run on TikTok since January 15, 2026 (docs?id=1739470744631298).
// TikTok Business allows 10 requests per second per app
@AdsProvider({ provider: 'tiktok', maxConcurrentJob: 5, perSecond: 5 })
export class TiktokAdsProvider extends AdsProviderAbstract {
  identifier = 'tiktok';
  name = 'TikTok';

  static readonly api = 'https://business-api.tiktok.com/open_api/v1.3';
  static readonly timeout = 30_000;
  // following page_info stops there, an ad account with more is very unusual
  static readonly maxPages = 100;
  static readonly pageSize = 1000;
  // the most ids one filter takes (campaign_ids, adgroup_ids, ad_ids)
  static readonly idsPerRequest = 100;
  // the most video ids /file/video/ad/info/ takes
  static readonly videosPerRequest = 60;
  // a report with stat_time_day covers at most 30 days, one without it 365
  // (docs?id=1740302848100353)
  static readonly dailyReportDays = 30;
  static readonly totalReportDays = 365;
  // where a new video waits for TikTok to make its cover
  static readonly videoChecks = 24;
  static readonly videoInterval = 5_000;
  // the ad text: 1 to 100 characters, no emoji (docs?id=1739953377508354)
  static readonly textLimit = 100;

  // budgets are floats in the currency's main unit, with two decimals except
  // these that take whole numbers (docs?id=1737585839634433)
  static readonly wholeCurrencies = [
    'CLP',
    'HUF',
    'IDR',
    'ISK',
    'JPY',
    'KRW',
    'PYG',
    'TWD',
    'VND',
  ];

  // Enumeration - Advertiser Status (docs?id=1737174886619138)
  static readonly accountStatuses: Record<string, AdsAccountStatus> = {
    STATUS_ENABLE: 'ACTIVE',
    STATUS_DISABLE: 'CLOSED',
    STATUS_PENDING_CONFIRM: 'IN_REVIEW',
    STATUS_PENDING_VERIFIED: 'IN_REVIEW',
    STATUS_PENDING_CONFIRM_MODIFY: 'IN_REVIEW',
    STATUS_WAIT_FOR_BPM_AUDIT: 'IN_REVIEW',
    STATUS_WAIT_FOR_PUBLIC_AUTH: 'IN_REVIEW',
    STATUS_SELF_SERVICE_UNAUDITED: 'IN_REVIEW',
    STATUS_CONTRACT_PENDING: 'IN_REVIEW',
    STATUS_CONFIRM_FAIL: 'DISABLED',
    STATUS_CONFIRM_FAIL_END: 'DISABLED',
    STATUS_CONFIRM_MODIFY_FAIL: 'DISABLED',
    STATUS_LIMIT: 'DISABLED',
  };

  // secondary_status of campaigns, ad groups and ads, without the
  // CAMPAIGN_STATUS_ / ADGROUP_STATUS_ / AD_STATUS_ prefix (Enumeration -
  // Secondary Status, docs?id=1737174886619138). It says what stops it,
  // operation_status is the advertiser's own switch.
  static readonly deliveryStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    DELIVERY_OK: { state: 'ACTIVE' },
    ENABLE: { state: 'ACTIVE' },
    PARTIAL_AUDIT_DELIVERY_OK: { state: 'ACTIVE' },
    REVIEW_PARTIALLY_APPROVED: { state: 'ACTIVE' },
    DISABLE: { state: 'OFF' },
    CAMPAIGN_DISABLE: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    ADGROUP_DISABLE: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    DELETE: { state: 'DELETED' },
    CAMPAIGN_DELETE: { state: 'DELETED' },
    ADGROUP_DELETE: { state: 'DELETED' },
    AUDIT: { state: 'IN_REVIEW' },
    REAUDIT: { state: 'IN_REVIEW' },
    SHADOW_ADGROUP_REAUDIT: { state: 'IN_REVIEW' },
    CREATE: { state: 'IN_REVIEW' },
    AD_PRE_ONLINE: { state: 'IN_REVIEW' },
    ADGROUP_PRE_ONLINE: { state: 'IN_REVIEW' },
    PROCESS_AUDIO: { state: 'IN_REVIEW' },
    PARTIAL_AUDIT_NO_DELIVERY: { state: 'IN_REVIEW' },
    AUDIT_DENY: { state: 'REJECTED', reason: 'POLICY' },
    ADGROUP_AUDIT_DENY: { state: 'REJECTED', reason: 'POLICY' },
    REVIEW_DISAPPROVED: { state: 'REJECTED', reason: 'POLICY' },
    INDUSTRY_QUALIFICATION_DENY: { state: 'NOT_DELIVERING', reason: 'POLICY' },
    INDUSTRY_QUALIFICATION_EXPIRED: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    INDUSTRY_QUALIFICATION_MISSING: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    ADGROUP_INDUSTRY_QUALIFICATION_DENY: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    ADGROUP_INDUSTRY_QUALIFICATION_EXPIRED: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    ADGROUP_INDUSTRY_QUALIFICATION_MISSING: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    NOT_START: { state: 'SCHEDULED' },
    TIME_DONE: { state: 'COMPLETED', reason: 'ENDED' },
    DONE: { state: 'COMPLETED', reason: 'ENDED' },
    BUDGET_EXCEED: { state: 'NOT_DELIVERING', reason: 'BUDGET_SPENT' },
    CAMPAIGN_EXCEED: { state: 'NOT_DELIVERING', reason: 'BUDGET_SPENT' },
    BALANCE_EXCEED: { state: 'NOT_DELIVERING', reason: 'BILLING' },
    ADVERTISER_ACCOUNT_BALANCE_EXCEED: {
      state: 'NOT_DELIVERING',
      reason: 'BILLING',
    },
    ADVERTISER_AUDIT: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ADVERTISER_AUDIT_DENY: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ADVERTISER_REAUDIT: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ADVERTISER_CONTRACT_PENDING: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ADVERTISER_ACCOUNT_PUNISH: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
  };

  static readonly entityStatuses: Record<
    AdsDelivery['state'],
    AdsEntityStatus
  > = {
    ACTIVE: 'ACTIVE',
    SCHEDULED: 'ACTIVE',
    OFF: 'PAUSED',
    COMPLETED: 'PAUSED',
    DRAFT: 'PAUSED',
    IN_REVIEW: 'IN_REVIEW',
    REJECTED: 'REJECTED',
    NOT_DELIVERING: 'ISSUES',
    ARCHIVED: 'ARCHIVED',
    DELETED: 'ARCHIVED',
  };

  // The objective, the ad group's optimization goal and billing event
  // ("Corresponding billing event", docs?id=1739499616346114), where the ad
  // group promotes (promotion_type: not asked for REACH and VIDEO_VIEWS, only
  // WEBSITE_OR_DISPLAY for ENGAGEMENT), the budget mode of a daily budget,
  // and whether the ad takes a link.
  // A non-lifetime budget is the dynamic daily one for TRAFFIC,
  // LEAD_GENERATION and WEB_CONVERSIONS; for REACH, VIDEO_VIEWS and
  // ENGAGEMENT it is allowlist-only, they keep BUDGET_MODE_DAY.
  static readonly goals: Partial<
    Record<
      AdsGoal,
      {
        objective: string;
        optimization: string;
        billing: string;
        promotion?: string;
        promotionTarget?: string;
        dailyMode: string;
        link: 'required' | 'optional' | 'none';
      }
    >
  > = {
    AWARENESS: {
      objective: 'REACH',
      optimization: 'REACH',
      billing: 'CPM',
      dailyMode: 'BUDGET_MODE_DAY',
      link: 'optional',
    },
    TRAFFIC: {
      objective: 'TRAFFIC',
      optimization: 'CLICK',
      billing: 'CPC',
      promotion: 'WEBSITE',
      dailyMode: 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET',
      link: 'required',
    },
    // Community interaction: more followers for the TikTok account
    ENGAGEMENT: {
      objective: 'ENGAGEMENT',
      optimization: 'FOLLOWERS',
      billing: 'OCPM',
      promotion: 'WEBSITE_OR_DISPLAY',
      dailyMode: 'BUDGET_MODE_DAY',
      link: 'none',
    },
    // VIDEO_VIEW can't be used anymore, 6-second focused views replace it
    VIDEO_VIEWS: {
      objective: 'VIDEO_VIEWS',
      optimization: 'ENGAGED_VIEW',
      billing: 'CPV',
      dailyMode: 'BUDGET_MODE_DAY',
      link: 'optional',
    },
    // an Instant Form inside TikTok (docs?id=1739470742024193)
    LEADS: {
      objective: 'LEAD_GENERATION',
      optimization: 'LEAD_GENERATION',
      billing: 'OCPM',
      promotion: 'LEAD_GENERATION',
      promotionTarget: 'INSTANT_PAGE',
      dailyMode: 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET',
      link: 'none',
    },
    // a website event of a pixel (pixel_id + optimization_event)
    SALES: {
      objective: 'WEB_CONVERSIONS',
      optimization: 'CONVERT',
      billing: 'OCPM',
      promotion: 'WEBSITE',
      dailyMode: 'BUDGET_MODE_DYNAMIC_DAILY_BUDGET',
      link: 'required',
    },
  };

  // the goal a campaign's objective maps to
  static readonly objectives: Record<string, AdsGoal> = {
    REACH: 'AWARENESS',
    TRAFFIC: 'TRAFFIC',
    ENGAGEMENT: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEWS',
    LEAD_GENERATION: 'LEADS',
    WEB_CONVERSIONS: 'SALES',
    PRODUCT_SALES: 'SALES',
  };

  // what `result` counts, from the objective of a campaign
  static readonly objectiveResults: Record<string, AdsMetrics['resultType']> = {
    REACH: 'REACH',
    TRAFFIC: 'LINK_CLICK',
    ENGAGEMENT: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEW',
    LEAD_GENERATION: 'LEAD',
    WEB_CONVERSIONS: 'CONVERSION',
    APP_PROMOTION: 'APP_INSTALL',
  };

  // what `result` counts, from the optimization goal of an ad group
  static readonly optimizationResults: Record<
    string,
    AdsMetrics['resultType']
  > = {
    REACH: 'REACH',
    SHOW: 'IMPRESSION',
    CLICK: 'LINK_CLICK',
    TRAFFIC_LANDING_PAGE_VIEW: 'LANDING_PAGE_VIEW',
    ENGAGED_VIEW: 'VIDEO_VIEW',
    ENGAGED_VIEW_FIFTEEN: 'VIDEO_VIEW',
    VIDEO_VIEW: 'VIDEO_VIEW',
    FOLLOWERS: 'ENGAGEMENT',
    PAGE_VISIT: 'ENGAGEMENT',
    PROFILE_VIEWS: 'ENGAGEMENT',
    LEAD_GENERATION: 'LEAD',
    INSTALL: 'APP_INSTALL',
    VALUE: 'PURCHASE',
    CONVERT: 'CONVERSION',
  };

  // Pixel events an ad group can optimize for (optimization_event, Supported
  // Pixel events, docs?id=1739585696931842)
  static readonly eventTypes: Record<string, AdsActionType> = {
    SHOPPING: 'PURCHASE',
    FORM: 'LEAD',
    ON_WEB_CART: 'ADD_TO_CART',
    INITIATE_ORDER: 'CHECKOUT',
    ADD_BILLING: 'CHECKOUT',
    ON_WEB_REGISTER: 'REGISTRATION',
  };

  // the report metrics each action type is counted from (Supported metrics,
  // docs?id=1751443967255553); website and Instant Form leads are both leads
  static readonly actionMetrics: Array<{
    type: AdsActionType;
    fields: string[];
    value?: string;
  }> = [
    { type: 'LINK_CLICK', fields: ['clicks'] },
    { type: 'LANDING_PAGE_VIEW', fields: ['total_landing_page_view'] },
    { type: 'VIDEO_VIEW', fields: ['video_play_actions'] },
    { type: 'LEAD', fields: ['form', 'onsite_form'] },
    {
      type: 'PURCHASE',
      fields: ['complete_payment'],
      value: 'total_complete_payment_rate',
    },
    { type: 'ADD_TO_CART', fields: ['web_event_add_to_cart'] },
    { type: 'CHECKOUT', fields: ['initiate_checkout'] },
    { type: 'REGISTRATION', fields: ['user_registration'] },
    { type: 'CONVERSION', fields: ['conversion'] },
  ];

  // spend is in the ad account's currency; clicks are clicks to the
  // destination. reach (unique people) and result can't be added up.
  static readonly metricFields = [
    'spend',
    'impressions',
    'reach',
    ...new Set(
      TiktokAdsProvider.actionMetrics.flatMap((m) => [
        ...m.fields,
        ...(m.value ? [m.value] : []),
      ])
    ),
  ];
  // a campaign, an ad group or an ad also has its own results
  static readonly rowFields = [
    ...TiktokAdsProvider.metricFields,
    'result',
    'cost_per_result',
  ];
  // audience reports only get what every audience dimension supports
  static readonly breakdownFields = ['spend', 'impressions', 'clicks'];

  // the dimension of an audience report per breakdown
  // (docs?id=1751454103714818); platform is the operating system
  static readonly breakdowns: Partial<Record<AdsBreakdown, string>> = {
    AGE: 'age',
    GENDER: 'gender',
    COUNTRY: 'country_code',
    PLACEMENT: 'placement',
    PLATFORM: 'platform',
  };

  // click_attribution_window / view_attribution_window of an ad group
  static readonly clickDays: Record<string, number> = {
    OFF: 0,
    ONE_DAY: 1,
    SEVEN_DAYS: 7,
    FOURTEEN_DAYS: 14,
    TWENTY_EIGHT_DAYS: 28,
  };
  static readonly viewDays: Record<string, number> = {
    OFF: 0,
    ONE_DAY: 1,
    SEVEN_DAYS: 7,
  };

  // web ad groups count 7 days after a click and 1 day after a view unless
  // they were set otherwise
  // (https://ads.tiktok.com/help/article/attribution-settings-at-the-ad-group-level)
  static readonly defaultAttribution: AdsAttribution = {
    clickDays: 7,
    viewDays: 1,
    label: '7-day click, 1-day view',
  };
  // an ad account or a campaign mixes the windows of its ad groups
  static readonly mixedAttribution: AdsAttribution = {
    label: "Each ad group's own window (7-day click, 1-day view by default)",
  };

  // Enumeration - Call-to-action (docs?id=1737174886619138), without the
  // LIVE and Reach & Frequency ones; VIEW_PROFILE is for ENGAGEMENT only
  static readonly callToActions = [
    'LEARN_MORE',
    'SHOP_NOW',
    'SIGN_UP',
    'CONTACT_US',
    'APPLY_NOW',
    'BOOK_NOW',
    'ORDER_NOW',
    'GET_QUOTE',
    'SUBSCRIBE',
    'DOWNLOAD_NOW',
    'INSTALL_NOW',
    'WATCH_NOW',
    'READ_MORE',
    'VIEW_NOW',
    'LISTEN_NOW',
    'PLAY_GAME',
    'PREORDER_NOW',
    'GET_TICKETS_NOW',
    'GET_SHOWTIMES',
    'CHECK_AVAILABILITY',
    'EXPERIENCE_NOW',
    'INTERESTED',
    'CALL_NOW',
    'SEND_MESSAGE',
    'VISIT_STORE',
    'VIEW_PROFILE',
  ];
  // the button TikTok's own Spark Ads examples use, when none is chosen: a
  // TikTok ad always has one (docs?id=1739470744631298)
  static readonly defaultCallToAction = 'LEARN_MORE';

  // Enumeration - Age Group; 13-17 is left out (it can't be targeted in the
  // US, Latin America, the EEA, the UK, Switzerland and Canada)
  static readonly ageGroups = [
    { id: 'AGE_18_24', min: 18, max: 24 },
    { id: 'AGE_25_34', min: 25, max: 34 },
    { id: 'AGE_35_44', min: 35, max: 44 },
    { id: 'AGE_45_54', min: 45, max: 54 },
    { id: 'AGE_55_100', min: 55, max: 55 },
  ];

  // geo_type of /tool/targeting/search/ as the location types Postiz shows
  static readonly locationTypes: Record<string, string> = {
    COUNTRY: 'country',
    PROVINCE: 'region',
    CITY: 'city',
    DISTRICT: 'district',
    DMA: 'metro',
  };

  // the paths, id fields and report level of each level
  static readonly levels: Record<
    AdsLevel,
    {
      path: string;
      id: string;
      ids: string;
      name: string;
      status: string;
      dataLevel: string;
    }
  > = {
    CAMPAIGN: {
      path: 'campaign',
      id: 'campaign_id',
      ids: 'campaign_ids',
      name: 'campaign_name',
      status: 'campaign_status',
      dataLevel: 'AUCTION_CAMPAIGN',
    },
    ADSET: {
      path: 'adgroup',
      id: 'adgroup_id',
      ids: 'adgroup_ids',
      name: 'adgroup_name',
      status: 'adgroup_status',
      dataLevel: 'AUCTION_ADGROUP',
    },
    AD: {
      path: 'ad',
      id: 'ad_id',
      ids: 'ad_ids',
      name: 'ad_name',
      status: 'ad_status',
      dataLevel: 'AUCTION_AD',
    },
  };

  // operation_status of the status update endpoints; DELETE can't be undone
  static readonly operations: Record<
    NonNullable<AdsEntityChange['status']>,
    string
  > = {
    ACTIVE: 'ENABLE',
    PAUSED: 'DISABLE',
    ARCHIVED: 'DELETE',
  };

  // the access token is expired, empty or invalid
  static readonly tokenCodes = [40102, 40104, 40105];
  // too many requests for the app, the advertiser or a field value
  static readonly rateCodes = [40016, 40100, 40132, 40133];
  // no permission, not allowlisted, not the developer's advertiser, no such
  // advertiser for this login
  static readonly permissionCodes = [
    40001, 40106, 40118, 40119, 40125, 40300, 40301,
  ];
  // TikTok's side: a retry can work (a write conflict, a video still being
  // transcoded, a URL it couldn't fetch, a system error or maintenance)
  static readonly retryCodes = [
    40201, 40202, 40901, 40902, 40903, 40913, 50000, 50002, 51305, 60001,
  ];

  static appId() {
    return process.env.TIKTOK_ADS_APP_ID || '';
  }

  static appSecret() {
    return process.env.TIKTOK_ADS_APP_SECRET || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/tiktok`;
  }

  static advertiserId(account: AdsAccountReference) {
    if (!/^\d+$/.test(account.externalId)) {
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return account.externalId;
  }

  static checkId(id: string) {
    if (!/^\d+$/.test(id || '')) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
  }

  static number(value: any) {
    const parsed = Number(value);
    return value !== null && value !== '' && Number.isFinite(parsed)
      ? parsed
      : undefined;
  }

  // a budget (a float in the main unit), when there is one
  static money(value: any, currency: string): AdsMoney | undefined {
    const amount = TiktokAdsProvider.number(value);
    return amount && amount > 0 ? { amount, currency } : undefined;
  }

  // a budget as TikTok takes it: refused (not rounded) when it has more
  // decimals than the currency allows
  static amount(value: number, currency: string) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new AdsProviderError('The budget must be more than 0', 'INVALID');
    }
    const decimals = TiktokAdsProvider.wholeCurrencies.includes(currency)
      ? 0
      : 2;
    const rounded = Number(value.toFixed(decimals));
    if (Math.abs(rounded - value) > 1e-9) {
      throw new AdsProviderError(
        decimals
          ? `A TikTok budget in ${currency} has at most ${decimals} decimals`
          : `A TikTok budget in ${currency} is a whole number`,
        'INVALID'
      );
    }
    return rounded;
  }

  // TikTok's times are "YYYY-MM-DD HH:MM:SS" in UTC, both ways
  static utc(value: string | number) {
    const time = new Date(value).getTime();
    if (!Number.isFinite(time)) {
      throw new AdsProviderError('Invalid schedule', 'INVALID');
    }
    return new Date(time).toISOString().slice(0, 19).replace('T', ' ');
  }

  static iso(value?: string) {
    if (!value || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
      return undefined;
    }
    const time = Date.parse(`${value.replace(' ', 'T')}Z`);
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  // an IANA name, the reports are in UTC when the ad account has none
  static timezone(...values: any[]) {
    for (const value of values) {
      if (!value || typeof value !== 'string') {
        continue;
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value });
        return value;
      } catch (err) {
        // the next one
      }
    }
    return 'UTC';
  }

  // WEB_CONVERSIONS as a label: Web conversions
  static label(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // the days of the range, in windows a report can cover
  static windows(range: AdsDateRange, days: number): AdsDateRange[] {
    const day = 86_400_000;
    const parse = (date: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(date || '')
        ? Date.parse(`${date}T00:00:00Z`)
        : NaN;
    const format = (time: number) => new Date(time).toISOString().slice(0, 10);

    let from = parse(range.from);
    const to = parse(range.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
      throw new AdsProviderError('Invalid date range', 'INVALID');
    }

    const windows: AdsDateRange[] = [];
    while (from <= to) {
      const end = Math.min(to, from + (days - 1) * day);
      windows.push({ from: format(from), to: format(end) });
      from = end + day;
    }
    return windows;
  }

  // a report filter; the value is a JSON string
  static filter(field: string, values: string[]) {
    return {
      field_name: field,
      filter_type: 'IN',
      filter_value: JSON.stringify(values),
    };
  }

  static chunks<T>(list: T[], size: number) {
    const chunks: T[][] = [];
    for (let i = 0; i < list.length; i += size) {
      chunks.push(list.slice(i, i + size));
    }
    return chunks;
  }

  // the report rows grouped by one dimension
  static grouped(rows: any[], dimension: string) {
    const groups = new Map<string, any[]>();
    for (const row of rows) {
      const key = String(row?.dimensions?.[dimension] ?? '');
      if (key) {
        groups.set(key, [...(groups.get(key) || []), row]);
      }
    }
    return groups;
  }

  // Report rows added up. Every number comes as a string; ctr, cpc, cpm and
  // frequency are worked out from the sums so they read like the other
  // networks' (ctr in percent). Reach and results count unique people, they
  // are only kept from a single row (more rows: more date windows).
  static metrics(
    rows: any[],
    row?: {
      resultType?: AdsMetrics['resultType'];
      attribution?: AdsAttribution;
    }
  ): AdsMetrics {
    const values = rows.map((r) => r?.metrics || {});
    const sum = (field: string) =>
      values.reduce(
        (total, value) => total + (TiktokAdsProvider.number(value[field]) || 0),
        0
      );
    const one = values.length === 1 ? values[0] : undefined;

    const spend = sum('spend');
    const impressions = sum('impressions');
    const clicks = sum('clicks');
    const reach = one ? TiktokAdsProvider.number(one.reach) : undefined;
    const value = sum('total_complete_payment_rate');

    const actions: AdsActionCount[] = TiktokAdsProvider.actionMetrics
      .map((metric) => {
        const count = metric.fields.reduce((t, f) => t + sum(f), 0);
        const worth = metric.value ? sum(metric.value) : 0;
        return {
          type: metric.type,
          count,
          ...(worth > 0 ? { value: worth } : {}),
        };
      })
      .filter((action) => action.count > 0);

    const results =
      row?.resultType && one ? TiktokAdsProvider.number(one.result) : undefined;
    const counted = actions.length > 0 || !!results || value > 0;

    return {
      spend,
      impressions,
      clicks,
      reach,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
      frequency: reach ? impressions / reach : undefined,
      linkClicks: clicks,
      videoViews: sum('video_play_actions'),
      ...(actions.length ? { actions } : {}),
      ...(results !== undefined
        ? {
            results,
            resultType: row!.resultType,
            costPerResult: results
              ? TiktokAdsProvider.number(one!.cost_per_result)
              : undefined,
          }
        : {}),
      ...(value > 0
        ? { conversionValue: value, roas: spend ? value / spend : undefined }
        : {}),
      ...(counted
        ? {
            attribution: row?.attribution || TiktokAdsProvider.mixedAttribution,
          }
        : {}),
    };
  }

  // the windows an ad group counts actions in
  static attribution(adGroup?: any): AdsAttribution {
    const click =
      TiktokAdsProvider.clickDays[adGroup?.click_attribution_window];
    const view = TiktokAdsProvider.viewDays[adGroup?.view_attribution_window];
    if (click === undefined || view === undefined) {
      return TiktokAdsProvider.mixedAttribution;
    }
    return {
      clickDays: click,
      viewDays: view,
      label: [
        click ? `${click}-day click` : 'clicks off',
        view ? `${view}-day view` : 'views off',
      ].join(', '),
    };
  }

  // what an ad group's `result` counts: CONVERT counts its pixel event
  static adGroupResult(adGroup?: any): AdsMetrics['resultType'] {
    const goal = String(adGroup?.optimization_goal || '');
    if (goal === 'CONVERT') {
      return (
        TiktokAdsProvider.eventTypes[adGroup?.optimization_event] ||
        'CONVERSION'
      );
    }
    return TiktokAdsProvider.optimizationResults[goal];
  }

  static delivery(row: any): AdsDelivery {
    const own = String(row?.operation_status || '');
    const secondary = String(row?.secondary_status || '');
    const short = secondary.replace(
      /^(CAMPAIGN_STATUS_|ADGROUP_STATUS_|AD_STATUS_|AD_STAUS_)/,
      ''
    );
    // the sandbox has no secondary_status, the switch is all there is
    const known: Pick<AdsDelivery, 'state' | 'reason'> = !secondary
      ? own === 'ENABLE'
        ? { state: 'ACTIVE' }
        : own === 'DISABLE'
        ? { state: 'OFF' }
        : { state: 'NOT_DELIVERING', reason: 'OTHER' }
      : TiktokAdsProvider.deliveryStates[short] || {
          state: 'NOT_DELIVERING',
          reason: 'OTHER',
        };
    const over = ['DELETED', 'COMPLETED'].includes(known.state);
    // its own switch off is what stops it, whatever else applies
    const state: Pick<AdsDelivery, 'state' | 'reason'> =
      own === 'DISABLE' && !over ? { state: 'OFF' } : known;
    // FROZEN (terminated) can't be turned on again
    const switchable = ['ENABLE', 'DISABLE'].includes(own) && !over;
    return {
      switch: !switchable ? null : own === 'ENABLE' ? 'ON' : 'OFF',
      ...state,
      ...(state.reason === 'OTHER' && short
        ? { text: TiktokAdsProvider.label(short) }
        : {}),
    };
  }

  // The lists ask for every campaign origin: TikTok leaves out Promote
  // campaigns (made in the TikTok app, paid by the same ad account) unless
  // asked, and what they spend is part of the account's
  static readonly origins = ['TT_ADS_PLATFORM', 'PROMOTE'];

  // a daily (or dynamic daily) budget or a lifetime one; none when the
  // campaign holds it (CBO) or it has no limit
  static budgets(row: any, currency: string, level: AdsLevel = 'ADSET') {
    const mode = String(row?.budget_mode || '');
    const budget = TiktokAdsProvider.money(row?.budget, currency);
    // a Promote ad group gives its budget without budget_mode: counted by
    // the day, the most it can spend a day
    if (!mode && row?.campaign_system_origin === 'PROMOTE') {
      return { dailyBudget: budget, lifetimeBudget: undefined };
    }
    // a new daily budget of an ad group starts the next day
    // (scheduled_budget): until then the larger of the two is what it may
    // spend, so the caps count a raise at once and a cut once it starts. A
    // new one replaces the scheduled one (nextDailyBudget); a campaign's
    // changes at once (updateBudget), it replaces today's
    const scheduled = TiktokAdsProvider.money(row?.scheduled_budget, currency);
    const daily =
      scheduled && (!budget || scheduled.amount > budget.amount)
        ? scheduled
        : budget;
    const byDay = [
      'BUDGET_MODE_DAY',
      'BUDGET_MODE_DYNAMIC_DAILY_BUDGET',
    ].includes(mode);
    return {
      dailyBudget: byDay ? daily : undefined,
      ...(level === 'ADSET' &&
      byDay &&
      scheduled &&
      budget &&
      scheduled.amount !== budget.amount
        ? { nextDailyBudget: scheduled }
        : {}),
      lifetimeBudget: mode === 'BUDGET_MODE_TOTAL' ? budget : undefined,
    };
  }

  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics,
    creative?: AdsCreativePreview
  ): AdsEntity {
    const fields = TiktokAdsProvider.levels[level];
    const delivery = TiktokAdsProvider.delivery(row);
    return {
      id: String(row[fields.id]),
      level,
      parentId:
        level === 'ADSET'
          ? String(row.campaign_id)
          : level === 'AD'
          ? String(row.adgroup_id)
          : undefined,
      name: row[fields.name] || String(row[fields.id]),
      status: TiktokAdsProvider.entityStatuses[delivery.state],
      platformStatus: row.secondary_status || row.operation_status || '',
      delivery,
      ...(level !== 'AD'
        ? TiktokAdsProvider.budgets(row, currency, level)
        : {}),
      // campaigns have no schedule; SCHEDULE_FROM_NOW runs until paused (its
      // end is set 10 years later)
      startTime:
        level === 'ADSET'
          ? TiktokAdsProvider.iso(row.schedule_start_time)
          : undefined,
      stopTime:
        level === 'ADSET' && row.schedule_type === 'SCHEDULE_START_END'
          ? TiktokAdsProvider.iso(row.schedule_end_time)
          : undefined,
      objective:
        level === 'CAMPAIGN'
          ? TiktokAdsProvider.label(row.objective_type)
          : undefined,
      goal:
        level === 'CAMPAIGN'
          ? TiktokAdsProvider.objectives[row.objective_type]
          : undefined,
      optimization:
        level === 'ADSET'
          ? TiktokAdsProvider.label(row.optimization_goal)
          : undefined,
      metrics,
      creative,
    };
  }

  // an ad: its text, button and link; the cover of an uploaded video (a
  // Spark Ad of an existing post has no video_id)
  static creative(row: any, covers: Map<string, string>): AdsCreativePreview {
    const images: string[] = row?.image_ids || [];
    return {
      thumbnail: covers.get(String(row?.video_id || '')) || undefined,
      video:
        row?.ad_format === 'SINGLE_VIDEO' ||
        !!row?.video_id ||
        !!row?.tiktok_item_id,
      text: row?.ad_text || undefined,
      link: row?.landing_page_url || undefined,
      callToAction: row?.call_to_action || undefined,
      ...(row?.ad_format === 'CAROUSEL_ADS' && images.length > 1
        ? { cards: images.length }
        : {}),
    };
  }

  // AGE_25_34 as 25-34, AGE_55_100 as 55+, PLACEMENT_TIKTOK as Tiktok
  static breakdownLabel(by: AdsBreakdown, key: string) {
    const age = /^AGE_(\d+)_(\d+)$/.exec(key);
    if (by === 'AGE' && age) {
      return age[2] === '100' ? `${age[1]}+` : `${age[1]}-${age[2]}`;
    }
    if (by === 'COUNTRY') {
      return key;
    }
    return (
      TiktokAdsProvider.label(key.replace(/^(PLACEMENT_|GENDER_)/, '')) || key
    );
  }

  // the ad group's audience. Locations are location ids of
  // /tool/targeting/search/, interests interest category ids, audiences
  // custom audience ids; ages are TikTok's groups, nothing else is rounded
  // to one.
  static targetingSpec(targeting: AdsTargeting) {
    const locations = (targeting.locations || []).map((l) => l.id);
    if (!locations.length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    if (targeting.excludedLocations?.length) {
      throw new AdsProviderError(
        "TikTok can't leave locations out of an ad group",
        'INVALID'
      );
    }

    const min = targeting.ageMin ?? 18;
    const max = targeting.ageMax ?? 55;
    const first = TiktokAdsProvider.ageGroups.findIndex((g) => g.min === min);
    const last = TiktokAdsProvider.ageGroups.findIndex((g) => g.max === max);
    if (first < 0 || last < first) {
      throw new AdsProviderError(
        'TikTok targets ages in groups: 18-24, 25-34, 35-44, 45-54 and 55+',
        'INVALID'
      );
    }

    const genders = [...new Set(targeting.genders || [])];

    return {
      location_ids: locations,
      // always sent: left empty, TikTok includes 13-17 where it can
      age_groups: TiktokAdsProvider.ageGroups
        .slice(first, last + 1)
        .map((g) => g.id),
      gender:
        genders.length === 1
          ? genders[0] === 'male'
            ? 'GENDER_MALE'
            : 'GENDER_FEMALE'
          : 'GENDER_UNLIMITED',
      ...(targeting.interests?.length
        ? { interest_category_ids: targeting.interests.map((i) => i.id) }
        : {}),
      ...(targeting.audiences?.length
        ? { audience_ids: targeting.audiences.map((a) => a.id) }
        : {}),
      ...(targeting.excludedAudiences?.length
        ? {
            excluded_audience_ids: targeting.excludedAudiences.map((a) => a.id),
          }
        : {}),
    };
  }

  // special_industries: HOUSING, EMPLOYMENT, CREDIT, or none of them
  static industries(declarations?: Record<string, string[]>) {
    const chosen = (declarations?.special_industries || []).filter(
      (c) => c && c !== 'NONE'
    );
    if (chosen.some((c) => !['HOUSING', 'EMPLOYMENT', 'CREDIT'].includes(c))) {
      throw new AdsProviderError('Invalid special ad category', 'INVALID');
    }
    return chosen;
  }

  // an identity of identities(): TT_USER:<id> or BC_AUTH_TT:<id>:<bcId>
  static identity(identityId: string): Record<string, string> {
    const [type, id, bcId] = (identityId || '').split(':');
    if (
      !id ||
      !['TT_USER', 'BC_AUTH_TT'].includes(type) ||
      (type === 'BC_AUTH_TT' && !bcId)
    ) {
      throw new AdsProviderError('Choose who the ad is shown as', 'INVALID');
    }
    return {
      identity_type: type,
      identity_id: id,
      ...(type === 'BC_AUTH_TT' ? { identity_authorized_bc_id: bcId } : {}),
    };
  }

  // a button TikTok has (VIEW_PROFILE only on ENGAGEMENT ads), or its
  // default when none is chosen
  static callToAction(goal: AdsGoal, value?: string) {
    if (!value) {
      return TiktokAdsProvider.defaultCallToAction;
    }
    if (
      !TiktokAdsProvider.callToActions.includes(value) ||
      (value === 'VIEW_PROFILE' && goal !== 'ENGAGEMENT')
    ) {
      throw new AdsProviderError(
        `TikTok has no "${value}" button for this goal`,
        'INVALID'
      );
    }
    return value;
  }

  // TikTok takes no emoji in names and ad texts
  static checkName(name: string) {
    if (!name?.trim()) {
      throw new AdsProviderError('Add a name', 'INVALID');
    }
    if (/\p{Extended_Pictographic}/u.test(name)) {
      throw new AdsProviderError(
        "A TikTok name can't contain emoji",
        'INVALID'
      );
    }
  }

  // A new ad is one video with a text (no headline or description on
  // TikTok), the link its goal takes, and a button
  static checkCreative(creative: AdsCreativeSpec, goal: AdsGoal) {
    const settings = TiktokAdsProvider.goals[goal]!;
    const text = (creative.text || '').trim();
    if (!text) {
      throw new AdsProviderError('Add the text of the ad', 'INVALID');
    }
    if (text.length > TiktokAdsProvider.textLimit) {
      throw new AdsProviderError(
        `The text of a TikTok ad is up to ${TiktokAdsProvider.textLimit} characters`,
        'INVALID'
      );
    }
    if (/\p{Extended_Pictographic}/u.test(text)) {
      throw new AdsProviderError(
        "The text of a TikTok ad can't contain emoji",
        'INVALID'
      );
    }
    if (creative.headline?.trim() || creative.description?.trim()) {
      throw new AdsProviderError(
        'A TikTok ad has no headline or description, only its text',
        'INVALID'
      );
    }
    if (
      creative.media.length !== 1 ||
      creative.media[0].type !== 'video' ||
      creative.media[0].headline ||
      creative.media[0].link
    ) {
      throw new AdsProviderError('A new TikTok ad is one video', 'INVALID');
    }

    const link = (creative.link || '').trim();
    if (settings.link === 'required' && !link) {
      throw new AdsProviderError(
        'Add the link the ad sends people to',
        'INVALID'
      );
    }
    if (settings.link === 'none' && link) {
      throw new AdsProviderError(
        "An ad with this goal on TikTok can't have a link",
        'INVALID'
      );
    }
    if (link && !/^https?:\/\/\S+$/.test(link)) {
      throw new AdsProviderError('Invalid link', 'INVALID');
    }
    return link;
  }

  // the ad group of a new campaign, checked before anything is created
  static adGroupSpec(
    tree: {
      goal: AdsGoal;
      budget: AdsBudget;
      schedule: AdsSchedule;
      targeting: AdsTargeting;
      conversion?: AdsConversionSpec;
    },
    currency: string
  ) {
    const goal = TiktokAdsProvider.goals[tree.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }

    const budget = TiktokAdsProvider.amount(tree.budget.amount, currency);
    const start = TiktokAdsProvider.utc(tree.schedule.startTime || Date.now());
    const end = tree.schedule.endTime
      ? TiktokAdsProvider.utc(tree.schedule.endTime)
      : undefined;
    if (tree.budget.type === 'LIFETIME' && !end) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
    }
    if (end && end <= start) {
      throw new AdsProviderError(
        'The end has to be after the start',
        'INVALID'
      );
    }

    // a sales campaign optimizes for a pixel's event
    let pixel: Record<string, string> = {};
    if (tree.goal === 'SALES') {
      const [pixelId, event] = (tree.conversion?.eventId || '').split(':');
      if (!/^\d+$/.test(pixelId || '') || !/^[A-Z_]+$/.test(event || '')) {
        throw new AdsProviderError(
          'Choose the website event the sales campaign counts',
          'INVALID'
        );
      }
      pixel = { pixel_id: pixelId, optimization_event: event };
    } else if (tree.conversion?.eventId) {
      throw new AdsProviderError(
        'Only a sales campaign takes a website event',
        'INVALID'
      );
    }

    return {
      ...(goal.promotion ? { promotion_type: goal.promotion } : {}),
      ...(goal.promotionTarget
        ? { promotion_target_type: goal.promotionTarget }
        : {}),
      // Spark Ads run on TikTok only
      placement_type: 'PLACEMENT_TYPE_NORMAL',
      placements: ['PLACEMENT_TIKTOK'],
      ...TiktokAdsProvider.targetingSpec(tree.targeting),
      budget_mode:
        tree.budget.type === 'LIFETIME' ? 'BUDGET_MODE_TOTAL' : goal.dailyMode,
      budget,
      // without an end it runs until paused (TikTok sets it 10 years later)
      schedule_type: end ? 'SCHEDULE_START_END' : 'SCHEDULE_FROM_NOW',
      schedule_start_time: start,
      ...(end ? { schedule_end_time: end } : {}),
      optimization_goal: goal.optimization,
      billing_event: goal.billing,
      // maximum delivery: TikTok sets the bids, like the other networks
      bid_type: 'BID_TYPE_NO_BID',
      pacing: 'PACING_MODE_SMOOTH',
      ...pixel,
    };
  }

  // what TikTok answered with a code other than 0
  static error(status: number, body: any): Error {
    const code = Number(body?.code);
    const message =
      typeof body?.message === 'string' && body.message !== 'OK'
        ? body.message
        : '';

    if (TiktokAdsProvider.tokenCodes.includes(code)) {
      return new AdsTokenError(message || 'Invalid token');
    }
    if (TiktokAdsProvider.rateCodes.includes(code) || status === 429) {
      return new AdsProviderError(
        'TikTok limits how often ads can be read and changed, please try again in a few minutes',
        'RATE_LIMITED'
      );
    }
    if (TiktokAdsProvider.permissionCodes.includes(code)) {
      return new AdsProviderError(
        message || 'The TikTok login is missing a permission for this',
        'PERMISSION'
      );
    }
    if (TiktokAdsProvider.retryCodes.includes(code) || status >= 500) {
      return new AdsProviderError(
        message || 'TikTok could not do it now, please try again',
        'OTHER',
        true
      );
    }
    // 40000-40999 is what was sent; TikTok has no code of its own for its
    // ad policies, its message says so
    if (code >= 40000 && code < 50000) {
      return new AdsProviderError(
        message || 'TikTok refused the request',
        /polic|violat|prohibit/i.test(message) ? 'POLICY' : 'INVALID'
      );
    }
    return new AdsProviderError(message || 'TikTok refused the request');
  }

  isEnabled() {
    return !!TiktokAdsProvider.appId() && !!TiktokAdsProvider.appSecret();
  }

  // the advertiser authorization page (docs?id=1738373141733378): the
  // permissions are the ones set on the developer app
  async generateAuthUrl() {
    const state = makeSecureId(32);
    return {
      url:
        'https://business-api.tiktok.com/portal/auth' +
        `?app_id=${encodeURIComponent(TiktokAdsProvider.appId())}` +
        `&state=${state}` +
        `&redirect_uri=${encodeURIComponent(TiktokAdsProvider.redirectUri())}`,
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  // the auth_code lasts an hour and is used once; the long-term token it
  // gives doesn't expire, it is only revoked (docs?id=1739965703387137)
  async authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails> {
    const token = await this.request('/oauth2/access_token/', '', {
      method: 'POST',
      body: {
        app_id: TiktokAdsProvider.appId(),
        secret: TiktokAdsProvider.appSecret(),
        auth_code: params.code,
      },
    });

    const accessToken: string = token?.access_token || '';
    if (!accessToken) {
      throw new AdsProviderError('TikTok did not return a token');
    }
    if (!(token.advertiser_ids || []).length) {
      throw new AdsProviderError(
        'Please allow Postiz to access at least one ad account and try again',
        'PERMISSION'
      );
    }

    // the TikTok for Business user (docs?id=1739665513181185)
    const user = await this.request('/user/info/', accessToken);

    return {
      id: String(user?.core_user_id || ''),
      name: user?.display_name || 'TikTok',
      picture: user?.avatar_url || '',
      accessToken,
      refreshToken: '',
      expiresIn: 0,
      // permission ids, as numbers
      scopes: (token.scope || []).map((s: any) => String(s)),
    };
  }

  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    // the ad accounts that authorized the app (docs?id=1738455508553729)
    const authorized = await this.request(
      '/oauth2/advertiser/get/',
      accessToken,
      {
        query: {
          app_id: TiktokAdsProvider.appId(),
          secret: TiktokAdsProvider.appSecret(),
        },
      }
    );
    const ids: string[] = [
      ...new Set<string>(
        (authorized?.list || [])
          .map((a: any) => String(a?.advertiser_id || ''))
          .filter((id: string) => /^\d+$/.test(id))
      ),
    ];

    const accounts: any[] = [];
    for (const chunk of TiktokAdsProvider.chunks(
      ids,
      TiktokAdsProvider.idsPerRequest
    )) {
      const info = await this.request('/advertiser/info/', accessToken, {
        query: {
          advertiser_ids: chunk,
          fields: [
            'advertiser_id',
            'name',
            'currency',
            'timezone',
            'display_timezone',
            'status',
            'company',
          ],
        },
      });
      accounts.push(...(info?.list || []));
    }

    return accounts
      .filter((account) => account?.advertiser_id)
      .map((account) => ({
        id: String(account.advertiser_id),
        name: account.name || String(account.advertiser_id),
        currency: String(account.currency || '').toUpperCase(),
        // display_timezone is the "Region/City" name, timezone can be an
        // offset like Etc/GMT+8
        timezoneName: TiktokAdsProvider.timezone(
          account.display_timezone,
          account.timezone
        ),
        status: TiktokAdsProvider.accountStatuses[account.status] || 'DISABLED',
        platformStatus: account.status || '',
        business: account.company || undefined,
      }));
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);

    const [campaigns, report] = await Promise.all([
      this.paginate('/campaign/get/', accessToken, {
        advertiser_id,
        filtering: { campaign_system_origins: TiktokAdsProvider.origins },
      }),
      this.report(
        accessToken,
        account,
        {
          type: 'BASIC',
          level: 'AUCTION_CAMPAIGN',
          dimensions: ['campaign_id'],
          metrics: TiktokAdsProvider.rowFields,
        },
        range
      ),
    ]);
    const rows = TiktokAdsProvider.grouped(report, 'campaign_id');

    return campaigns.map((campaign: any) => {
      const entity = TiktokAdsProvider.entityFrom(
        'CAMPAIGN',
        campaign,
        account.currency
      );
      const metrics = rows.get(entity.id);
      return {
        id: entity.id,
        name: entity.name,
        status: entity.status,
        platformStatus: entity.platformStatus,
        delivery: entity.delivery,
        objective: entity.objective,
        goal: entity.goal,
        dailyBudget: entity.dailyBudget,
        lifetimeBudget: entity.lifetimeBudget,
        createdAt: TiktokAdsProvider.iso(campaign.create_time),
        metrics: metrics
          ? TiktokAdsProvider.metrics(metrics, {
              resultType:
                TiktokAdsProvider.objectiveResults[campaign.objective_type],
            })
          : undefined,
      };
    });
  }

  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    if (!!options.level !== !!options.entityId) {
      throw new AdsProviderError(
        'Choose the campaign, ad group or ad',
        'INVALID'
      );
    }
    const fields = options.level
      ? TiktokAdsProvider.levels[options.level]
      : undefined;
    if (options.entityId) {
      TiktokAdsProvider.checkId(options.entityId);
    }

    // one campaign, ad group or ad, deleted ones included
    const scope = fields
      ? {
          level: fields.dataLevel,
          id: [fields.id],
          filtering: [
            TiktokAdsProvider.filter(fields.ids, [options.entityId!]),
            TiktokAdsProvider.filter(fields.status, ['STATUS_ALL']),
          ],
        }
      : { level: 'AUCTION_ADVERTISER', id: [] as string[] };

    const [totals, daily, breakdown] = await Promise.all([
      this.report(
        accessToken,
        account,
        {
          type: 'BASIC',
          level: scope.level,
          dimensions: fields ? scope.id : ['advertiser_id'],
          metrics: TiktokAdsProvider.metricFields,
          filtering: scope.filtering,
        },
        range
      ),
      this.report(
        accessToken,
        account,
        {
          type: 'BASIC',
          level: scope.level,
          dimensions: [...scope.id, 'stat_time_day'],
          metrics: TiktokAdsProvider.metricFields,
          filtering: scope.filtering,
        },
        range
      ),
      options.breakdown
        ? this.breakdown(accessToken, account, range, options.breakdown, scope)
        : Promise.resolve(undefined),
    ]);

    const days = new Map<string, any[]>();
    for (const row of daily) {
      const date = String(row?.dimensions?.stat_time_day || '').slice(0, 10);
      if (date) {
        days.set(date, [...(days.get(date) || []), row]);
      }
    }

    return {
      currency: account.currency,
      totals: TiktokAdsProvider.metrics(totals),
      daily: [...days.keys()].sort().map((date) => ({
        date,
        ...TiktokAdsProvider.metrics(days.get(date)!),
      })),
      ...(breakdown ? { breakdown } : {}),
    };
  }

  // an audience report split by one dimension, largest spend first. Audience
  // data comes 10 to 12 hours late (docs?id=1738864928947201).
  private async breakdown(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    by: AdsBreakdown,
    scope: { level: string; id: string[]; filtering?: any[] }
  ): Promise<AdsResults['breakdown']> {
    const dimension = TiktokAdsProvider.breakdowns[by];
    if (!dimension) {
      throw new AdsProviderError(
        "TikTok can't split the results this way",
        'INVALID'
      );
    }

    const rows = await this.report(
      accessToken,
      account,
      {
        type: 'AUDIENCE',
        level: scope.level,
        dimensions: [...scope.id, dimension],
        metrics: TiktokAdsProvider.breakdownFields,
        filtering: scope.filtering,
      },
      range
    );

    return {
      by,
      rows: [...TiktokAdsProvider.grouped(rows, dimension).entries()]
        .map(([key, group]) => ({
          key,
          label: TiktokAdsProvider.breakdownLabel(by, key),
          ...TiktokAdsProvider.metrics(group),
        }))
        .sort((a, b) => b.spend - a.spend),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Ad' },
      // the campaign has no limit, each ad group has its budget: a daily
      // budget on a campaign is deprecated for REACH, VIDEO_VIEWS and
      // ENGAGEMENT (docs?id=1739381246298114)
      budgetLevel: 'ADSET',
      goals: [
        'AWARENESS',
        'TRAFFIC',
        'ENGAGEMENT',
        'VIDEO_VIEWS',
        'LEADS',
        'SALES',
      ],
      // a published TikTok video, promoted from its own account (Spark Ads):
      // it keeps its own caption and has no link
      boost: {
        sources: ['tiktok_video'],
        goals: ['AWARENESS', 'ENGAGEMENT', 'VIDEO_VIEWS'],
        link: false,
      },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      // a new ad is a video posted to the TikTok account as an ads-only
      // post (Spark Ads Push); a photo post needs a carousel and music
      media: { required: true, types: ['video'], max: 1 },
      metrics: {
        actions: TiktokAdsProvider.actionMetrics.map((m) => m.type),
        attribution: TiktokAdsProvider.defaultAttribution,
        entityResults: true,
        breakdowns: Object.keys(TiktokAdsProvider.breakdowns) as AdsBreakdown[],
      },
      conversions: { leadForms: true, events: true },
      // /adgroup/update/ replaces the whole ad group ("full replacement",
      // docs?id=1739586761631745): a rename or a new end date could reset its
      // audience, so ad groups only get their status and budget changed
      edit: {
        CAMPAIGN: { name: true, endTime: false, excludeLocations: false },
        ADSET: { name: false, endTime: false, excludeLocations: false },
        AD: { name: true, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      listWithoutParent: true,
      // "wait at least 2 days to make targeting, bid, or budget changes"
      // (https://ads.tiktok.com/resources/help/article/budget-best-practices)
      editCooldownHours: 48,
      history: false,
      previews: [],
      reachEstimate: true,
      // a lookalike is NARROW / BALANCED / BROAD on TikTok, not a percent
      audiences: { read: true, lookalike: false },
      adLibrary: false,
      // a dynamic daily budget is an average over the week, a day can spend
      // up to 125% of it
      budgetPacing: 'average',
      // "you cannot switch from a lifetime budget to a daily budget"
      budgetTypeLocked: true,
      textLimits: { text: TiktokAdsProvider.textLimit },
      // a Spark Ad is the video and its caption: no headline or description
      creativeFields: { headline: false, description: false },
      preview: 'feed',
      // "The status of deleted campaigns cannot be modified"
      remove: { verb: 'delete', reversible: false },
      callToActions: TiktokAdsProvider.callToActions,
      targeting: {
        locationTypes: Object.values(TiktokAdsProvider.locationTypes),
        excludeLocations: false,
        age: true,
        // 55 is 55 and over
        ageRange: { min: 18, max: 55 },
        genders: true,
        interests: true,
        audiences: true,
      },
      declarations: [
        {
          id: 'special_industries',
          label:
            'Is this ad about housing, employment or credit? (US and Canada ad accounts)',
          options: [
            { id: 'NONE', label: 'None of these' },
            { id: 'HOUSING', label: 'Housing' },
            { id: 'EMPLOYMENT', label: 'Employment' },
            { id: 'CREDIT', label: 'Credit' },
          ],
        },
      ],
      // an ad group's daily budget is at least 20 USD (docs?id=1737585839634433)
      minimumDailyBudgetUsd: 20,
      notes: [
        'Postiz creates everything paused; TikTok reviews the ad before it runs.',
        "Ads run as Spark Ads: a boosted video is promoted from its own TikTok account, which has to be linked to the ad account in TikTok Ads Manager (or the post's authorization code added to it).",
        'A boosted video keeps its caption and shows a "Learn more" button. Photo posts can\'t be boosted from Postiz.',
        "A new campaign posts its video to the chosen TikTok account as an ads-only post: it isn't shown on the profile.",
        'The budget is on the ad group. Traffic, lead and sales ad groups have a dynamic daily budget: an average over the week, a day can spend up to 125% of it.',
        "A new daily budget of an ad group starts the next day at midnight in the ad account's time zone; a new lifetime budget applies at once. A lifetime budget is at least 20 USD for each day of the schedule.",
        'Ages are TikTok groups: 18-24, 25-34, 35-44, 45-54 and 55+.',
        "An ad group's name and end date can only be changed in TikTok Ads Manager.",
        "Deleting on TikTok is final, it can't be undone.",
        "Lead campaigns need an Instant Form and TikTok's lead ads terms accepted in TikTok Ads Manager.",
        'Housing, employment and credit can be set for US and Canada ad accounts; once set it can be removed but not changed.',
      ],
    };
  }

  async entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string | undefined,
    range: AdsDateRange
  ): Promise<AdsEntity[]> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    if (parentId !== undefined) {
      TiktokAdsProvider.checkId(parentId);
    }
    const fields = TiktokAdsProvider.levels[level];
    // listed under the ad account: a parent of another one has nothing
    const parentField = level === 'ADSET' ? 'campaign_ids' : 'adgroup_ids';

    const [rows, report] = await Promise.all([
      this.paginate(`/${fields.path}/get/`, accessToken, {
        advertiser_id,
        filtering: {
          campaign_system_origins: TiktokAdsProvider.origins,
          ...(parentId ? { [parentField]: [parentId] } : {}),
        },
      }),
      this.report(
        accessToken,
        account,
        {
          type: 'BASIC',
          level: fields.dataLevel,
          dimensions: [fields.id],
          metrics: TiktokAdsProvider.rowFields,
          ...(parentId
            ? { filtering: [TiktokAdsProvider.filter(parentField, [parentId])] }
            : {}),
        },
        range
      ),
    ]);

    return this.withNumbers(accessToken, account, level, rows, report);
  }

  // the ads that spent in the range (one report sorted here), then the ads
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const report = await this.report(
      accessToken,
      account,
      {
        type: 'BASIC',
        level: 'AUCTION_AD',
        dimensions: ['ad_id'],
        metrics: TiktokAdsProvider.rowFields,
        filtering: [TiktokAdsProvider.filter('ad_status', ['STATUS_ALL'])],
      },
      range
    );

    const top = [...TiktokAdsProvider.grouped(report, 'ad_id').entries()]
      .map(([id, rows]) => ({ id, metrics: TiktokAdsProvider.metrics(rows) }))
      .filter(
        (row) =>
          /^\d+$/.test(row.id) &&
          (row.metrics.spend > 0 || row.metrics.impressions > 0)
      )
      .sort((a, b) => b.metrics.spend - a.metrics.spend)
      .slice(0, Math.max(0, limit));
    if (!top.length) {
      return [];
    }

    const ads: any[] = [];
    for (const chunk of TiktokAdsProvider.chunks(
      top.map((t) => t.id),
      TiktokAdsProvider.idsPerRequest
    )) {
      ads.push(
        ...(await this.paginate('/ad/get/', accessToken, {
          advertiser_id,
          filtering: { ad_ids: chunk, primary_status: 'STATUS_ALL' },
        }))
      );
    }

    const entities = await this.withNumbers(
      accessToken,
      account,
      'AD',
      ads,
      report
    );
    const order = new Map(top.map((t, index) => [t.id, index]));
    return entities
      .filter((entity) => order.has(entity.id))
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  // rows of ad groups or ads with their numbers: what `result` counts and
  // the attribution come from the ad group, ads also get their video cover
  private async withNumbers(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    rows: any[],
    report: any[]
  ): Promise<AdsEntity[]> {
    const fields = TiktokAdsProvider.levels[level];
    const numbers = TiktokAdsProvider.grouped(report, fields.id);

    const adGroups =
      level === 'ADSET'
        ? new Map<string, any>(rows.map((r) => [String(r.adgroup_id), r]))
        : await this.adGroupsById(
            accessToken,
            account,
            rows.map((r) => String(r.adgroup_id))
          );
    const covers =
      level === 'AD'
        ? await this.covers(accessToken, account, rows)
        : new Map<string, string>();

    return rows
      .filter((row) => row?.[fields.id])
      .map((row) => {
        const adGroup = adGroups.get(String(row.adgroup_id));
        const found = numbers.get(String(row[fields.id]));
        return TiktokAdsProvider.entityFrom(
          level,
          row,
          account.currency,
          found
            ? TiktokAdsProvider.metrics(found, {
                resultType: TiktokAdsProvider.adGroupResult(adGroup),
                attribution: TiktokAdsProvider.attribution(adGroup),
              })
            : undefined,
          level === 'AD' ? TiktokAdsProvider.creative(row, covers) : undefined
        );
      });
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    const row = await this.row(accessToken, account, level, id);
    if (level !== 'AD') {
      return TiktokAdsProvider.entityFrom(level, row, account.currency);
    }
    const covers = await this.covers(accessToken, account, [row]);
    return TiktokAdsProvider.entityFrom(
      level,
      row,
      account.currency,
      undefined,
      TiktokAdsProvider.creative(row, covers)
    );
  }

  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ) {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    // only one of this ad account (row checks it)
    const row = await this.row(accessToken, account, level, id);

    if (change.excludeLocations?.length) {
      throw new AdsProviderError(
        "TikTok can't leave locations out of an ad group",
        'INVALID'
      );
    }
    if (change.endTime !== undefined) {
      throw new AdsProviderError(
        "The end date can't be changed from Postiz on TikTok",
        'INVALID'
      );
    }
    if (change.name !== undefined && level === 'ADSET') {
      throw new AdsProviderError(
        "An ad group's name can't be changed from Postiz on TikTok",
        'INVALID'
      );
    }
    if (
      change.dailyBudget !== undefined &&
      change.lifetimeBudget !== undefined
    ) {
      throw new AdsProviderError(
        'A budget is either daily or lifetime',
        'INVALID'
      );
    }

    if (change.name !== undefined) {
      TiktokAdsProvider.checkName(change.name);
      const name = change.name.trim();
      if (level === 'CAMPAIGN') {
        await this.request('/campaign/update/', accessToken, {
          method: 'POST',
          body: { advertiser_id, campaign_id: id, campaign_name: name },
        });
      } else {
        // patch_update changes the name only (docs?id=1739953405142018)
        await this.request('/ad/update/', accessToken, {
          method: 'POST',
          body: {
            advertiser_id,
            adgroup_id: String(row.adgroup_id),
            patch_update: true,
            creatives: [{ ad_id: id, ad_name: name }],
          },
        });
      }
    }

    if (
      change.dailyBudget !== undefined ||
      change.lifetimeBudget !== undefined
    ) {
      await this.updateBudget(accessToken, account, level, id, row, change);
    }

    if (change.status) {
      await this.setStatus(
        accessToken,
        account,
        level,
        id,
        TiktokAdsProvider.operations[change.status]
      );
    }
  }

  // a campaign's budget (CBO campaigns made in Ads Manager) on the campaign,
  // an ad group's with /adgroup/budget/update/ (docs?id=1739591133130817):
  // a lifetime budget changes at once, a daily one is scheduled for the next
  // day. Every new budget has to be at least 105% of what was spent.
  private async updateBudget(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    row: any,
    change: AdsEntityChange
  ) {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const lifetime = change.lifetimeBudget !== undefined;
    const amount = TiktokAdsProvider.amount(
      lifetime ? change.lifetimeBudget! : change.dailyBudget!,
      account.currency
    );

    const current = TiktokAdsProvider.budgets(row, account.currency, level);
    if (level === 'AD' || (!current.dailyBudget && !current.lifetimeBudget)) {
      throw new AdsProviderError(
        level === 'ADSET'
          ? 'The budget of this ad group is on its campaign'
          : 'This has no budget of its own on TikTok',
        'INVALID'
      );
    }
    if (lifetime ? !current.lifetimeBudget : !current.dailyBudget) {
      throw new AdsProviderError(
        "A daily budget can't become a lifetime budget on TikTok, or the other way",
        'INVALID'
      );
    }

    if (level === 'CAMPAIGN') {
      await this.request('/campaign/update/', accessToken, {
        method: 'POST',
        body: { advertiser_id, campaign_id: id, budget: amount },
      });
      return;
    }

    await this.request('/adgroup/budget/update/', accessToken, {
      method: 'POST',
      body: {
        advertiser_id,
        ...(lifetime
          ? { budget: [{ adgroup_id: id, budget: amount }] }
          : {
              scheduled_budget: [{ adgroup_id: id, scheduled_budget: amount }],
            }),
      },
    });
  }

  // TikTok accounts the ad account can post new ads as (Spark Ads Push):
  // a Business Account linked to it, or one a Business Center gave it. Not
  // the ones TikTok marks unusable for Spark Ads.
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    const rows = await this.allIdentities(accessToken, account);
    return rows
      .filter(
        (row) =>
          ['TT_USER', 'BC_AUTH_TT'].includes(row?.identity_type) &&
          row.can_push_video !== false &&
          (!row.available_status || row.available_status === 'AVAILABLE') &&
          !row.is_gpppa &&
          (row.identity_type !== 'BC_AUTH_TT' || row.identity_authorized_bc_id)
      )
      .map((row) => ({
        id:
          row.identity_type === 'BC_AUTH_TT'
            ? `BC_AUTH_TT:${row.identity_id}:${row.identity_authorized_bc_id}`
            : `TT_USER:${row.identity_id}`,
        name:
          row.display_name && row.username
            ? `${row.display_name} (@${row.username})`
            : row.display_name ||
              (row.username ? `@${row.username}` : String(row.identity_id)),
        picture: row.profile_image || undefined,
        type: 'tiktok',
      }));
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const text = (query || '').trim().toLowerCase();

    if (type === 'audience') {
      const audiences = await this.audiences(accessToken, account);
      return audiences
        .filter(
          (a) => a.ready && (!text || a.name.toLowerCase().includes(text))
        )
        .slice(0, 25)
        .map((a) => ({
          id: a.id,
          name: a.name,
          type: 'audience',
          description: TiktokAdsProvider.label(a.type),
        }));
    }

    if (!text) {
      return [];
    }

    if (type === 'interest') {
      // the whole list of general interest categories, searched here
      const answer = await this.request(
        '/tool/interest_category/',
        accessToken,
        {
          query: {
            advertiser_id,
            version: 2,
            placements: ['PLACEMENT_TIKTOK'],
            language: 'en',
          },
        }
      );
      const categories: any[] = answer?.interest_categories || [];
      const parents = new Map<string, string>();
      for (const category of categories) {
        for (const child of category?.sub_category_ids || []) {
          parents.set(String(child), category.interest_category_name);
        }
      }
      return categories
        .filter((c) =>
          String(c?.interest_category_name || '')
            .toLowerCase()
            .includes(text)
        )
        .slice(0, 25)
        .map((c) => ({
          id: String(c.interest_category_id),
          name: c.interest_category_name,
          type: 'interest',
          description: parents.get(String(c.interest_category_id)),
        }));
    }

    // locations are the same for the objectives Postiz creates on TikTok
    // placement; TRAFFIC is the one asked with (objective_type is required)
    const answer = await this.request('/tool/targeting/search/', accessToken, {
      method: 'POST',
      body: {
        advertiser_id,
        objective_type: 'TRAFFIC',
        promotion_type: 'WEBSITE',
        placements: ['PLACEMENT_TIKTOK'],
        search_type: 'FUZZY_SEARCH',
        keywords: [query.trim()],
        geo_types: Object.keys(TiktokAdsProvider.locationTypes),
      },
    });

    return (answer?.targeting_tag_list || [])
      .filter(
        (tag: any) =>
          tag?.geo?.geo_id &&
          tag.status_info?.status !== 'DISABLED' &&
          TiktokAdsProvider.locationTypes[tag.geo.geo_type]
      )
      .slice(0, 25)
      .map((tag: any) => ({
        id: String(tag.geo.geo_id),
        name: tag.name,
        type: TiktokAdsProvider.locationTypes[tag.geo.geo_type],
        description:
          [tag.geo.description, tag.geo.region_code]
            .filter(
              (p: any, i: number, all: any[]) => p && all.indexOf(p) === i
            )
            .join(', ') || undefined,
      }));
  }

  // A published TikTok video as a Spark Ad (Spark Ads Pull): the ad is shown
  // as the post's own account, so the identity comes from the post
  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    if (
      !TiktokAdsProvider.goals[spec.goal] ||
      !this.capabilities().boost.goals.includes(spec.goal)
    ) {
      throw new AdsProviderError(
        'This goal is not available for a boost',
        'INVALID'
      );
    }
    if (
      spec.source.network !== this.identifier ||
      spec.source.type !== 'tiktok_video' ||
      !/^\d+$/.test(spec.source.id)
    ) {
      throw new AdsProviderError(
        'This post can not be boosted on TikTok',
        'INVALID'
      );
    }
    if (spec.link) {
      throw new AdsProviderError(
        'A boosted TikTok post keeps its own caption, it takes no link',
        'INVALID'
      );
    }
    if (spec.conversion?.eventId || spec.conversion?.leadFormId) {
      throw new AdsProviderError('This goal takes no conversion', 'INVALID');
    }

    const callToAction = TiktokAdsProvider.callToAction(
      spec.goal,
      spec.callToAction
    );
    const post = await this.sparkPost(accessToken, account, spec.source);
    if (post.itemType !== 'VIDEO') {
      throw new AdsProviderError(
        "TikTok photo posts can't be boosted from Postiz",
        'INVALID'
      );
    }
    // only a post everyone can see is promoted (ITEM_STATUS_HESITATE_RECOMMEND)
    if (/ONLY_AUTHOR_SEE|ONLY_FRIEND_SEE/.test(post.status)) {
      throw new AdsProviderError(
        'Only a public TikTok post can be boosted',
        'INVALID'
      );
    }

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      declarations: spec.declarations,
      creative: {
        ...post.identity,
        ad_format: 'SINGLE_VIDEO',
        tiktok_item_id: spec.source.id,
        call_to_action: callToAction,
      },
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!TiktokAdsProvider.goals[spec.goal]) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    if (spec.goal !== 'LEADS' && spec.conversion?.leadFormId) {
      throw new AdsProviderError(
        'Only a lead campaign takes a lead form',
        'INVALID'
      );
    }
    if (
      spec.goal === 'LEADS' &&
      !/^\d+$/.test(spec.conversion?.leadFormId || '')
    ) {
      throw new AdsProviderError(
        'Choose the Instant Form of the lead campaign',
        'INVALID'
      );
    }

    // everything is checked before the video is uploaded
    TiktokAdsProvider.adGroupSpec(spec, account.currency);
    TiktokAdsProvider.industries(spec.declarations);
    TiktokAdsProvider.checkName(spec.name);
    const creative = await this.pushCreative(
      accessToken,
      account,
      spec.creative,
      spec.goal
    );

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      declarations: spec.declarations,
      conversion: spec.conversion,
      creative: {
        ...creative,
        ...(spec.goal === 'LEADS'
          ? { page_id: spec.conversion!.leadFormId }
          : {}),
      },
    });
  }

  // a new ad in an ad group Postiz could have made: not a lead ad group
  // (its Instant Form isn't known here), not an objective it doesn't create
  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    TiktokAdsProvider.checkName(spec.name);

    const adGroup = await this.row(accessToken, account, 'ADSET', spec.adSetId);
    if (TiktokAdsProvider.delivery(adGroup).state === 'DELETED') {
      throw new AdsProviderError('This ad group is deleted', 'INVALID');
    }
    const campaign = await this.row(
      accessToken,
      account,
      'CAMPAIGN',
      String(adGroup.campaign_id)
    );
    const goal = TiktokAdsProvider.objectives[campaign.objective_type];
    if (
      !goal ||
      goal === 'LEADS' ||
      campaign.objective_type === 'PRODUCT_SALES'
    ) {
      throw new AdsProviderError(
        'Postiz adds ads to reach, traffic, community interaction, video views and website conversions ad groups only',
        'INVALID'
      );
    }

    const creative = await this.pushCreative(
      accessToken,
      account,
      spec.creative,
      goal
    );
    const ad = await this.request('/ad/create/', accessToken, {
      method: 'POST',
      body: {
        advertiser_id,
        adgroup_id: String(adGroup.adgroup_id),
        // the status is each creative's (ENABLE when left out)
        creatives: [
          {
            ad_name: spec.name.trim(),
            ...creative,
            operation_status: 'DISABLE',
          },
        ],
      },
    });
    const id = ad?.ad_ids?.[0];
    if (!id) {
      throw new AdsProviderError('TikTok did not create the ad');
    }
    return { entities: [{ level: 'AD', id: String(id) }] };
  }

  // the campaign (with its ad groups and ads) or the ad with exactly this
  // name, created since `since`
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const fields = TiktokAdsProvider.levels[level];
    const rows = await this.paginate(`/${fields.path}/get/`, accessToken, {
      advertiser_id,
      filtering: {
        creation_filter_start_time: TiktokAdsProvider.utc(since),
        ...(level === 'CAMPAIGN' ? { campaign_name: name } : {}),
      },
    });
    const found = rows
      .filter((row: any) => row?.[fields.name] === name && row?.[fields.id])
      .sort((a: any, b: any) =>
        String(b.create_time || '').localeCompare(String(a.create_time || ''))
      )[0];
    if (!found) {
      return null;
    }

    const id = String(found[fields.id]);
    if (level === 'AD') {
      return { entities: [{ level: 'AD', id }] };
    }

    const [adGroups, ads] = await Promise.all([
      this.paginate('/adgroup/get/', accessToken, {
        advertiser_id,
        filtering: { campaign_ids: [id] },
      }),
      this.paginate('/ad/get/', accessToken, {
        advertiser_id,
        filtering: { campaign_ids: [id] },
      }),
    ]);
    return {
      entities: [
        { level: 'CAMPAIGN', id },
        ...adGroups.map((row: any) => ({
          level: 'ADSET' as const,
          id: String(row.adgroup_id),
        })),
        ...ads.map((row: any) => ({
          level: 'AD' as const,
          id: String(row.ad_id),
        })),
      ],
    };
  }

  // the audience size of a targeting on TikTok (docs?id=1740302379236353);
  // TikTok gives no daily estimate for a budget
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    const goal = TiktokAdsProvider.goals[request.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    const answer = await this.request(
      '/ad/audience_size/estimate/',
      accessToken,
      {
        method: 'POST',
        body: {
          advertiser_id: TiktokAdsProvider.advertiserId(account),
          objective_type: goal.objective,
          optimization_goal: goal.optimization,
          placement_type: 'PLACEMENT_TYPE_NORMAL',
          placements: ['PLACEMENT_TIKTOK'],
          ...TiktokAdsProvider.targetingSpec(request.targeting),
        },
      }
    );
    return {
      min: TiktokAdsProvider.number(answer?.user_count?.lower_end),
      max: TiktokAdsProvider.number(answer?.user_count?.upper_end),
    };
  }

  // custom audiences (customer files, engagement, website, lookalikes...)
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    const rows = await this.paginate(
      '/dmp/custom_audience/list/',
      accessToken,
      { advertiser_id: TiktokAdsProvider.advertiserId(account) },
      { pageSize: 100 }
    );
    return rows
      .filter((row: any) => row?.audience_id)
      .map((row: any) => ({
        id: String(row.audience_id),
        name: row.name || String(row.audience_id),
        // "Customer File Audience" as customer_file
        type: String(row.audience_type || 'audience')
          .toLowerCase()
          .replace(/ audience$/, '')
          .trim()
          .split(' ')
          .join('_'),
        size: TiktokAdsProvider.number(row.cover_num),
        // processed and not expired
        ready: row.is_valid === true,
      }));
  }

  // the ad account's Instant Forms (docs?id=1820826387779586)
  async leadForms(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsLeadForm[]> {
    const rows = await this.paginate(
      '/page/get/',
      accessToken,
      {
        advertiser_id: TiktokAdsProvider.advertiserId(account),
        business_type: 'LEAD_GEN',
      },
      { pageSize: 100 }
    );
    return rows
      .filter((row: any) => row?.page_id)
      .map((row: any) => ({
        id: String(row.page_id),
        name: row.title || String(row.page_id),
        // EDITED (draft) or PUBLISHED
        status: row.status || '',
      }));
  }

  // the standard events of the ad account's pixels; the id is what an ad
  // group takes: <pixel_id>:<optimization_event>
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const pixels = await this.paginate(
      '/pixel/list/',
      accessToken,
      { advertiser_id: TiktokAdsProvider.advertiserId(account) },
      { pageSize: 20, list: 'pixels' }
    );

    const events = new Map<string, AdsConversionEvent>();
    for (const pixel of pixels) {
      for (const event of pixel?.events || []) {
        if (
          !pixel?.pixel_id ||
          !event?.optimization_event ||
          event.deprecated
        ) {
          continue;
        }
        const id = `${pixel.pixel_id}:${event.optimization_event}`;
        events.set(id, {
          id,
          name:
            event.name ||
            TiktokAdsProvider.label(event.optimization_event) ||
            id,
          type:
            TiktokAdsProvider.eventTypes[event.optimization_event] ||
            'CONVERSION',
          source: pixel.pixel_name || pixel.pixel_code || undefined,
        });
      }
    }
    return [...events.values()];
  }

  // campaign (no budget of its own) > ad group (budget, who and when) > ad,
  // all disabled. What was created is deleted again when a later step fails,
  // nothing is left half made in the ad account.
  private async createTree(
    accessToken: string,
    account: AdsAccountReference,
    tree: {
      name: string;
      goal: AdsGoal;
      budget: AdsBudget;
      schedule: AdsSchedule;
      targeting: AdsTargeting;
      declarations?: Record<string, string[]>;
      conversion?: AdsConversionSpec;
      creative: Record<string, any>;
    }
  ): Promise<AdsCreated> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const goal = TiktokAdsProvider.goals[tree.goal]!;
    TiktokAdsProvider.checkName(tree.name);
    const name = tree.name.trim();
    const adGroupSpec = TiktokAdsProvider.adGroupSpec(tree, account.currency);
    const industries = TiktokAdsProvider.industries(tree.declarations);
    const created: AdsCreated['entities'] = [];

    try {
      const campaign = await this.request('/campaign/create/', accessToken, {
        method: 'POST',
        body: {
          advertiser_id,
          campaign_name: name,
          objective_type: goal.objective,
          budget_mode: 'BUDGET_MODE_INFINITE',
          operation_status: 'DISABLE',
          ...(industries.length ? { special_industries: industries } : {}),
        },
      });
      if (!campaign?.campaign_id) {
        throw new AdsProviderError('TikTok did not create the campaign');
      }
      created.push({ level: 'CAMPAIGN', id: String(campaign.campaign_id) });

      const adGroup = await this.request('/adgroup/create/', accessToken, {
        method: 'POST',
        body: {
          advertiser_id,
          campaign_id: String(campaign.campaign_id),
          adgroup_name: name,
          ...adGroupSpec,
          operation_status: 'DISABLE',
        },
      });
      if (!adGroup?.adgroup_id) {
        throw new AdsProviderError('TikTok did not create the ad group');
      }
      created.push({ level: 'ADSET', id: String(adGroup.adgroup_id) });

      const ad = await this.request('/ad/create/', accessToken, {
        method: 'POST',
        body: {
          advertiser_id,
          adgroup_id: String(adGroup.adgroup_id),
          // the status is each creative's (ENABLE when left out)
          creatives: [
            { ad_name: name, ...tree.creative, operation_status: 'DISABLE' },
          ],
        },
      });
      if (!ad?.ad_ids?.[0]) {
        throw new AdsProviderError('TikTok did not create the ad');
      }
      created.push({ level: 'AD', id: String(ad.ad_ids[0]) });

      return { entities: created };
    } catch (err) {
      // deleting the campaign deletes its ad group and ads
      const campaign = created.find((c) => c.level === 'CAMPAIGN');
      if (campaign) {
        await this.setStatus(
          accessToken,
          account,
          'CAMPAIGN',
          campaign.id,
          'DELETE'
        ).catch(() => undefined);
      }
      throw err;
    }
  }

  // A new ad from a video (Spark Ads Push): the video and its cover are
  // uploaded to the ad account, TikTok posts it to the chosen account when
  // the ad is created, ads-only (dark_post_status ON, TikTok's default)
  private async pushCreative(
    accessToken: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec,
    goal: AdsGoal
  ) {
    const identity = TiktokAdsProvider.identity(creative.identityId);
    const link = TiktokAdsProvider.checkCreative(creative, goal);
    const callToAction = TiktokAdsProvider.callToAction(
      goal,
      creative.callToAction
    );
    const media = creative.media[0];

    const video = await this.uploadVideo(accessToken, account, media.url);
    // the cover has the video's own aspect ratio: its frame unless one was
    // chosen
    const cover = await this.uploadImage(
      accessToken,
      account,
      media.thumbnail || (await this.videoCover(accessToken, account, video)),
      !!media.thumbnail
    );

    return {
      ...identity,
      ad_format: 'SINGLE_VIDEO',
      video_id: String(video.video_id),
      image_ids: [cover],
      ad_text: creative.text.trim(),
      call_to_action: callToAction,
      dark_post_status: 'ON',
      ...(link ? { landing_page_url: link } : {}),
    };
  }

  // TikTok downloads the video itself from the media library's URL
  private async uploadVideo(
    accessToken: string,
    account: AdsAccountReference,
    url: string
  ) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid video', 'INVALID');
    }
    const answer = await this.request('/file/video/ad/upload/', accessToken, {
      method: 'POST',
      body: {
        advertiser_id: TiktokAdsProvider.advertiserId(account),
        upload_type: 'UPLOAD_BY_URL',
        video_url: url,
        // file names are unique per ad account
        file_name: `postiz-${makeSecureId(12)}`,
      },
    });
    // a list with one video
    const video = [answer].flat()[0];
    if (!video?.video_id) {
      throw new AdsProviderError('TikTok did not accept the video');
    }
    return video;
  }

  // the cover TikTok made of the video; right after an upload it can be
  // missing for a while (30 seconds to 5 minutes)
  private async videoCover(
    accessToken: string,
    account: AdsAccountReference,
    video: any
  ): Promise<string> {
    if (video?.video_cover_url) {
      return video.video_cover_url;
    }
    for (let check = 0; check < TiktokAdsProvider.videoChecks; check++) {
      await new Promise((resolve) =>
        setTimeout(resolve, TiktokAdsProvider.videoInterval)
      );
      const info = await this.request('/file/video/ad/info/', accessToken, {
        query: {
          advertiser_id: TiktokAdsProvider.advertiserId(account),
          video_ids: [String(video.video_id)],
        },
      });
      const cover = (info?.list || [])[0]?.video_cover_url;
      if (cover) {
        return cover;
      }
    }
    throw new AdsProviderError(
      'TikTok is still processing the video, please try again in a few minutes',
      'OTHER',
      true
    );
  }

  // an image TikTok downloads: a cover from the media library, or the cover
  // TikTok made itself
  private async uploadImage(
    accessToken: string,
    account: AdsAccountReference,
    url: string,
    fromLibrary: boolean
  ): Promise<string> {
    if (
      !/^https?:\/\//.test(url || '') ||
      (fromLibrary && !isAllowedUploadPath(url))
    ) {
      throw new AdsProviderError('Invalid image', 'INVALID');
    }
    const answer = await this.request('/file/image/ad/upload/', accessToken, {
      method: 'POST',
      body: {
        advertiser_id: TiktokAdsProvider.advertiserId(account),
        upload_type: 'UPLOAD_BY_URL',
        image_url: url,
        file_name: `postiz-${makeSecureId(12)}`,
      },
    });
    const image = [answer].flat()[0];
    if (!image?.image_id) {
      throw new AdsProviderError('TikTok did not accept the image');
    }
    return String(image.image_id);
  }

  // The identity a published post is promoted with: an authorized post (its
  // authorization code was added to the ad account), or a post of a TikTok
  // account linked to the ad account, found by asking each account for it.
  // A post is the same whichever of these reads it.
  private async sparkPost(
    accessToken: string,
    account: AdsAccountReference,
    source: AdsBoostSpec['source']
  ): Promise<{
    identity: Record<string, string>;
    itemType: string;
    status: string;
  }> {
    const advertiser_id = TiktokAdsProvider.advertiserId(account);
    const rethrow = (err: unknown) => {
      if (
        err instanceof AdsTokenError ||
        (err instanceof AdsProviderError && err.code === 'RATE_LIMITED')
      ) {
        throw err;
      }
    };

    try {
      // the keyword is the post id, matched exactly (docs?id=1738376465972226)
      const authorized = await this.paginate(
        '/tt_video/list/',
        accessToken,
        { advertiser_id, keyword: source.id },
        { pageSize: 50 }
      );
      // an authorization that was granted and hasn't ended
      const post = authorized.find(
        (row: any) =>
          String(row?.item_info?.item_id) === source.id &&
          row?.user_info?.identity_id &&
          row?.auth_info?.ad_auth_status === 'AUTHORIZED' &&
          !(
            TiktokAdsProvider.iso(row.auth_info.auth_end_time) &&
            Date.parse(TiktokAdsProvider.iso(row.auth_info.auth_end_time)!) <
              Date.now()
          )
      );
      if (post) {
        return {
          identity: {
            identity_type: post.user_info.identity_type || 'AUTH_CODE',
            identity_id: String(post.user_info.identity_id),
          },
          itemType: post.item_info.item_type || 'VIDEO',
          status: String(post.item_info.status || ''),
        };
      }
    } catch (err) {
      rethrow(err);
    }

    // only the account that published the post finds it
    const identities = (await this.allIdentities(accessToken, account)).filter(
      (row) =>
        ['TT_USER', 'BC_AUTH_TT'].includes(row?.identity_type) &&
        row.can_pull_video !== false &&
        (!row.available_status || row.available_status === 'AVAILABLE') &&
        !row.is_gpppa &&
        (row.identity_type !== 'BC_AUTH_TT' || row.identity_authorized_bc_id)
    );

    for (const row of identities) {
      const identity = {
        identity_type: row.identity_type,
        identity_id: String(row.identity_id),
        ...(row.identity_type === 'BC_AUTH_TT'
          ? { identity_authorized_bc_id: String(row.identity_authorized_bc_id) }
          : {}),
      };
      try {
        const answer = await this.request(
          '/identity/video/info/',
          accessToken,
          {
            query: { advertiser_id, ...identity, item_id: source.id },
          }
        );
        if (String(answer?.video_detail?.item_id) === source.id) {
          return {
            identity,
            itemType: answer.video_detail.item_type || 'VIDEO',
            status: String(answer.video_detail.status || ''),
          };
        }
      } catch (err) {
        rethrow(err);
        // not this account's post
      }
    }

    throw new AdsProviderError(
      "This TikTok post can't be promoted from this ad account: link its TikTok account to the ad account in TikTok Ads Manager, or add the post's authorization code",
      'INVALID'
    );
  }

  // Every identity of the ad account. Without identity_type its page_info
  // isn't right (docs?id=1740218420781057), so pages are read until one isn't
  // full or brings nothing new.
  private async allIdentities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<any[]> {
    const pageSize = 100;
    const identities = new Map<string, any>();
    for (let page = 1; page <= TiktokAdsProvider.maxPages; page++) {
      const data = await this.request('/identity/get/', accessToken, {
        query: {
          advertiser_id: TiktokAdsProvider.advertiserId(account),
          page,
          page_size: pageSize,
        },
      });
      const list: any[] = data?.identity_list || [];
      const before = identities.size;
      for (const row of list) {
        identities.set(
          `${row?.identity_type}:${row?.identity_id}:${
            row?.identity_authorized_bc_id || ''
          }`,
          row
        );
      }
      if (list.length < pageSize || identities.size === before) {
        break;
      }
    }
    return [...identities.values()].filter((row) => row?.identity_id);
  }

  // one campaign, ad group or ad of this ad account, deleted ones included
  private async row(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    TiktokAdsProvider.checkId(id);
    const fields = TiktokAdsProvider.levels[level];
    const rows = await this.paginate(`/${fields.path}/get/`, accessToken, {
      advertiser_id: TiktokAdsProvider.advertiserId(account),
      filtering: {
        [fields.ids]: [id],
        primary_status: 'STATUS_ALL',
        campaign_system_origins: TiktokAdsProvider.origins,
      },
    });
    // the login may reach other ad accounts, a change only ever touches the
    // one it was made for
    const row = rows.find((r: any) => String(r?.[fields.id]) === id);
    if (!row) {
      throw new AdsProviderError(
        'This is not part of the ad account',
        'INVALID'
      );
    }
    return row;
  }

  private async adGroupsById(
    accessToken: string,
    account: AdsAccountReference,
    ids: string[]
  ) {
    const adGroups = new Map<string, any>();
    const unique = [...new Set(ids)].filter((id) => /^\d+$/.test(id));
    for (const chunk of TiktokAdsProvider.chunks(
      unique,
      TiktokAdsProvider.idsPerRequest
    )) {
      const rows = await this.paginate('/adgroup/get/', accessToken, {
        advertiser_id: TiktokAdsProvider.advertiserId(account),
        filtering: { adgroup_ids: chunk, primary_status: 'STATUS_ALL' },
      });
      for (const row of rows) {
        adGroups.set(String(row.adgroup_id), row);
      }
    }
    return adGroups;
  }

  // the covers of the ads' uploaded videos; a list without them still shows
  private async covers(
    accessToken: string,
    account: AdsAccountReference,
    ads: any[]
  ) {
    const covers = new Map<string, string>();
    const ids = [
      ...new Set(
        ads.map((ad) => String(ad?.video_id || '')).filter((id) => id)
      ),
    ];
    for (const chunk of TiktokAdsProvider.chunks(
      ids,
      TiktokAdsProvider.videosPerRequest
    )) {
      try {
        const info = await this.request('/file/video/ad/info/', accessToken, {
          query: {
            advertiser_id: TiktokAdsProvider.advertiserId(account),
            video_ids: chunk,
          },
        });
        for (const video of info?.list || []) {
          if (video?.video_id && video.video_cover_url) {
            covers.set(String(video.video_id), video.video_cover_url);
          }
        }
      } catch (err) {
        if (err instanceof AdsTokenError) {
          throw err;
        }
      }
    }
    return covers;
  }

  private async setStatus(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    operation: string
  ) {
    const fields = TiktokAdsProvider.levels[level];
    await this.request(`/${fields.path}/status/update/`, accessToken, {
      method: 'POST',
      body: {
        advertiser_id: TiktokAdsProvider.advertiserId(account),
        [fields.ids]: [id],
        operation_status: operation,
      },
    });
  }

  // A synchronous report (docs?id=1740302848100353), in windows of the days
  // a report can cover. Dates are days in the ad account's time zone.
  private async report(
    accessToken: string,
    account: AdsAccountReference,
    query: {
      type: 'BASIC' | 'AUDIENCE';
      level: string;
      dimensions: string[];
      metrics: string[];
      filtering?: any[];
    },
    range: AdsDateRange
  ): Promise<any[]> {
    const days = query.dimensions.includes('stat_time_day')
      ? TiktokAdsProvider.dailyReportDays
      : TiktokAdsProvider.totalReportDays;

    const rows: any[] = [];
    for (const window of TiktokAdsProvider.windows(range, days)) {
      rows.push(
        ...(await this.paginate('/report/integrated/get/', accessToken, {
          advertiser_id: TiktokAdsProvider.advertiserId(account),
          report_type: query.type,
          data_level: query.level,
          dimensions: query.dimensions,
          metrics: query.metrics,
          start_date: window.from,
          end_date: window.to,
          ...(query.filtering?.length ? { filtering: query.filtering } : {}),
        }))
      );
    }
    return rows;
  }

  private async paginate(
    path: string,
    accessToken: string,
    query: Record<string, any>,
    options: { pageSize?: number; list?: string } = {}
  ): Promise<any[]> {
    const rows: any[] = [];
    let more = false;
    for (let page = 1; page <= TiktokAdsProvider.maxPages; page++) {
      const data = await this.request(path, accessToken, {
        query: {
          ...query,
          page,
          page_size: options.pageSize || TiktokAdsProvider.pageSize,
        },
      });
      rows.push(...(data?.[options.list || 'list'] || []));
      more = page < (Number(data?.page_info?.total_page) || 1);
      if (!more) {
        break;
      }
    }
    if (more) {
      throw AdsProviderAbstract.incompleteList();
    }
    return rows;
  }

  private async request(
    path: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST';
      // lists and objects are sent as JSON, how TikTok reads them in a GET
      query?: Record<string, any>;
      body?: any;
    } = {}
  ) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query || {})) {
      if (value === undefined || value === null) {
        continue;
      }
      query.set(
        key,
        typeof value === 'object' ? JSON.stringify(value) : String(value)
      );
    }
    const search = query.toString();

    let response: Response;
    try {
      response = await fetch(
        `${TiktokAdsProvider.api}${path}${search ? `?${search}` : ''}`,
        {
          method: options.method || 'GET',
          headers: {
            ...(accessToken ? { 'Access-Token': accessToken } : {}),
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          signal: AbortSignal.timeout(TiktokAdsProvider.timeout),
        }
      );
    } catch (err) {
      throw new AdsProviderError(
        'TikTok did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => undefined);
    if (response.ok && body && Number(body.code) === 0) {
      return body.data || {};
    }
    throw TiktokAdsProvider.error(response.status, body);
  }
}
