import { createHash } from 'crypto';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAccountStatus,
  AdsActionType,
  AdsAttribution,
  AdsAudience,
  AdsAuthDetails,
  AdsCampaign,
  AdsCapabilities,
  AdsConversionEvent,
  AdsCreated,
  AdsCreativePreview,
  AdsDateRange,
  AdsDelivery,
  AdsEntity,
  AdsEntityChange,
  AdsEntityStatus,
  AdsGoal,
  AdsHistoryEvent,
  AdsIdentity,
  AdsLevel,
  AdsMetrics,
  AdsMoney,
  AdsProvider,
  AdsProviderAbstract,
  AdsProviderError,
  AdsResults,
  AdsResultsOptions,
  AdsTargetingOption,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// Google's Ads API, through its REST interface (plain fetch, no client
// library). It is turned on only when an instance sets all three of
// GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET (a Google Cloud OAuth client
// with the redirect URI <FRONTEND_URL>/ads/connect/google) and
// GOOGLE_ADS_DEVELOPER_TOKEN (from a Google Ads manager account's API Center;
// a token with Test Account Access only reaches test accounts). Google's
// terms restrict hosted tools that only pass Google Ads through, so an
// instance turns this on deliberately.
//
// Postiz reads campaigns, ad groups and ads, and changes their status, name,
// daily budget and end date. It never creates Google Ads campaigns or ads:
// see capabilities().
@AdsProvider({ provider: 'google', maxConcurrentJob: 5, perSecond: 3 })
export class GoogleAdsProvider extends AdsProviderAbstract {
  identifier = 'google';
  name = 'Google Ads';

  // the latest major version: v26, released October 14, 2026, sunset
  // November 2027 (developers.google.com/google-ads/api/docs/sunset-dates).
  // Minor releases (v26.1, v26.2) share the same path.
  static readonly api = 'https://googleads.googleapis.com/v26';
  static readonly authorize = 'https://accounts.google.com/o/oauth2/v2/auth';
  static readonly tokenUrl = 'https://oauth2.googleapis.com/token';
  // the OpenID userinfo endpoint of Google's discovery document
  static readonly userInfo = 'https://openidconnect.googleapis.com/v1/userinfo';
  static readonly timeout = 30_000;
  // money is in micros of the account's currency: 1,000,000 is one unit
  static readonly micro = 1_000_000;
  static readonly adwordsScope = 'https://www.googleapis.com/auth/adwords';
  // adwords is the only Google Ads scope; openid, email and profile name the
  // person who connected (the connection is kept per Google login)
  static readonly scopes = [
    'openid',
    'email',
    'profile',
    'https://www.googleapis.com/auth/adwords',
  ];
  // the accounts of a login are read this many at a time
  static readonly customersAtOnce = 5;
  // change_event keeps the past 30 days, and a query returns at most 10,000
  // rows (developers.google.com/google-ads/api/docs/change-event)
  static readonly historyDays = 30;
  static readonly historyLimit = 10_000;
  // resource names in one IN (...) of a query
  static readonly idsPerQuery = 500;

  // the numbers read everywhere. They all add up, so the totals, the days
  // and the breakdowns are sums, and ctr, cpc and cpm are worked out from
  // them (ctr in percent; Google's own metrics.ctr is a fraction)
  static readonly metricFields =
    'metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.video_trueview_views';

  static readonly campaignFields =
    'campaign.id, campaign.name, campaign.status, campaign.serving_status, campaign.primary_status, campaign.primary_status_reasons, campaign.bidding_strategy_type, campaign.bidding_strategy_system_status, campaign.advertising_channel_type, campaign.start_date_time, campaign.end_date_time, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.total_amount_micros, campaign_budget.period, campaign_budget.explicitly_shared';

  static readonly adGroupFields =
    'ad_group.id, ad_group.name, ad_group.status, ad_group.primary_status, ad_group.primary_status_reasons, campaign.id, campaign.bidding_strategy_type';

  // what an ad shows, for each kind of ad that has words or pictures
  static readonly adFields =
    'ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.primary_status, ad_group_ad.primary_status_reasons, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.responsive_display_ad.headlines, ad_group_ad.ad.responsive_display_ad.descriptions, ad_group_ad.ad.responsive_display_ad.marketing_images, ad_group_ad.ad.image_ad.image_url, ad_group_ad.ad.video_responsive_ad.headlines, ad_group_ad.ad.video_responsive_ad.videos, ad_group_ad.ad.video_ad.video.asset, ad_group_ad.ad.demand_gen_multi_asset_ad.headlines, ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions, ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images, ad_group_ad.ad.demand_gen_video_responsive_ad.headlines, ad_group_ad.ad.demand_gen_video_responsive_ad.videos, ad_group_ad.ad.expanded_text_ad.headline_part1, ad_group_ad.ad.expanded_text_ad.description, ad_group.id, campaign.id, campaign.bidding_strategy_type';

  // customer.status
  static readonly accountStatuses: Record<string, AdsAccountStatus> = {
    ENABLED: 'ACTIVE',
    SUSPENDED: 'DISABLED',
    CANCELED: 'CLOSED',
    CLOSED: 'CLOSED',
  };

  // primary_status of an enabled campaign, ad group or ad
  static readonly primaryStatuses: Record<string, AdsEntityStatus> = {
    ELIGIBLE: 'ACTIVE',
    LEARNING: 'ACTIVE',
    LIMITED: 'ACTIVE',
    PENDING: 'ACTIVE',
    ENDED: 'PAUSED',
    PAUSED: 'PAUSED',
    REMOVED: 'ARCHIVED',
    NOT_ELIGIBLE: 'ISSUES',
    MISCONFIGURED: 'ISSUES',
  };

  // primary status reasons that stop it although its own switch is on
  static readonly parentOff = [
    'CAMPAIGN_PAUSED',
    'CAMPAIGN_REMOVED',
    'CAMPAIGN_GROUP_PAUSED',
    'AD_GROUP_PAUSED',
    'AD_GROUP_REMOVED',
  ];

  // what Postiz sends for a switch
  static readonly switches: Record<string, string> = {
    ACTIVE: 'ENABLED',
    PAUSED: 'PAUSED',
  };

  // the bidding strategy is what Google optimizes for; conversion based
  // ones are left out, a conversion can be a lead or a sale
  static readonly biddingGoals: Record<string, AdsGoal> = {
    TARGET_SPEND: 'TRAFFIC',
    MANUAL_CPC: 'TRAFFIC',
    ENHANCED_CPC: 'TRAFFIC',
    TARGET_CPC: 'TRAFFIC',
    TARGET_IMPRESSION_SHARE: 'AWARENESS',
    MANUAL_CPM: 'AWARENESS',
    TARGET_CPM: 'AWARENESS',
    FIXED_CPM: 'AWARENESS',
    MANUAL_CPV: 'VIDEO_VIEWS',
    TARGET_CPV: 'VIDEO_VIEWS',
  };

  // the result a row is counted in, from its campaign's bidding strategy
  static readonly biddingResults: Record<
    string,
    'CONVERSION' | 'IMPRESSION' | 'VIDEO_VIEW'
  > = {
    MAXIMIZE_CONVERSIONS: 'CONVERSION',
    MAXIMIZE_CONVERSION_VALUE: 'CONVERSION',
    TARGET_CPA: 'CONVERSION',
    TARGET_ROAS: 'CONVERSION',
    MANUAL_CPA: 'CONVERSION',
    MANUAL_CPM: 'IMPRESSION',
    TARGET_CPM: 'IMPRESSION',
    FIXED_CPM: 'IMPRESSION',
    MANUAL_CPV: 'VIDEO_VIEW',
    TARGET_CPV: 'VIDEO_VIEW',
  };

  // Google Ads' own names of the bidding strategies
  static readonly biddingLabels: Record<string, string> = {
    TARGET_SPEND: 'Maximize clicks',
    MAXIMIZE_CONVERSIONS: 'Maximize conversions',
    MAXIMIZE_CONVERSION_VALUE: 'Maximize conversion value',
    TARGET_CPA: 'Target CPA',
    TARGET_ROAS: 'Target ROAS',
    TARGET_IMPRESSION_SHARE: 'Target impression share',
    MANUAL_CPC: 'Manual CPC',
    ENHANCED_CPC: 'Enhanced CPC',
    MANUAL_CPM: 'Manual CPM',
    MANUAL_CPV: 'Manual CPV',
    TARGET_CPM: 'Target CPM',
    TARGET_CPV: 'Target CPV',
  };

  // campaign.advertising_channel_type as Google Ads names it
  static readonly channels: Record<string, string> = {
    SEARCH: 'Search',
    DISPLAY: 'Display',
    SHOPPING: 'Shopping',
    VIDEO: 'Video',
    PERFORMANCE_MAX: 'Performance Max',
    DEMAND_GEN: 'Demand Gen',
    MULTI_CHANNEL: 'App',
    SMART: 'Smart',
    LOCAL: 'Local',
    LOCAL_SERVICES: 'Local Services',
    HOTEL: 'Hotel',
    TRAVEL: 'Travel',
  };

  // every conversion is counted with the window of its own conversion
  // action (click_through_lookback_window_days and
  // view_through_lookback_window_days), there is no one window to name
  static readonly attribution: AdsAttribution = {
    label: "Each conversion action's own window",
  };

  // the keys of segments.device, segments.ad_network_type and the age and
  // gender criteria
  static readonly breakdownLabels: Record<string, string> = {
    MOBILE: 'Mobile phones',
    DESKTOP: 'Computers',
    TABLET: 'Tablets',
    CONNECTED_TV: 'TV screens',
    OTHER: 'Other devices',
    SEARCH: 'Google Search',
    SEARCH_PARTNERS: 'Search partners',
    CONTENT: 'Display Network',
    YOUTUBE: 'YouTube',
    DISCOVER: 'Discover',
    GMAIL: 'Gmail',
    MAPS: 'Google Maps',
    GOOGLE_TV: 'Google TV',
    GOOGLE_OWNED_CHANNELS: 'Google owned channels',
    MIXED: 'Cross-network',
    AGE_RANGE_18_24: '18-24',
    AGE_RANGE_25_34: '25-34',
    AGE_RANGE_35_44: '35-44',
    AGE_RANGE_45_54: '45-54',
    AGE_RANGE_55_64: '55-64',
    AGE_RANGE_65_UP: '65+',
    AGE_RANGE_UNDETERMINED: 'Unknown',
    MALE: 'Male',
    FEMALE: 'Female',
    UNDETERMINED: 'Unknown',
    UNKNOWN: 'Unknown',
  };

  // conversion_action.category as the action types every network maps to
  static readonly conversionTypes: Record<string, AdsActionType> = {
    PURCHASE: 'PURCHASE',
    STORE_SALE: 'PURCHASE',
    SUBSCRIBE_PAID: 'PURCHASE',
    ADD_TO_CART: 'ADD_TO_CART',
    BEGIN_CHECKOUT: 'CHECKOUT',
    SIGNUP: 'REGISTRATION',
    SUBMIT_LEAD_FORM: 'LEAD',
    IMPORTED_LEAD: 'LEAD',
    QUALIFIED_LEAD: 'LEAD',
    CONVERTED_LEAD: 'LEAD',
    PHONE_CALL_LEAD: 'LEAD',
    MESSAGE_LEAD: 'LEAD',
    REQUEST_QUOTE: 'LEAD',
    BOOK_APPOINTMENT: 'LEAD',
    CONTACT: 'LEAD',
    DOWNLOAD: 'APP_INSTALL',
    OUTBOUND_CLICK: 'LINK_CLICK',
    ENGAGEMENT: 'ENGAGEMENT',
  };

  // user_list.type
  static readonly audienceTypes: Record<string, string> = {
    CRM_BASED: 'customer_list',
    REMARKETING: 'remarketing',
    RULE_BASED: 'remarketing',
    EXTERNAL_REMARKETING: 'remarketing',
    LOGICAL: 'combined',
    LOOKALIKE: 'lookalike',
    SIMILAR: 'lookalike',
  };

  // change_event.change_resource_type: the level it belongs to, and what
  // changed in words
  static readonly historyTypes: Record<
    string,
    { level: AdsLevel; subject: string; key?: string }
  > = {
    CAMPAIGN: { level: 'CAMPAIGN', subject: 'Campaign', key: 'campaign' },
    CAMPAIGN_BUDGET: {
      level: 'CAMPAIGN',
      subject: 'Budget',
      key: 'campaignBudget',
    },
    CAMPAIGN_CRITERION: { level: 'CAMPAIGN', subject: 'Campaign targeting' },
    CAMPAIGN_ASSET: { level: 'CAMPAIGN', subject: 'Campaign asset' },
    CAMPAIGN_ASSET_SET: { level: 'CAMPAIGN', subject: 'Campaign asset set' },
    CAMPAIGN_FEED: { level: 'CAMPAIGN', subject: 'Campaign feed' },
    AD_GROUP: { level: 'ADSET', subject: 'Ad group', key: 'adGroup' },
    AD_GROUP_CRITERION: { level: 'ADSET', subject: 'Keyword or targeting' },
    AD_GROUP_BID_MODIFIER: { level: 'ADSET', subject: 'Bid adjustment' },
    AD_GROUP_ASSET: { level: 'ADSET', subject: 'Ad group asset' },
    AD_GROUP_FEED: { level: 'ADSET', subject: 'Ad group feed' },
    AD_GROUP_AD: { level: 'AD', subject: 'Ad', key: 'adGroupAd' },
    AD: { level: 'AD', subject: 'Ad content', key: 'ad' },
  };

  // the fields of a change that get their own line, with the old and the
  // new value
  static readonly historyFields: Record<string, string> = {
    status: 'Status changed',
    name: 'Name changed',
    amountMicros: 'Budget changed',
    totalAmountMicros: 'Total budget changed',
    startDateTime: 'Start date changed',
    endDateTime: 'End date changed',
  };

  // change_event.client_type, when the change has no person's email
  static readonly clients: Record<string, string> = {
    GOOGLE_ADS_WEB_CLIENT: 'Google Ads',
    GOOGLE_ADS_AUTOMATED_RULE: 'An automated rule',
    GOOGLE_ADS_SCRIPTS: 'A Google Ads script',
    GOOGLE_ADS_BULK_UPLOAD: 'A bulk upload',
    GOOGLE_ADS_API: 'An app using the Google Ads API',
    GOOGLE_ADS_EDITOR: 'Google Ads Editor',
    GOOGLE_ADS_MOBILE_APP: 'The Google Ads app',
    GOOGLE_ADS_RECOMMENDATIONS: 'Google Ads recommendations',
    GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: 'Auto-applied recommendations',
    SEARCH_ADS_360_SYNC: 'Search Ads 360',
    SEARCH_ADS_360_POST: 'Search Ads 360',
    INTERNAL_TOOL: 'Google',
  };

  // AuthenticationError codes that mean the login's token is not valid
  // anymore: connecting again fixes them
  static readonly tokenErrors = [
    'AUTHENTICATION_ERROR',
    'OAUTH_TOKEN_INVALID',
    'OAUTH_TOKEN_EXPIRED',
    'OAUTH_TOKEN_DISABLED',
    'OAUTH_TOKEN_REVOKED',
    'OAUTH_TOKEN_HEADER_INVALID',
    'GOOGLE_ACCOUNT_DELETED',
    'GOOGLE_ACCOUNT_AUTHENTICATION_FAILED',
    'GOOGLE_ACCOUNT_COOKIE_INVALID',
    'GOOGLE_ACCOUNT_USER_AND_ADS_USER_MISMATCH',
    'LOGIN_COOKIE_REQUIRED',
    'LOGIN_COOKIE_INVALID',
    'USER_ID_INVALID',
  ];

  // AuthorizationError and AuthenticationError codes in words a person can
  // act on; the others keep Google's message
  static readonly permissionMessages: Record<string, string> = {
    DEVELOPER_TOKEN_NOT_APPROVED:
      "This Postiz instance's Google Ads developer token only works with test accounts, it needs Basic or Standard access",
    CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION:
      "This Postiz instance's Google Ads developer token only works with test accounts, it needs Basic or Standard access",
    DEVELOPER_TOKEN_INVALID:
      "Google Ads refused this Postiz instance's developer token",
    USER_PERMISSION_DENIED:
      'This Google login can not reach this Google Ads account anymore, select it again from its connection',
    INVALID_LOGIN_CUSTOMER_ID_SERVING_CUSTOMER_ID_COMBINATION:
      'This Google Ads account is not under the manager account it was selected through anymore, select it again from its connection',
    CUSTOMER_NOT_ENABLED:
      'This Google Ads account is not active (it is not set up yet, or it was closed)',
    ACTION_NOT_PERMITTED:
      'This Google login can not make this change, it may only have read access to the account',
    ACTION_NOT_PERMITTED_FOR_SUSPENDED_ACCOUNT:
      'This Google Ads account is suspended',
    NOT_ADS_USER:
      'This Google login has no Google Ads account, connect with the login that has one',
    TWO_STEP_VERIFICATION_NOT_ENROLLED:
      'Turn on 2-Step Verification on this Google login to reach its Google Ads accounts',
  };

  static clientId() {
    return process.env.GOOGLE_ADS_CLIENT_ID || '';
  }

  static clientSecret() {
    return process.env.GOOGLE_ADS_CLIENT_SECRET || '';
  }

  static developerToken() {
    return process.env.GOOGLE_ADS_DEVELOPER_TOKEN || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/google`;
  }

  // The ad account as Postiz keeps it: the customer id alone when the login
  // reaches it directly, or customerId:managerId when it is reached through a
  // manager account, whose id is then sent as login-customer-id on every
  // call. The reference Postiz passes back holds only this id, so the
  // manager is kept in it.
  static customer(externalId: string) {
    const parts = String(externalId || '').split(':');
    const [id, login] = parts;
    if (
      parts.length > 2 ||
      !/^\d+$/.test(id || '') ||
      (login !== undefined && !/^\d+$/.test(login))
    ) {
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return { id, login };
  }

  // an id put in a query, digits only
  static id(value: string) {
    if (!/^\d+$/.test(String(value || ''))) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
    return String(value);
  }

  // an ad is the ad group's link to it: {adGroupId}~{adId}, the key of its
  // ad_group_ad resource name
  static adKey(value: string) {
    const match = /^(\d+)~(\d+)$/.exec(String(value || ''));
    if (!match) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
    return { adGroupId: match[1], adId: match[2] };
  }

  static adId(row: any) {
    const adGroupId = String(row?.adGroup?.id || '');
    const adId = String(row?.adGroupAd?.ad?.id || '');
    return adGroupId && adId ? `${adGroupId}~${adId}` : '';
  }

  static date(value: string) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    ) {
      throw new AdsProviderError('Invalid date range', 'INVALID');
    }
    return value;
  }

  static addDays(date: string, days: number) {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
      .toISOString()
      .slice(0, 10);
  }

  // the days of the range, in the account's time zone (Google counts the
  // days of segments.date in it)
  static during(range: AdsDateRange) {
    return `segments.date BETWEEN '${GoogleAdsProvider.date(
      range.from
    )}' AND '${GoogleAdsProvider.date(range.to)}'`;
  }

  // an IANA name, the reports are in UTC when the account has none
  static timezone(value?: string) {
    if (!value) {
      return 'UTC';
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return value;
    } catch (err) {
      return 'UTC';
    }
  }

  // the account's clock at a moment, read as if it were UTC
  static wallClock(time: number, timeZone: string) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
        .formatToParts(new Date(time))
        .map((part) => [part.type, part.value])
    );
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
  }

  // Google's dates and times ("yyyy-MM-dd HH:mm:ss", sometimes with
  // microseconds) are on the account's clock; as ISO 8601 UTC
  static utc(local: string | undefined, timeZone: string) {
    const match =
      /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(
        local || ''
      );
    if (!match) {
      return undefined;
    }
    const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
    const wall = Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second)
    );
    // the zone's offset at that moment, found from the clock it shows
    const offset = (time: number) =>
      GoogleAdsProvider.wallClock(time, timeZone) - time;
    const guess = wall - offset(wall);
    return new Date(wall - offset(guess)).toISOString();
  }

  // ISO 8601 with an offset as the account's clock, "yyyy-MM-dd HH:mm:ss"
  // (what campaign.end_date_time takes)
  static local(value: string, timeZone: string) {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) {
      throw new AdsProviderError('Invalid end date', 'INVALID');
    }
    return new Date(GoogleAdsProvider.wallClock(time, timeZone))
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
  }

  // today on the account's clock, YYYY-MM-DD
  static today(timeZone: string) {
    return new Date(GoogleAdsProvider.wallClock(Date.now(), timeZone))
      .toISOString()
      .slice(0, 10);
  }

  // PERFORMANCE_MAX as a label: Performance max
  static words(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  static channel(value?: string) {
    return value
      ? GoogleAdsProvider.channels[value] || GoogleAdsProvider.words(value)
      : undefined;
  }

  static bidding(value?: string) {
    return value
      ? GoogleAdsProvider.biddingLabels[value] || GoogleAdsProvider.words(value)
      : undefined;
  }

  static money(micros: any, currency: string): AdsMoney | undefined {
    const amount = Number(micros);
    if (
      micros === undefined ||
      micros === null ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return undefined;
    }
    return { amount: amount / GoogleAdsProvider.micro, currency };
  }

  // in micros, the opposite of money(). Google refuses an amount that is not
  // a multiple of the currency's smallest unit, nothing is rounded here.
  static micros(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AdsProviderError('The budget must be more than 0', 'INVALID');
    }
    return String(Math.round(amount * GoogleAdsProvider.micro));
  }

  // a daily budget (period DAILY, the default) or a total one (CUSTOM_PERIOD)
  static budgets(budget: any, currency: string) {
    if (budget?.period === 'CUSTOM_PERIOD') {
      return {
        lifetimeBudget: GoogleAdsProvider.money(
          budget.totalAmountMicros,
          currency
        ),
      };
    }
    return {
      dailyBudget: GoogleAdsProvider.money(budget?.amountMicros, currency),
    };
  }

  // rows of numbers added up. Conversions are the "Conversions" column (the
  // conversion actions included in it), each counted in its own window.
  static metrics(
    rows: any[],
    resultType?: 'CONVERSION' | 'IMPRESSION' | 'VIDEO_VIEW'
  ): AdsMetrics {
    const total = (field: string) =>
      rows.reduce((sum, row) => {
        const value = Number(row?.metrics?.[field]);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);

    const spend = total('costMicros') / GoogleAdsProvider.micro;
    const impressions = total('impressions');
    const clicks = total('clicks');
    const conversions = total('conversions');
    const value = total('conversionsValue');
    const videoViews = total('videoTrueviewViews');
    const counted = conversions > 0 || value > 0;
    const results =
      resultType === 'CONVERSION'
        ? conversions
        : resultType === 'IMPRESSION'
        ? impressions
        : resultType === 'VIDEO_VIEW'
        ? videoViews
        : undefined;

    return {
      spend,
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
      ...(videoViews ? { videoViews } : {}),
      ...(counted
        ? {
            actions: [
              {
                type: 'CONVERSION' as const,
                count: conversions,
                ...(value ? { value } : {}),
              },
            ],
          }
        : {}),
      ...(value
        ? { conversionValue: value, ...(spend ? { roas: value / spend } : {}) }
        : {}),
      ...(resultType && results !== undefined
        ? {
            results,
            resultType,
            ...(results && spend ? { costPerResult: spend / results } : {}),
          }
        : {}),
      ...(counted || resultType === 'CONVERSION'
        ? { attribution: GoogleAdsProvider.attribution }
        : {}),
    };
  }

  // the numbers of each id; every row of these queries has its campaign's
  // bidding strategy, which says what a result is
  static metricsBy(rows: any[], key: (row: any) => string) {
    const groups = new Map<string, any[]>();
    for (const row of rows) {
      const id = key(row);
      if (id) {
        groups.set(id, [...(groups.get(id) || []), row]);
      }
    }
    return new Map(
      [...groups].map(([id, list]) => [
        id,
        GoogleAdsProvider.metrics(
          list,
          GoogleAdsProvider.biddingResults[
            list[0]?.campaign?.biddingStrategyType || ''
          ]
        ),
      ])
    );
  }

  // bidding_strategy_system_status: learning after a new strategy, a change
  // of what it is made of or of its goals; limited by budget, bids, data...
  static learning(value?: string): AdsDelivery['learning'] {
    if (!value) {
      return undefined;
    }
    if (value.startsWith('LEARNING_') || value === 'MULTIPLE_LEARNING') {
      return 'LEARNING';
    }
    if (value.startsWith('LIMITED_') || value === 'MULTIPLE_LIMITED') {
      return 'LIMITED';
    }
    return value === 'ENABLED' ? 'DONE' : undefined;
  }

  // the primary status reasons in words
  static reasons(reasons: string[]) {
    return (
      reasons
        .filter((reason) => !['UNKNOWN', 'UNSPECIFIED'].includes(reason))
        .map((reason) => GoogleAdsProvider.words(reason))
        .join(', ') || undefined
    );
  }

  static status(
    own: string,
    primary: string,
    reasons: string[]
  ): AdsEntityStatus {
    if (own === 'REMOVED') {
      return 'ARCHIVED';
    }
    if (own === 'PAUSED') {
      return 'PAUSED';
    }
    if (reasons.includes('AD_GROUP_AD_DISAPPROVED')) {
      return 'REJECTED';
    }
    if (
      reasons.includes('AD_GROUP_AD_UNDER_REVIEW') ||
      reasons.includes('AD_GROUP_AD_UNDER_APPEAL')
    ) {
      return 'IN_REVIEW';
    }
    return (
      GoogleAdsProvider.primaryStatuses[primary] ||
      (own === 'ENABLED' ? 'ACTIVE' : 'ISSUES')
    );
  }

  // status is the advertiser's switch (ENABLED, PAUSED, REMOVED: a removal
  // can't be undone); primary_status and its reasons say why an enabled one
  // does or doesn't serve
  static delivery(
    own: string,
    primary: string,
    reasons: string[],
    options: { serving?: string; bidding?: string } = {}
  ): AdsDelivery {
    const learning = GoogleAdsProvider.learning(options.bidding);
    const extra = {
      ...(GoogleAdsProvider.reasons(reasons)
        ? { text: GoogleAdsProvider.reasons(reasons) }
        : {}),
      ...(learning ? { learning } : {}),
    };

    if (own === 'REMOVED') {
      return { switch: null, state: 'DELETED' };
    }
    if (own === 'PAUSED') {
      return { switch: 'OFF', state: 'OFF', ...extra };
    }

    const has = (...list: string[]) => list.some((r) => reasons.includes(r));
    const known: Pick<AdsDelivery, 'state' | 'reason'> = has('CAMPAIGN_DRAFT')
      ? { state: 'DRAFT' }
      : primary === 'ENDED' ||
        has('CAMPAIGN_ENDED', 'CAMPAIGN_GROUP_ALL_GROUP_BUDGETS_ENDED')
      ? { state: 'COMPLETED', reason: 'ENDED' }
      : has(...GoogleAdsProvider.parentOff)
      ? { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' }
      : has('AD_GROUP_AD_DISAPPROVED')
      ? { state: 'REJECTED', reason: 'POLICY' }
      : has('AD_GROUP_AD_UNDER_REVIEW', 'AD_GROUP_AD_UNDER_APPEAL')
      ? { state: 'IN_REVIEW' }
      : primary === 'PENDING' || has('CAMPAIGN_PENDING')
      ? { state: 'SCHEDULED' }
      : options.serving === 'SUSPENDED'
      ? { state: 'NOT_DELIVERING', reason: 'OTHER' }
      : ['ELIGIBLE', 'LEARNING', 'LIMITED'].includes(primary)
      ? { state: 'ACTIVE' }
      : has('HAS_ADS_DISAPPROVED', 'HAS_ASSET_GROUPS_DISAPPROVED')
      ? { state: 'NOT_DELIVERING', reason: 'POLICY' }
      : { state: 'NOT_DELIVERING', reason: 'OTHER' };

    // a draft or an ended one can't be turned on to run again
    return {
      switch: ['DRAFT', 'COMPLETED'].includes(known.state) ? null : 'ON',
      ...known,
      ...extra,
      ...(options.serving === 'SUSPENDED' && !extra.text
        ? { text: 'Suspended' }
        : {}),
    };
  }

  static campaignEntity(
    row: any,
    account: AdsAccountReference,
    metrics?: AdsMetrics
  ): AdsEntity {
    const campaign = row?.campaign || {};
    const reasons: string[] = campaign.primaryStatusReasons || [];
    return {
      id: String(campaign.id),
      level: 'CAMPAIGN',
      name: campaign.name || String(campaign.id),
      status: GoogleAdsProvider.status(
        campaign.status,
        campaign.primaryStatus,
        reasons
      ),
      platformStatus: campaign.primaryStatus || campaign.status || '',
      delivery: GoogleAdsProvider.delivery(
        campaign.status,
        campaign.primaryStatus,
        reasons,
        {
          serving: campaign.servingStatus,
          bidding: campaign.biddingStrategySystemStatus,
        }
      ),
      ...GoogleAdsProvider.budgets(row?.campaignBudget, account.currency),
      startTime: GoogleAdsProvider.utc(
        campaign.startDateTime,
        account.timezoneName
      ),
      stopTime: GoogleAdsProvider.utc(
        campaign.endDateTime,
        account.timezoneName
      ),
      objective: GoogleAdsProvider.channel(campaign.advertisingChannelType),
      goal: GoogleAdsProvider.biddingGoals[campaign.biddingStrategyType],
      optimization: GoogleAdsProvider.bidding(campaign.biddingStrategyType),
      metrics,
    };
  }

  // ad groups have no budget and no dates of their own on Google Ads
  static adGroupEntity(row: any, metrics?: AdsMetrics): AdsEntity {
    const adGroup = row?.adGroup || {};
    const reasons: string[] = adGroup.primaryStatusReasons || [];
    return {
      id: String(adGroup.id),
      level: 'ADSET',
      parentId: row?.campaign?.id ? String(row.campaign.id) : undefined,
      name: adGroup.name || String(adGroup.id),
      status: GoogleAdsProvider.status(
        adGroup.status,
        adGroup.primaryStatus,
        reasons
      ),
      platformStatus: adGroup.primaryStatus || adGroup.status || '',
      delivery: GoogleAdsProvider.delivery(
        adGroup.status,
        adGroup.primaryStatus,
        reasons
      ),
      optimization: GoogleAdsProvider.bidding(
        row?.campaign?.biddingStrategyType
      ),
      metrics,
    };
  }

  // most ads have no name on Google Ads (ad.name is only kept for a few
  // kinds): the first headline, or the kind of ad and its id
  static adEntity(
    row: any,
    assets: Map<string, any>,
    metrics?: AdsMetrics
  ): AdsEntity {
    const item = row?.adGroupAd || {};
    const ad = item.ad || {};
    const reasons: string[] = item.primaryStatusReasons || [];
    const creative = GoogleAdsProvider.creative(ad, assets);
    const adGroupId = row?.adGroup?.id ? String(row.adGroup.id) : undefined;
    return {
      id: GoogleAdsProvider.adId(row),
      level: 'AD',
      parentId: adGroupId,
      name:
        ad.name ||
        creative.headline ||
        `${GoogleAdsProvider.words(ad.type) || 'Ad'} ${ad.id}`,
      status: GoogleAdsProvider.status(
        item.status,
        item.primaryStatus,
        reasons
      ),
      platformStatus: item.primaryStatus || item.status || '',
      delivery: GoogleAdsProvider.delivery(
        item.status,
        item.primaryStatus,
        reasons
      ),
      metrics,
      creative,
    };
  }

  // the assets (pictures, YouTube videos) an ad shows, by resource name
  static adAssets(ad: any): string[] {
    return [
      ...(ad?.responsiveDisplayAd?.marketingImages || []),
      ...(ad?.demandGenMultiAssetAd?.marketingImages || []),
      ...(ad?.videoResponsiveAd?.videos || []),
      ...(ad?.demandGenVideoResponsiveAd?.videos || []),
      ad?.videoAd?.video,
    ]
      .map((item) => String(item?.asset || ''))
      .filter((name) => /^customers\/\d+\/assets\/\d+$/.test(name));
  }

  // the first headline and description of the ad's kind, its picture (an
  // image, or the frame YouTube shows for its video) and where it sends
  // people
  static creative(ad: any, assets: Map<string, any>): AdsCreativePreview {
    const kinds = [
      ad?.responsiveSearchAd,
      ad?.responsiveDisplayAd,
      ad?.videoResponsiveAd,
      ad?.demandGenMultiAssetAd,
      ad?.demandGenVideoResponsiveAd,
    ].filter(Boolean);
    const first = (list?: any[]) =>
      (list || []).map((asset) => asset?.text).find(Boolean);

    const headline =
      kinds.map((kind) => first(kind.headlines)).find(Boolean) ||
      ad?.expandedTextAd?.headlinePart1 ||
      undefined;
    const text =
      kinds.map((kind) => first(kind.descriptions)).find(Boolean) ||
      ad?.expandedTextAd?.description ||
      undefined;

    const found = GoogleAdsProvider.adAssets(ad).map((name) =>
      assets.get(name)
    );
    const picture = found.find((asset) => asset?.imageAsset?.fullSize?.url)
      ?.imageAsset?.fullSize?.url;
    const youtube = found
      .map((asset) => String(asset?.youtubeVideoAsset?.youtubeVideoId || ''))
      .find((id) => /^[\w-]{6,20}$/.test(id));

    const image =
      ad?.imageAd?.imageUrl ||
      picture ||
      (youtube ? `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg` : undefined);

    return {
      thumbnail: image,
      image,
      video: !!youtube || String(ad?.type || '').includes('VIDEO'),
      text,
      headline,
      url: youtube ? `https://www.youtube.com/watch?v=${youtube}` : undefined,
      link: (ad?.finalUrls || [])[0] || undefined,
    };
  }

  static account(
    id: string,
    customer: any,
    business?: string
  ): AdsAccountDetails {
    const status = String(customer?.status || '');
    return {
      id,
      name: customer?.descriptiveName || id.split(':')[0],
      currency: String(customer?.currencyCode || '').toUpperCase(),
      timezoneName: GoogleAdsProvider.timezone(customer?.timeZone),
      status: GoogleAdsProvider.accountStatuses[status] || 'DISABLED',
      platformStatus: status,
      ...(business ? { business } : {}),
    };
  }

  // "Paris,Ile-de-France,France" as Paris, Ile-de-France, France
  static placeName(place: any) {
    return (
      String(place?.canonicalName || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(', ') ||
      place?.name ||
      String(place?.resourceName || '')
    );
  }

  // where the numbers of a results() call come from, and which one
  static scope(options: AdsResultsOptions) {
    if (!options.level && !options.entityId) {
      return { resource: 'customer', where: '' };
    }
    if (!options.level || !options.entityId) {
      throw new AdsProviderError(
        'Choose a campaign, an ad group or an ad',
        'INVALID'
      );
    }
    if (options.level === 'CAMPAIGN') {
      return {
        resource: 'campaign',
        where: `campaign.id = ${GoogleAdsProvider.id(options.entityId)}`,
      };
    }
    if (options.level === 'ADSET') {
      return {
        resource: 'ad_group',
        where: `ad_group.id = ${GoogleAdsProvider.id(options.entityId)}`,
      };
    }
    const { adGroupId, adId } = GoogleAdsProvider.adKey(options.entityId);
    return {
      resource: 'ad_group_ad',
      where: `ad_group.id = ${adGroupId} AND ad_group_ad.ad.id = ${adId}`,
    };
  }

  // The REST failure is a google.rpc.Status with a GoogleAdsFailure in its
  // details: errors[].errorCode holds one key, the kind of error
  // (quotaError, authenticationError...), set to its code
  static error(httpStatus: number, failure: any): Error {
    const details = (failure?.details || []).find((detail: any) =>
      String(detail?.['@type'] || '').endsWith('GoogleAdsFailure')
    );
    const first = details?.errors?.[0];
    const [category, value] = (Object.entries(first?.errorCode || {})[0] ||
      []) as [string | undefined, unknown];
    const code = String(value || '');
    const message: string =
      first?.message || failure?.message || 'Google Ads refused the request';

    if (category === 'authenticationError') {
      if (GoogleAdsProvider.tokenErrors.includes(code)) {
        return new AdsTokenError(message);
      }
      return new AdsProviderError(
        GoogleAdsProvider.permissionMessages[code] || message,
        ['CUSTOMER_NOT_FOUND', 'CLIENT_CUSTOMER_ID_INVALID'].includes(code)
          ? 'INVALID'
          : 'PERMISSION'
      );
    }
    if (category === 'authorizationError') {
      return new AdsProviderError(
        GoogleAdsProvider.permissionMessages[code] || message,
        'PERMISSION'
      );
    }
    if (category === 'quotaError') {
      return code === 'ACCESS_PROHIBITED'
        ? new AdsProviderError(message, 'PERMISSION')
        : new AdsProviderError(
            'Google Ads is receiving too many requests, please try again in a few minutes',
            'RATE_LIMITED'
          );
    }
    if (category?.startsWith('policy')) {
      return new AdsProviderError(message, 'POLICY');
    }
    if (category === 'internalError') {
      return new AdsProviderError(message, 'OTHER', true);
    }
    if (category) {
      return new AdsProviderError(message, 'INVALID');
    }

    // without a Google Ads failure, the HTTP status says it
    if (httpStatus === 401) {
      return new AdsTokenError(message);
    }
    if (httpStatus === 403) {
      return new AdsProviderError(message, 'PERMISSION');
    }
    if (httpStatus === 429 || failure?.status === 'RESOURCE_EXHAUSTED') {
      return new AdsProviderError(
        'Google Ads is receiving too many requests, please try again in a few minutes',
        'RATE_LIMITED'
      );
    }
    if (httpStatus >= 500) {
      return new AdsProviderError(
        'Google Ads could not answer, please try again',
        'OTHER',
        true
      );
    }
    if (httpStatus === 400 || httpStatus === 404) {
      return new AdsProviderError(message, 'INVALID');
    }
    return new AdsProviderError(message, 'OTHER');
  }

  isEnabled() {
    return (
      !!GoogleAdsProvider.clientId() &&
      !!GoogleAdsProvider.clientSecret() &&
      !!GoogleAdsProvider.developerToken()
    );
  }

  // offline access with consent every time: Google only returns a refresh
  // token then. PKCE (S256) is listed in Google's discovery document
  // (code_challenge_methods_supported).
  async generateAuthUrl() {
    const state = makeSecureId(32);
    // 43 to 128 unreserved characters
    const codeVerifier = makeSecureId(64);
    const query = new URLSearchParams({
      client_id: GoogleAdsProvider.clientId(),
      redirect_uri: GoogleAdsProvider.redirectUri(),
      response_type: 'code',
      scope: GoogleAdsProvider.scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: createHash('sha256')
        .update(codeVerifier)
        .digest('base64url'),
      code_challenge_method: 'S256',
    });
    return {
      url: `${GoogleAdsProvider.authorize}?${query}`,
      state,
      codeVerifier,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: GoogleAdsProvider.redirectUri(),
      code_verifier: params.codeVerifier,
    });

    const details = await this.details(token, '');
    // the person can untick the Google Ads permission on the consent screen
    if (!details.scopes.includes(GoogleAdsProvider.adwordsScope)) {
      throw new AdsProviderError(
        'Please allow Postiz to manage your Google Ads accounts and try again',
        'PERMISSION'
      );
    }
    // the access token lasts an hour, without a refresh token the connection
    // would stop right after
    if (!details.refreshToken) {
      throw new AdsProviderError(
        'Google did not allow Postiz to stay connected, please connect again',
        'OTHER'
      );
    }
    return details;
  }

  // access tokens last an hour; the refresh keeps the same refresh token
  async refreshToken(refreshToken: string): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return this.details(token, refreshToken);
  }

  // The accounts the login reaches directly (listAccessibleCustomers). A
  // manager account (MCC) runs no ads: its client accounts, at every level
  // under it, are listed instead and reached through it. An account reached
  // both ways is used directly.
  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    const listed = await this.request(
      '/customers:listAccessibleCustomers',
      accessToken
    );
    const ids: string[] = (listed?.resourceNames || [])
      .map((name: string) => String(name || '').split('/')[1])
      .filter((id: string) => /^\d+$/.test(id || ''));

    const direct = new Map<string, AdsAccountDetails>();
    const throughManagers: AdsAccountDetails[] = [];
    const errors: unknown[] = [];

    for (let i = 0; i < ids.length; i += GoogleAdsProvider.customersAtOnce) {
      await Promise.all(
        ids.slice(i, i + GoogleAdsProvider.customersAtOnce).map(async (id) => {
          try {
            const [row] = await this.search(
              accessToken,
              { id },
              'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status, customer.manager FROM customer'
            );
            const customer = row?.customer;
            if (!customer) {
              return;
            }
            if (!customer.manager) {
              direct.set(id, GoogleAdsProvider.account(id, customer));
              return;
            }

            const clients = await this.search(
              accessToken,
              { id, login: id },
              'SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.time_zone, customer_client.status FROM customer_client WHERE customer_client.manager = FALSE'
            );
            for (const client of clients) {
              const clientId = String(client?.customerClient?.id || '');
              if (/^\d+$/.test(clientId)) {
                throughManagers.push(
                  GoogleAdsProvider.account(
                    `${clientId}:${id}`,
                    client.customerClient,
                    customer.descriptiveName || id
                  )
                );
              }
            }
          } catch (err) {
            if (err instanceof AdsTokenError) {
              throw err;
            }
            // a cancelled account is listed but can't be read
            errors.push(err);
          }
        })
      );
    }

    // a customer reached directly is kept as it is; one reached through
    // several managers through the same one every time (by its id, not by
    // which answered first), so its id never changes between listings
    const accounts = new Map(direct);
    throughManagers.sort((a, b) => a.id.localeCompare(b.id));
    for (const account of throughManagers) {
      const [customerId] = account.id.split(':');
      if (!accounts.has(customerId)) {
        accounts.set(customerId, account);
      }
    }

    // none could be read: the reason is shown (a developer token that only
    // reaches test accounts, for one)
    if (!accounts.size && errors.length) {
      throw errors[0];
    }
    return [...accounts.values()];
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const dates = GoogleAdsProvider.during(range);

    // removed campaigns are left out, like in Google Ads; the numbers are
    // their own query, a campaign that didn't run in the range has none
    const [rows, stats] = await Promise.all([
      this.search(
        accessToken,
        customer,
        `SELECT ${GoogleAdsProvider.campaignFields} FROM campaign WHERE campaign.status != 'REMOVED'`
      ),
      this.search(
        accessToken,
        customer,
        `SELECT campaign.id, campaign.bidding_strategy_type, ${GoogleAdsProvider.metricFields} FROM campaign WHERE ${dates}`
      ),
    ]);
    const metrics = GoogleAdsProvider.metricsBy(stats, (row) =>
      String(row?.campaign?.id || '')
    );

    return rows.map((row: any) => {
      const entity = GoogleAdsProvider.campaignEntity(
        row,
        account,
        metrics.get(String(row?.campaign?.id))
      );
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
        startTime: entity.startTime,
        stopTime: entity.stopTime,
        metrics: entity.metrics,
      };
    });
  }

  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const scope = GoogleAdsProvider.scope(options);
    const dates = GoogleAdsProvider.during(range);

    // every number adds up, the totals are the days summed
    const [daily, breakdown] = await Promise.all([
      this.search(
        accessToken,
        customer,
        `SELECT segments.date, ${GoogleAdsProvider.metricFields} FROM ${
          scope.resource
        } WHERE ${dates}${scope.where ? ` AND ${scope.where}` : ''}`
      ),
      options.breakdown
        ? this.breakdown(accessToken, customer, options, dates)
        : Promise.resolve(undefined),
    ]);

    const days = new Map<string, any[]>();
    for (const row of daily) {
      const date = String(row?.segments?.date || '');
      if (date) {
        days.set(date, [...(days.get(date) || []), row]);
      }
    }

    return {
      currency: account.currency,
      totals: GoogleAdsProvider.metrics(daily),
      daily: [...days.keys()].sort().map((date) => ({
        date,
        ...GoogleAdsProvider.metrics(days.get(date)!),
      })),
      ...(breakdown ? { breakdown } : {}),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Ad' },
      // the campaign budget belongs to the campaign, ad groups have none
      budgetLevel: 'CAMPAIGN',
      // the goals a campaign maps to when it is read (from its bidding
      // strategy); Postiz creates none
      goals: ['AWARENESS', 'TRAFFIC', 'VIDEO_VIEWS'],
      // Google Ads can't promote a published social post
      boost: { sources: [], goals: [], link: false },
      // A Search campaign needs keywords and a Responsive Search Ad needs 3
      // to 15 headlines and 2 to 4 descriptions: a Postiz ad has one text,
      // one headline and one description, and Postiz doesn't make up the
      // rest. Other campaign types need assets Postiz doesn't hold either.
      createCampaign: false,
      createAd: false,
      adStatus: true,
      media: { required: false, types: [], max: 0 },
      metrics: {
        actions: ['CONVERSION'],
        attribution: GoogleAdsProvider.attribution,
        entityResults: true,
        breakdowns: [
          'DEVICE',
          'PLATFORM',
          'COUNTRY',
          'REGION',
          'AGE',
          'GENDER',
        ],
      },
      conversions: { leadForms: false, events: true },
      // locations are kept on the campaign (campaign criteria), the end date
      // on the campaign; an ad has no name of its own on most ad types
      edit: {
        CAMPAIGN: { name: true, endTime: true, excludeLocations: false },
        ADSET: { name: true, endTime: false, excludeLocations: false },
        AD: { name: false, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      listWithoutParent: true,
      // No editCooldownHours: Smart Bidding learns again after a new or
      // reactivated strategy, a composition or a goal change, and "budget
      // changes don't start it" (Google Ads Help, About Smart Bidding
      // learning, answer 13020501); a name or an end date doesn't either.
      // An admin can still hold edits with the ad account's cooldown.
      history: true,
      previews: [],
      // the Reach Planner is a separate API access
      reachEstimate: false,
      audiences: { read: true, lookalike: false },
      adLibrary: false,
      // amount_micros is "the average daily amount to be spent", the month
      // is capped at 30.4 times it
      budgetPacing: 'average',
      // campaign_budget.period (daily or a custom period) is immutable
      budgetTypeLocked: true,
      textLimits: {},
      preview: 'feed',
      // a removed campaign, ad group or ad can't be enabled again
      remove: { verb: 'delete', reversible: false },
      callToActions: [],
      targeting: {
        locationTypes: [],
        excludeLocations: false,
        age: false,
        ageRange: { min: 18, max: 65 },
        genders: false,
        interests: false,
        audiences: false,
      },
      declarations: [],
      notes: [
        'Postiz reads Google Ads campaigns, ad groups and ads, and can pause or turn them on, rename campaigns and ad groups, change the daily budget or the end date of a campaign, and delete them.',
        'Postiz does not create Google Ads campaigns or ads: a Search ad needs keywords, 3 to 15 headlines and 2 to 4 descriptions, more than a Postiz ad holds.',
        'Google Ads can not promote a published social post.',
        'Deleting (removing) a campaign, ad group or ad on Google Ads can not be undone.',
        'A shared budget (used by several campaigns) can only be changed in Google Ads.',
        "An end date is set on the account's clock; some campaign types only end at the end of a day (23:59:59).",
        'Conversions are the "Conversions" column of Google Ads, each counted with the window of its own conversion action.',
        'Results by country and region are for the account or one campaign; by age and gender for the account, a campaign or an ad group.',
        'The change history covers the last 30 days, a change can take up to 3 minutes to show.',
        'An account under a manager account is reached through that manager; if the access changes, select the account again.',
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
    const customer = GoogleAdsProvider.customer(account.externalId);
    const dates = GoogleAdsProvider.during(range);

    if (level === 'ADSET') {
      const parent = parentId
        ? ` AND campaign.id = ${GoogleAdsProvider.id(parentId)}`
        : '';
      const [rows, stats] = await Promise.all([
        this.search(
          accessToken,
          customer,
          `SELECT ${GoogleAdsProvider.adGroupFields} FROM ad_group WHERE ad_group.status != 'REMOVED'${parent}`
        ),
        this.search(
          accessToken,
          customer,
          `SELECT ad_group.id, campaign.bidding_strategy_type, ${GoogleAdsProvider.metricFields} FROM ad_group WHERE ${dates}${parent}`
        ),
      ]);
      const metrics = GoogleAdsProvider.metricsBy(stats, (row) =>
        String(row?.adGroup?.id || '')
      );
      return rows.map((row: any) =>
        GoogleAdsProvider.adGroupEntity(
          row,
          metrics.get(String(row?.adGroup?.id))
        )
      );
    }

    const parent = parentId
      ? ` AND ad_group.id = ${GoogleAdsProvider.id(parentId)}`
      : '';
    const [rows, stats] = await Promise.all([
      this.search(
        accessToken,
        customer,
        `SELECT ${GoogleAdsProvider.adFields} FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED'${parent}`
      ),
      this.search(
        accessToken,
        customer,
        `SELECT ad_group.id, ad_group_ad.ad.id, campaign.bidding_strategy_type, ${GoogleAdsProvider.metricFields} FROM ad_group_ad WHERE ${dates}${parent}`
      ),
    ]);
    const metrics = GoogleAdsProvider.metricsBy(stats, GoogleAdsProvider.adId);
    const assets = await this.assets(accessToken, customer, rows);

    return rows.map((row: any) =>
      GoogleAdsProvider.adEntity(
        row,
        assets,
        metrics.get(GoogleAdsProvider.adId(row))
      )
    );
  }

  // the ads that spent the most in the range, removed ones too (they may
  // have spent), with what they show
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const count = Math.floor(limit);
    if (!(count > 0)) {
      return [];
    }

    const rows = await this.search(
      accessToken,
      customer,
      `SELECT ${GoogleAdsProvider.adFields}, ${
        GoogleAdsProvider.metricFields
      } FROM ad_group_ad WHERE ${GoogleAdsProvider.during(
        range
      )} AND metrics.impressions > 0 ORDER BY metrics.cost_micros DESC LIMIT ${count}`
    );
    const assets = await this.assets(accessToken, customer, rows);

    return rows.map((row: any) =>
      GoogleAdsProvider.adEntity(
        row,
        assets,
        GoogleAdsProvider.metrics(
          [row],
          GoogleAdsProvider.biddingResults[
            row?.campaign?.biddingStrategyType || ''
          ]
        )
      )
    );
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const row = await this.row(accessToken, customer, level, id);
    if (level === 'CAMPAIGN') {
      return GoogleAdsProvider.campaignEntity(row, account);
    }
    if (level === 'ADSET') {
      return GoogleAdsProvider.adGroupEntity(row);
    }
    // without numbers, and without reading the ad's pictures
    return GoogleAdsProvider.adEntity(row, new Map());
  }

  // A switch, a name, an end date or a campaign's daily budget. Everything
  // of one change is sent in one googleAds:mutate, which applies all of it
  // or nothing.
  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ) {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const capabilities = this.capabilities();
    const label = capabilities.levels[level].toLowerCase();
    const edit = capabilities.edit[level];

    if (change.lifetimeBudget !== undefined) {
      throw new AdsProviderError(
        'Postiz changes the daily budget of a Google Ads campaign only',
        'INVALID'
      );
    }
    if (change.excludeLocations !== undefined) {
      throw new AdsProviderError(
        'Postiz does not change the locations of a Google Ads campaign, change them in Google Ads',
        'INVALID'
      );
    }
    if (change.dailyBudget !== undefined && level !== 'CAMPAIGN') {
      throw new AdsProviderError(
        `An ${label} has no budget on Google Ads, change it on its campaign`,
        'INVALID'
      );
    }
    if (change.name !== undefined && !edit.name) {
      throw new AdsProviderError(
        'An ad has no name of its own on Google Ads',
        'INVALID'
      );
    }
    if (change.name !== undefined && !String(change.name).trim()) {
      throw new AdsProviderError('The name can not be empty', 'INVALID');
    }
    if (change.endTime !== undefined && !edit.endTime) {
      throw new AdsProviderError(
        'Google Ads keeps the end date on the campaign',
        'INVALID'
      );
    }
    if (
      change.status !== undefined &&
      change.status !== 'ARCHIVED' &&
      !GoogleAdsProvider.switches[change.status]
    ) {
      throw new AdsProviderError('Invalid status', 'INVALID');
    }
    if (
      change.status === 'ARCHIVED' &&
      (change.dailyBudget !== undefined ||
        change.name !== undefined ||
        change.endTime !== undefined)
    ) {
      throw new AdsProviderError(
        'Deleting can not be combined with other changes',
        'INVALID'
      );
    }

    // read first: it has to be one of this account's
    const row = await this.row(accessToken, customer, level, id);
    const operation =
      level === 'CAMPAIGN'
        ? 'campaignOperation'
        : level === 'ADSET'
        ? 'adGroupOperation'
        : 'adGroupAdOperation';
    const resourceName =
      level === 'CAMPAIGN'
        ? `customers/${customer.id}/campaigns/${row.campaign.id}`
        : level === 'ADSET'
        ? `customers/${customer.id}/adGroups/${row.adGroup.id}`
        : `customers/${customer.id}/adGroupAds/${GoogleAdsProvider.adId(row)}`;

    // ARCHIVE is a removal on Google Ads: it can't be enabled again
    if (change.status === 'ARCHIVED') {
      await this.mutate(accessToken, customer, [
        { [operation]: { remove: resourceName } },
      ]);
      return;
    }

    const operations: any[] = [];

    if (change.dailyBudget !== undefined) {
      const budget = row.campaignBudget || {};
      if (!budget.resourceName) {
        throw new AdsProviderError(
          'This campaign has no budget to change',
          'INVALID'
        );
      }
      // a shared budget is spent by other campaigns too
      if (budget.explicitlyShared) {
        throw new AdsProviderError(
          'This campaign uses a shared budget, change it in Google Ads',
          'INVALID'
        );
      }
      if (budget.period === 'CUSTOM_PERIOD') {
        throw new AdsProviderError(
          'This campaign has a total budget, not a daily one',
          'INVALID'
        );
      }
      operations.push({
        campaignBudgetOperation: {
          update: {
            resourceName: budget.resourceName,
            amountMicros: GoogleAdsProvider.micros(change.dailyBudget),
          },
          updateMask: 'amountMicros',
        },
      });
    }

    const update: Record<string, any> = { resourceName };
    const mask: string[] = [];
    if (change.status) {
      update.status = GoogleAdsProvider.switches[change.status];
      mask.push('status');
    }
    if (change.name !== undefined) {
      update.name = change.name;
      mask.push('name');
    }
    if (change.endTime !== undefined) {
      // a masked field without a value is cleared: the campaign runs until
      // it is paused
      if (change.endTime !== null) {
        update.endDateTime = GoogleAdsProvider.local(
          change.endTime,
          account.timezoneName
        );
      }
      mask.push('endDateTime');
    }
    if (mask.length) {
      operations.push({ [operation]: { update, updateMask: mask.join(',') } });
    }

    if (!operations.length) {
      return;
    }
    await this.mutate(accessToken, customer, operations);
  }

  // Google Ads ads don't run as a page or a profile: the account itself is
  // the only identity
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const [row] = await this.search(
      accessToken,
      customer,
      'SELECT customer.id, customer.descriptive_name FROM customer'
    );
    return [
      {
        id: customer.id,
        name: row?.customer?.descriptiveName || customer.id,
        type: 'google_ads',
      },
    ];
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const search = String(query || '').trim();

    // Postiz creates no Google Ads campaign to target interests in
    // (capabilities.targeting.interests)
    if (type === 'interest') {
      return [];
    }

    if (type === 'audience') {
      const lower = search.toLowerCase();
      return (await this.userLists(accessToken, customer))
        .filter(
          (list: any) =>
            !lower ||
            String(list.name || '')
              .toLowerCase()
              .includes(lower)
        )
        .slice(0, 25)
        .map((list: any) => ({
          id: String(list.id),
          name: list.name || String(list.id),
          type: 'audience',
          description:
            GoogleAdsProvider.audienceTypes[list.type] ||
            GoogleAdsProvider.words(list.type),
        }));
    }

    if (!search) {
      return [];
    }
    const answer = await this.request(
      '/geoTargetConstants:suggest',
      accessToken,
      {
        method: 'POST',
        body: { locale: 'en', locationNames: { names: [search] } },
        login: customer.login,
      }
    );
    return (answer?.geoTargetConstantSuggestions || [])
      .map((suggestion: any) => suggestion?.geoTargetConstant)
      .filter((place: any) => place?.resourceName && place.status === 'ENABLED')
      .slice(0, 25)
      .map((place: any) => ({
        id: String(place.resourceName),
        name: GoogleAdsProvider.placeName(place),
        type: String(place.targetType || 'location')
          .toLowerCase()
          .replace(/\s+/g, '_'),
        ...(place.countryCode ? { description: place.countryCode } : {}),
      }));
  }

  async boost(): Promise<AdsCreated> {
    throw new AdsProviderError(
      'Google Ads can not promote a published social post',
      'INVALID'
    );
  }

  async createCampaign(): Promise<AdsCreated> {
    throw new AdsProviderError(
      'Postiz does not create Google Ads campaigns: a Search ad needs keywords, 3 to 15 headlines and 2 to 4 descriptions',
      'INVALID'
    );
  }

  async createAd(): Promise<AdsCreated> {
    throw new AdsProviderError(
      'Postiz does not create Google Ads ads: a Responsive Search Ad needs 3 to 15 headlines and 2 to 4 descriptions',
      'INVALID'
    );
  }

  // A campaign has no creation time on Google Ads: the change history
  // (change_event) is the only record of when it was made, for 30 days, and
  // it can show a change up to 3 minutes late. Ads have no name to be found
  // by.
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    if (level !== 'CAMPAIGN') {
      throw new AdsProviderError(
        'Ads have no name on Google Ads to be found by',
        'INVALID'
      );
    }
    const customer = GoogleAdsProvider.customer(account.externalId);
    const start = Date.parse(since);
    if (!Number.isFinite(start)) {
      throw new AdsProviderError('Invalid date', 'INVALID');
    }

    const today = GoogleAdsProvider.today(account.timezoneName);
    const oldest = GoogleAdsProvider.addDays(
      today,
      -(GoogleAdsProvider.historyDays - 1)
    );
    const from = GoogleAdsProvider.local(since, account.timezoneName).slice(
      0,
      10
    );
    if (from < oldest) {
      throw new AdsProviderError(
        'Google Ads keeps 30 days of changes, this is older',
        'INVALID'
      );
    }

    const rows = await this.search(
      accessToken,
      customer,
      `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, change_event.resource_change_operation, change_event.new_resource FROM change_event WHERE change_event.change_date_time >= '${from}' AND change_event.change_date_time <= '${GoogleAdsProvider.addDays(
        today,
        1
      )}' ORDER BY change_event.change_date_time DESC LIMIT ${
        GoogleAdsProvider.historyLimit
      }`
    );
    const created = rows
      .map((row: any) => row?.changeEvent)
      .find(
        (event: any) =>
          event?.changeResourceType === 'CAMPAIGN' &&
          event.resourceChangeOperation === 'CREATE' &&
          event.newResource?.campaign?.name === name &&
          Date.parse(
            GoogleAdsProvider.utc(event.changeDateTime, account.timezoneName) ||
              ''
          ) >= start
      );
    const campaignId = String(created?.changeResourceName || '').split('/')[3];
    if (!/^\d+$/.test(campaignId || '')) {
      return null;
    }

    const [adGroups, ads] = await Promise.all([
      this.search(
        accessToken,
        customer,
        `SELECT ad_group.id FROM ad_group WHERE campaign.id = ${campaignId}`
      ),
      this.search(
        accessToken,
        customer,
        `SELECT ad_group.id, ad_group_ad.ad.id FROM ad_group_ad WHERE campaign.id = ${campaignId}`
      ),
    ]);
    return {
      entities: [
        { level: 'CAMPAIGN', id: campaignId },
        ...adGroups.map((row: any) => ({
          level: 'ADSET' as const,
          id: String(row?.adGroup?.id),
        })),
        ...ads.map((row: any) => ({
          level: 'AD' as const,
          id: GoogleAdsProvider.adId(row),
        })),
      ],
    };
  }

  // What changed in the range, newest first, by the person (their email) or
  // the tool that did it. The API keeps 30 days of changes: an older start
  // is read from the oldest day it has.
  async history(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsHistoryEvent[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const today = GoogleAdsProvider.today(account.timezoneName);
    const oldest = GoogleAdsProvider.addDays(
      today,
      -(GoogleAdsProvider.historyDays - 1)
    );
    const requested = GoogleAdsProvider.date(range.from);
    const to = GoogleAdsProvider.date(range.to);
    const from = requested > oldest ? requested : oldest;
    if (to < from) {
      return [];
    }

    const rows = await this.search(
      accessToken,
      customer,
      `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, change_event.resource_change_operation, change_event.changed_fields, change_event.old_resource, change_event.new_resource, change_event.user_email, change_event.client_type, change_event.campaign, change_event.ad_group FROM change_event WHERE change_event.change_date_time >= '${from}' AND change_event.change_date_time < '${GoogleAdsProvider.addDays(
        to,
        1
      )}' ORDER BY change_event.change_date_time DESC LIMIT ${
        GoogleAdsProvider.historyLimit
      }`
    );
    const events = rows
      .map((row: any) => row?.changeEvent)
      .filter(
        (event: any) =>
          event && GoogleAdsProvider.historyTypes[event.changeResourceType]
      );
    if (!events.length) {
      return [];
    }

    // the names, and which campaigns a budget belongs to (a budget change
    // may not say its campaign)
    const adGroupIds = [
      ...new Set<string>(
        events
          .map((event: any) => String(event.adGroup || '').split('/')[3])
          .filter((id: string) => /^\d+$/.test(id || ''))
      ),
    ];
    const [campaigns, adGroups] = await Promise.all([
      this.search(
        accessToken,
        customer,
        'SELECT campaign.id, campaign.name, campaign.campaign_budget FROM campaign'
      ),
      this.inChunks(adGroupIds, (chunk) =>
        this.search(
          accessToken,
          customer,
          `SELECT ad_group.id, ad_group.name FROM ad_group WHERE ad_group.id IN (${chunk.join(
            ', '
          )})`
        )
      ),
    ]);
    const names = new Map<string, string>();
    const budgets = new Map<string, string[]>();
    for (const row of campaigns) {
      const id = String(row?.campaign?.id || '');
      names.set(`CAMPAIGN:${id}`, row?.campaign?.name);
      const budget = String(row?.campaign?.campaignBudget || '');
      if (budget) {
        budgets.set(budget, [...(budgets.get(budget) || []), id]);
      }
    }
    for (const row of adGroups) {
      names.set(`ADSET:${row?.adGroup?.id}`, row?.adGroup?.name);
    }

    return events.flatMap((event: any) =>
      GoogleAdsProvider.historyEvents(event, account, names, budgets)
    );
  }

  // one change_event as lines of history: one per field that matters
  // (status, name, budget, dates) with its old and new value, or one line
  // for everything else
  static historyEvents(
    event: any,
    account: AdsAccountReference,
    names: Map<string, string>,
    budgets: Map<string, string[]>
  ): AdsHistoryEvent[] {
    const type = GoogleAdsProvider.historyTypes[event.changeResourceType];
    const time = GoogleAdsProvider.utc(
      event.changeDateTime,
      account.timezoneName
    );
    if (!type || !time) {
      return [];
    }

    const campaignId = String(event.campaign || '').split('/')[3];
    const adGroupId = String(event.adGroup || '').split('/')[3];
    const resource = String(event.changeResourceName || '');
    const entityIds =
      type.level === 'CAMPAIGN'
        ? /^\d+$/.test(campaignId || '')
          ? [campaignId]
          : event.changeResourceType === 'CAMPAIGN_BUDGET'
          ? budgets.get(resource) || []
          : []
        : type.level === 'ADSET'
        ? /^\d+$/.test(adGroupId || '')
          ? [adGroupId]
          : []
        : event.changeResourceType === 'AD_GROUP_AD'
        ? [resource.split('/')[3]].filter((id) => /^\d+~\d+$/.test(id || ''))
        : /^\d+$/.test(adGroupId || '') &&
          /^\d+$/.test(resource.split('/')[3] || '')
        ? [`${adGroupId}~${resource.split('/')[3]}`]
        : [];

    const actor: string | undefined =
      event.userEmail ||
      GoogleAdsProvider.clients[event.clientType] ||
      GoogleAdsProvider.words(event.clientType);
    const before = type.key ? event.oldResource?.[type.key] || {} : {};
    const after = type.key ? event.newResource?.[type.key] || {} : {};

    // changed_fields is a field mask: "status,name" in JSON (the
    // { paths: [...] } form is read too)
    const mask = event.changedFields;
    const paths: string =
      typeof mask === 'string' ? mask : (mask?.paths || []).join(',');
    const fields = paths
      .split(',')
      .map((field) =>
        field.trim().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())
      )
      .filter(Boolean);
    const shown = (field: string, value: any) => {
      if (value === undefined || value === null || value === '') {
        return undefined;
      }
      if (field === 'amountMicros' || field === 'totalAmountMicros') {
        const money = GoogleAdsProvider.money(value, account.currency);
        return money ? `${money.amount} ${money.currency}` : undefined;
      }
      if (field === 'status') {
        return GoogleAdsProvider.words(String(value));
      }
      return String(value);
    };

    const lines: Array<Pick<AdsHistoryEvent, 'event' | 'from' | 'to'>> =
      event.resourceChangeOperation === 'CREATE'
        ? [{ event: `${type.subject} created` }]
        : event.resourceChangeOperation === 'REMOVE'
        ? [{ event: `${type.subject} removed` }]
        : [
            ...fields
              .filter(
                (field) => type.key && GoogleAdsProvider.historyFields[field]
              )
              .map((field) => ({
                event:
                  type.key === 'campaignBudget' && field === 'status'
                    ? 'Budget status changed'
                    : GoogleAdsProvider.historyFields[field],
                from: shown(field, before[field]),
                to: shown(field, after[field]),
              })),
            ...(fields.some(
              (field) => !type.key || !GoogleAdsProvider.historyFields[field]
            ) || !fields.length
              ? [{ event: `${type.subject} updated` }]
              : []),
          ];

    return entityIds.flatMap((entityId) =>
      lines.map((line) => ({
        time,
        level: type.level,
        entityId,
        ...(type.level !== 'AD' && names.get(`${type.level}:${entityId}`)
          ? { entityName: names.get(`${type.level}:${entityId}`) }
          : {}),
        ...line,
        ...(actor ? { actor } : {}),
      }))
    );
  }

  // remarketing lists, customer lists and combined lists of the account,
  // their size as Google estimates it for Search or Display
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    return (await this.userLists(accessToken, customer)).map((list: any) => {
      const size = Math.max(
        Number(list.sizeForSearch) || 0,
        Number(list.sizeForDisplay) || 0
      );
      return {
        id: String(list.id),
        name: list.name || String(list.id),
        type:
          GoogleAdsProvider.audienceTypes[list.type] ||
          String(list.type || 'saved').toLowerCase(),
        ...(size ? { size } : {}),
        // "Only open user lists can accumulate more users and can be
        // targeted to"
        ready: list.membershipStatus === 'OPEN',
      };
    });
  }

  // the account's enabled conversion actions, by the category Google keeps
  // for each
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const customer = GoogleAdsProvider.customer(account.externalId);
    const rows = await this.search(
      accessToken,
      customer,
      "SELECT conversion_action.id, conversion_action.name, conversion_action.category, conversion_action.origin FROM conversion_action WHERE conversion_action.status = 'ENABLED'"
    );
    return rows
      .map((row: any) => row?.conversionAction)
      .filter((action: any) => action?.id)
      .map((action: any) => ({
        id: String(action.id),
        name: action.name || String(action.id),
        type:
          GoogleAdsProvider.conversionTypes[action.category] || 'CONVERSION',
        ...(action.origin
          ? { source: GoogleAdsProvider.words(action.origin) }
          : {}),
      }));
  }

  // the results of one account split by device, network, location, age or
  // gender. Locations are reported for the account or a campaign, age and
  // gender for the account, a campaign or an ad group (the views they come
  // from don't reach further down).
  private async breakdown(
    accessToken: string,
    customer: { id: string; login?: string },
    options: AdsResultsOptions,
    dates: string
  ): Promise<NonNullable<AdsResults['breakdown']>> {
    const by = options.breakdown!;
    const scope = GoogleAdsProvider.scope(options);
    const filter = scope.where ? ` AND ${scope.where}` : '';

    let query: string;
    let key: (row: any) => string;
    if (by === 'DEVICE' || by === 'PLATFORM') {
      query = `SELECT ${
        by === 'DEVICE' ? 'segments.device' : 'segments.ad_network_type'
      }, ${GoogleAdsProvider.metricFields} FROM ${
        scope.resource
      } WHERE ${dates}${filter}`;
      key = (row) =>
        String(
          (by === 'DEVICE'
            ? row?.segments?.device
            : row?.segments?.adNetworkType) || 'UNKNOWN'
        );
    } else if (by === 'COUNTRY' || by === 'REGION') {
      if (options.level && options.level !== 'CAMPAIGN') {
        throw new AdsProviderError(
          'Google Ads splits results by location for the whole account or one campaign',
          'INVALID'
        );
      }
      query = `SELECT ${
        by === 'COUNTRY'
          ? 'user_location_view.country_criterion_id'
          : 'segments.geo_target_region'
      }, ${
        GoogleAdsProvider.metricFields
      } FROM user_location_view WHERE ${dates}${filter}`;
      key = (row) =>
        by === 'COUNTRY'
          ? row?.userLocationView?.countryCriterionId
            ? `geoTargetConstants/${row.userLocationView.countryCriterionId}`
            : 'UNKNOWN'
          : String(row?.segments?.geoTargetRegion || 'UNKNOWN');
    } else if (by === 'AGE' || by === 'GENDER') {
      if (options.level === 'AD') {
        throw new AdsProviderError(
          'Google Ads splits results by age and gender for ad groups, not single ads',
          'INVALID'
        );
      }
      query = `SELECT ${
        by === 'AGE'
          ? 'ad_group_criterion.age_range.type'
          : 'ad_group_criterion.gender.type'
      }, ${GoogleAdsProvider.metricFields} FROM ${
        by === 'AGE' ? 'age_range_view' : 'gender_view'
      } WHERE ${dates}${filter}`;
      key = (row) =>
        String(
          (by === 'AGE'
            ? row?.adGroupCriterion?.ageRange?.type
            : row?.adGroupCriterion?.gender?.type) || 'UNKNOWN'
        );
    } else {
      throw new AdsProviderError(
        'Google Ads can not split results this way',
        'INVALID'
      );
    }

    const rows = await this.search(accessToken, customer, query);
    const groups = new Map<string, any[]>();
    for (const row of rows) {
      const id = key(row);
      groups.set(id, [...(groups.get(id) || []), row]);
    }

    const places =
      by === 'COUNTRY' || by === 'REGION'
        ? await this.places(accessToken, customer, [...groups.keys()])
        : new Map<string, string>();

    return {
      by,
      rows: [...groups]
        .map(([id, list]) => ({
          key: id,
          label:
            places.get(id) ||
            GoogleAdsProvider.breakdownLabels[id] ||
            GoogleAdsProvider.words(id) ||
            id,
          ...GoogleAdsProvider.metrics(list),
        }))
        .sort((a, b) => b.spend - a.spend),
    };
  }

  // the names of geo target constants (geoTargetConstants/2840: United
  // States)
  private async places(
    accessToken: string,
    customer: { id: string; login?: string },
    resourceNames: string[]
  ) {
    const labels = new Map<string, string>();
    const valid = resourceNames.filter((name) =>
      /^geoTargetConstants\/\d+$/.test(name)
    );
    const rows = await this.inChunks(valid, (chunk) =>
      this.search(
        accessToken,
        customer,
        `SELECT geo_target_constant.resource_name, geo_target_constant.name, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.resource_name IN (${chunk
          .map((name) => `'${name}'`)
          .join(', ')})`
      )
    );
    for (const row of rows) {
      const place = row?.geoTargetConstant;
      if (place?.resourceName) {
        labels.set(place.resourceName, GoogleAdsProvider.placeName(place));
      }
    }
    return labels;
  }

  // the pictures and videos of a list of ads, one query for all of them; an
  // ad whose assets can't be read is shown without a picture
  private async assets(
    accessToken: string,
    customer: { id: string; login?: string },
    rows: any[]
  ) {
    const assets = new Map<string, any>();
    const names = [
      ...new Set(
        rows.flatMap((row) => GoogleAdsProvider.adAssets(row?.adGroupAd?.ad))
      ),
    ];
    try {
      const found = await this.inChunks(names, (chunk) =>
        this.search(
          accessToken,
          customer,
          `SELECT asset.resource_name, asset.image_asset.full_size.url, asset.youtube_video_asset.youtube_video_id FROM asset WHERE asset.resource_name IN (${chunk
            .map((name) => `'${name}'`)
            .join(', ')})`
        )
      );
      for (const row of found) {
        if (row?.asset?.resourceName) {
          assets.set(row.asset.resourceName, row.asset);
        }
      }
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
    }
    return assets;
  }

  // the account's audience lists, shares that were turned off left out
  private async userLists(
    accessToken: string,
    customer: { id: string; login?: string }
  ) {
    const rows = await this.search(
      accessToken,
      customer,
      'SELECT user_list.id, user_list.name, user_list.type, user_list.size_for_search, user_list.size_for_display, user_list.membership_status, user_list.account_user_list_status FROM user_list'
    );
    return rows
      .map((row: any) => row?.userList)
      .filter(
        (list: any) => list?.id && list.accountUserListStatus !== 'DISABLED'
      );
  }

  // a campaign, ad group or ad of the account as Google returns it, removed
  // ones too
  private async row(
    accessToken: string,
    customer: { id: string; login?: string },
    level: AdsLevel,
    id: string
  ) {
    let query: string;
    if (level === 'CAMPAIGN') {
      query = `SELECT ${
        GoogleAdsProvider.campaignFields
      } FROM campaign WHERE campaign.id = ${GoogleAdsProvider.id(id)}`;
    } else if (level === 'ADSET') {
      query = `SELECT ${
        GoogleAdsProvider.adGroupFields
      } FROM ad_group WHERE ad_group.id = ${GoogleAdsProvider.id(id)}`;
    } else {
      const { adGroupId, adId } = GoogleAdsProvider.adKey(id);
      query = `SELECT ${GoogleAdsProvider.adFields} FROM ad_group_ad WHERE ad_group.id = ${adGroupId} AND ad_group_ad.ad.id = ${adId}`;
    }

    // a query only ever reads the account in its path: what isn't found is
    // not part of it
    const [row] = await this.search(accessToken, customer, query);
    if (!row) {
      throw new AdsProviderError(
        'This is not part of the ad account',
        'INVALID'
      );
    }
    return row;
  }

  private async inChunks(
    values: string[],
    read: (chunk: string[]) => Promise<any[]>
  ) {
    const rows: any[] = [];
    for (let i = 0; i < values.length; i += GoogleAdsProvider.idsPerQuery) {
      rows.push(
        ...(await read(values.slice(i, i + GoogleAdsProvider.idsPerQuery)))
      );
    }
    return rows;
  }

  // a GAQL query, every row at once: searchStream answers with a JSON array
  // of batches
  private async search(
    accessToken: string,
    customer: { id: string; login?: string },
    query: string
  ): Promise<any[]> {
    const body = await this.request(
      `/customers/${customer.id}/googleAds:searchStream`,
      accessToken,
      { method: 'POST', body: { query }, login: customer.login }
    );
    return (Array.isArray(body) ? body : [body]).flatMap(
      (batch: any) => batch?.results || []
    );
  }

  private async mutate(
    accessToken: string,
    customer: { id: string; login?: string },
    operations: any[]
  ) {
    return this.request(
      `/customers/${customer.id}/googleAds:mutate`,
      accessToken,
      {
        method: 'POST',
        body: { mutateOperations: operations },
        login: customer.login,
      }
    );
  }

  // the login behind a token, from the OpenID userinfo endpoint
  private async details(
    token: any,
    refreshToken: string
  ): Promise<AdsAuthDetails> {
    let response: Response;
    try {
      response = await fetch(GoogleAdsProvider.userInfo, {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(GoogleAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'Google did not answer, please try again',
        'OTHER',
        true
      );
    }

    const me = await response.json().catch(() => ({}));
    if (response.status === 401) {
      throw new AdsTokenError('Invalid token');
    }
    if (!response.ok || !me?.sub) {
      throw new AdsProviderError(
        'Google did not say who connected, please try again',
        'OTHER'
      );
    }

    return {
      id: String(me.sub),
      name: me.name || me.email || String(me.sub),
      picture: me.picture || '',
      accessToken: token.access_token,
      // a refresh doesn't return a new refresh token, the old one is kept
      refreshToken: token.refresh_token || refreshToken,
      expiresIn: Number(token.expires_in) || 60 * 60,
      // space separated
      scopes: String(token.scope || '')
        .split(/\s+/)
        .filter(Boolean),
    };
  }

  private async token(params: Record<string, string>) {
    let response: Response;
    try {
      response = await fetch(GoogleAdsProvider.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: GoogleAdsProvider.clientId(),
          client_secret: GoogleAdsProvider.clientSecret(),
          ...params,
        }),
        signal: AbortSignal.timeout(GoogleAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'Google did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok && body?.access_token) {
      return body;
    }

    // invalid_grant on a refresh: the refresh token was revoked or expired
    // (a password change, six months unused, or an app still in testing),
    // the connection has to be made again
    if (body?.error === 'invalid_grant') {
      if (params.grant_type === 'refresh_token') {
        throw new AdsTokenError(
          body.error_description || 'Invalid refresh token'
        );
      }
      throw new AdsProviderError(
        'The connection expired, please connect again',
        'INVALID'
      );
    }
    if (['invalid_client', 'unauthorized_client'].includes(body?.error)) {
      throw new AdsProviderError(
        "Google refused this Postiz instance's Google Ads app (GOOGLE_ADS_CLIENT_ID / GOOGLE_ADS_CLIENT_SECRET)",
        'PERMISSION'
      );
    }
    throw new AdsProviderError(
      body?.error_description || 'Google refused the connection',
      'OTHER'
    );
  }

  private async request(
    path: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST';
      body?: any;
      // the manager account an account is reached through
      login?: string;
    } = {}
  ) {
    let response: Response;
    try {
      response = await fetch(`${GoogleAdsProvider.api}${path}`, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'developer-token': GoogleAdsProvider.developerToken(),
          ...(options.login ? { 'login-customer-id': options.login } : {}),
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        signal: AbortSignal.timeout(GoogleAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'Google Ads did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => ({}));
    // a searchStream that fails part way answers with the error as the
    // last item of its array
    const failure = Array.isArray(body)
      ? body.find((item: any) => item?.error)?.error
      : body?.error;
    if (response.ok && !failure) {
      return body;
    }
    throw GoogleAdsProvider.error(response.status, failure);
  }
}
