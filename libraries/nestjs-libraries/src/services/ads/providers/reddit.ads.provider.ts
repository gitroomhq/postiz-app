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
  AdsHistoryEvent,
  AdsIdentity,
  AdsLevel,
  AdsMetrics,
  AdsMoney,
  AdsProvider,
  AdsProviderAbstract,
  AdsProviderError,
  AdsProviderErrorCode,
  AdsReachEstimate,
  AdsResults,
  AdsResultsOptions,
  AdsSchedule,
  AdsTargeting,
  AdsTargetingOption,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// Reddit's Ads API v3 (https://ads-api.reddit.com/docs/v3, the OpenAPI is
// https://ads-api.reddit.com/api/v3/openapi.json). It has its own app,
// REDDIT_ADS_CLIENT_ID / REDDIT_ADS_CLIENT_SECRET: a developer application of
// the Reddit business with the redirect URI <FRONTEND_URL>/ads/connect/reddit.
// Reddit says the Ads API is open to every developer, without an approval.
// v3 is Stable until the end of Q3 2027, its requests answer 410 Gone after
// that (the Versioning guide); v4 is in Preview.
// Reddit allows about 1 request per second
@AdsProvider({ provider: 'reddit', maxConcurrentJob: 2, perSecond: 1 })
export class RedditAdsProvider extends AdsProviderAbstract {
  identifier = 'reddit';
  name = 'Reddit';

  static readonly api = 'https://ads-api.reddit.com/api/v3';
  static readonly origin = 'https://ads-api.reddit.com';
  static readonly timeout = 30_000;
  // Reddit throttles generic user agents and asks for
  // <platform>:<app id>:<version> (by /u/<username>); the website stands in
  // for the username so no person is named
  static readonly userAgent = 'server:postiz-ads:v1.0 (+https://postiz.com)';
  // adsread shows the ad accounts and their results, adsedit changes them;
  // adsconversions (sending events) and adsdatadeletion are not needed
  static readonly requiredScopes = ['adsread'];
  static readonly scopes = ['adsread', 'adsedit'];
  // following next_url stops there, a login with more is very unusual
  static readonly maxPages = 100;
  // the OpenAPI allows 1000 a page, lists answer 100 at most in practice
  static readonly pageSize = '100';
  // ids filters take a comma separated list (200 at most for campaigns)
  static readonly idsPerRequest = 100;
  // the posts of a list of ads are read this many together, and only for a
  // list this long when it has no parent (each one is a request)
  static readonly creativesAtOnce = 10;
  static readonly creativesWithoutParent = 50;
  // a post made for an ad is created by a job Reddit runs (it downloads the
  // media itself); this many checks this far apart, about 3 minutes
  static readonly postChecks = 36;
  static readonly postInterval = 5_000;
  // a Pixel event fired in this many days counts as active
  static readonly firedDays = 7;
  // money is in micro units of the ad account's currency
  static readonly micro = 1_000_000;
  static readonly hour = 3_600_000;
  static readonly day = 86_400_000;
  // Reddit keeps 24 months of results ("Delivery data goes back by 24
  // months", Get A Report); a few days less, a report asks one day more on
  // each side
  static readonly maxDaysBack = 720;

  // what every report asks for. Spend comes in micros; ctr, cpc and cpm are
  // worked out from the totals so they read like the other networks'. The
  // conversions come as click-through (_CLICKS) and view-through (_VIEWS)
  // counts, each in the ad account's attribution window.
  static readonly reportFields = [
    'SPEND',
    'IMPRESSIONS',
    'CLICKS',
    'REACH',
    'FREQUENCY',
    'VIDEO_WATCHED_3_SECONDS',
    'CONVERSION_PURCHASE_CLICKS',
    'CONVERSION_PURCHASE_VIEWS',
    'CONVERSION_PURCHASE_TOTAL_VALUE',
    'CONVERSION_ADD_TO_CART_CLICKS',
    'CONVERSION_ADD_TO_CART_VIEWS',
    'CONVERSION_LEAD_CLICKS',
    'CONVERSION_LEAD_VIEWS',
    'CONVERSION_SIGN_UP_CLICKS',
    'CONVERSION_SIGN_UP_VIEWS',
    'CONVERSION_PAGE_VISIT_CLICKS',
    'CONVERSION_PAGE_VISIT_VIEWS',
  ];

  // the Pixel events reported, by the start of their report columns
  static readonly actions: Array<{ type: AdsActionType; column: string }> = [
    { type: 'PURCHASE', column: 'conversion_purchase' },
    { type: 'ADD_TO_CART', column: 'conversion_add_to_cart' },
    { type: 'LEAD', column: 'conversion_lead' },
    { type: 'REGISTRATION', column: 'conversion_sign_up' },
    { type: 'LANDING_PAGE_VIEW', column: 'conversion_page_visit' },
  ];

  // what a campaign, ad group or ad counts as its result, by objective. A
  // video views campaign optimizes for 6-second views and reports have no
  // such column (3, 5 and 10 seconds only): it gets no result.
  static readonly objectiveResults: Record<
    string,
    { type: AdsMetrics['resultType']; columns: string[] }
  > = {
    IMPRESSIONS: { type: 'IMPRESSION', columns: ['impressions'] },
    CLICKS: { type: 'LINK_CLICK', columns: ['clicks'] },
  };

  // what a conversion campaign counts as its result: the Pixel event its ad
  // groups optimize for, after a click or a view
  static readonly eventResults: Record<
    string,
    { type: AdsMetrics['resultType']; columns: string[] }
  > = {
    PURCHASE: {
      type: 'PURCHASE',
      columns: ['conversion_purchase_clicks', 'conversion_purchase_views'],
    },
    ADD_TO_CART: {
      type: 'ADD_TO_CART',
      columns: [
        'conversion_add_to_cart_clicks',
        'conversion_add_to_cart_views',
      ],
    },
    LEAD: {
      type: 'LEAD',
      columns: ['conversion_lead_clicks', 'conversion_lead_views'],
    },
    SIGN_UP: {
      type: 'REGISTRATION',
      columns: ['conversion_sign_up_clicks', 'conversion_sign_up_views'],
    },
  };

  static readonly conversionObjectives = [
    'CONVERSIONS',
    'SALES',
    'CATALOG_SALES',
    'LEAD_GENERATION',
  ];

  // Reddit documents no error code for a refusal by its ad policy, its
  // message names it
  static readonly policyWords =
    /polic|prohibit|not allowed|restricted content/i;

  // the Pixel events a campaign can optimize for, with the column of
  // last_fired_at that says when the Pixel last sent it
  static readonly pixelEvents: Array<{
    event: string;
    type: AdsActionType;
    label: string;
    fired: string;
  }> = [
    {
      event: 'PURCHASE',
      type: 'PURCHASE',
      label: 'Purchase',
      fired: 'purchase',
    },
    {
      event: 'ADD_TO_CART',
      type: 'ADD_TO_CART',
      label: 'Add to cart',
      fired: 'add_to_cart',
    },
    { event: 'LEAD', type: 'LEAD', label: 'Lead', fired: 'lead' },
    {
      event: 'SIGN_UP',
      type: 'REGISTRATION',
      label: 'Sign up',
      fired: 'sign_up',
    },
  ];

  // The objective, the bid type and what the ad group optimizes for, per
  // goal (the Campaign Objective Matrix guide). Every ad group bids BIDLESS
  // ("Lowest cost", no bid_value): the other strategies need a bid amount,
  // and Postiz never makes one up. Leads and sales optimize for the Pixel
  // event chosen (events), view through conversions counted 7 days after a
  // click and 1 after a view as the matrix asks for conversion event goals.
  // The legacy objective names are used, Reddit keeps supporting them and the
  // new ones (BRAND_AWARENESS, SALES) need account access checks.
  // estimate: the weekly outcome of the delivery estimate for the goal.
  static readonly goals: Partial<
    Record<
      AdsGoal,
      {
        objective: string;
        bidType: string;
        optimization?: string;
        events?: string[];
        estimate: string;
      }
    >
  > = {
    AWARENESS: {
      objective: 'IMPRESSIONS',
      bidType: 'CPM',
      estimate: 'impressions',
    },
    TRAFFIC: { objective: 'CLICKS', bidType: 'CPC', estimate: 'clicks' },
    // only video ads serve in a video views campaign
    VIDEO_VIEWS: {
      objective: 'VIDEO_VIEWABLE_IMPRESSIONS',
      bidType: 'CPV6',
      optimization: 'VIDEO_VIEW_6S',
      estimate: 'video_views',
    },
    // the lead generation objective with a Pixel event (Reddit's own lead
    // forms ended on September 30, 2026)
    LEADS: {
      objective: 'LEAD_GENERATION',
      bidType: 'CPM',
      events: ['LEAD', 'SIGN_UP'],
      estimate: 'conversions',
    },
    SALES: {
      objective: 'CONVERSIONS',
      bidType: 'CPM',
      events: ['PURCHASE', 'ADD_TO_CART'],
      estimate: 'conversions',
    },
  };

  // objectives as Ads Manager names them (Campaign Objective Migration), and
  // the goal each one maps to
  static readonly objectives: Record<
    string,
    { label: string; goal?: AdsGoal }
  > = {
    IMPRESSIONS: { label: 'Brand awareness and reach', goal: 'AWARENESS' },
    BRAND_AWARENESS: {
      label: 'Brand awareness and consideration',
      goal: 'AWARENESS',
    },
    VIDEO_VIEWABLE_IMPRESSIONS: { label: 'Video views', goal: 'VIDEO_VIEWS' },
    CLICKS: { label: 'Traffic', goal: 'TRAFFIC' },
    CONVERSIONS: { label: 'Conversions', goal: 'SALES' },
    SALES: { label: 'Sales', goal: 'SALES' },
    CATALOG_SALES: { label: 'Catalog sales', goal: 'SALES' },
    LEAD_GENERATION: { label: 'Lead generation', goal: 'LEADS' },
    APP_INSTALLS: { label: 'App installs' },
  };

  // effective_status of campaigns, ad groups and ads (it counts the parents,
  // the review, the billing and the schedule; configured_status is the
  // advertiser's own switch). Reddit adds values without a new version, an
  // unknown one is kept as it is and shown as an issue.
  static readonly entityStatuses: Record<string, AdsEntityStatus> = {
    ACTIVE: 'ACTIVE',
    PAUSED: 'PAUSED',
    CAMPAIGN_PAUSED: 'PAUSED',
    AD_GROUP_PAUSED: 'PAUSED',
    // not running anymore, but not archived either
    COMPLETED: 'PAUSED',
    PENDING_APPROVAL: 'IN_REVIEW',
    PROCESSING: 'IN_REVIEW',
    REJECTED: 'REJECTED',
    PENDING_BILLING_INFO: 'ISSUES',
    PENDING_ID_VERIFICATION: 'ISSUES',
    INVALID_DATA_SOURCE: 'ISSUES',
    MISSING_PERMISSIONS: 'ISSUES',
    ARCHIVED: 'ARCHIVED',
    DELETED: 'ARCHIVED',
  };

  static readonly deliveryStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    ACTIVE: { state: 'ACTIVE' },
    PAUSED: { state: 'OFF' },
    CAMPAIGN_PAUSED: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    AD_GROUP_PAUSED: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    COMPLETED: { state: 'COMPLETED', reason: 'ENDED' },
    PENDING_APPROVAL: { state: 'IN_REVIEW' },
    PROCESSING: { state: 'IN_REVIEW' },
    REJECTED: { state: 'REJECTED', reason: 'POLICY' },
    PENDING_BILLING_INFO: { state: 'NOT_DELIVERING', reason: 'BILLING' },
    PENDING_ID_VERIFICATION: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    MISSING_PERMISSIONS: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    // the Pixel or data source of the ad group can't be used
    INVALID_DATA_SOURCE: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    ARCHIVED: { state: 'ARCHIVED' },
    DELETED: { state: 'DELETED' },
  };

  // admin_approval of an ad account, only Reddit changes it
  static readonly accountStatuses: Record<string, AdsAccountStatus> = {
    VALID: 'ACTIVE',
    TRUSTED: 'ACTIVE',
    ADMIN: 'ACTIVE',
    PENDING: 'IN_REVIEW',
    NEEDS_ID_VERIFICATION: 'IN_REVIEW',
    SUSPICIOUS: 'IN_REVIEW',
    SUSPENDED: 'DISABLED',
    BANNED: 'DISABLED',
  };

  // the buttons of a post (components_enums_call_to_action); "Remind Me" is
  // for reminder ads only and "None" means no button
  static readonly callToActions = [
    'Learn More',
    'Shop Now',
    'Sign Up',
    'Apply Now',
    'Contact Us',
    'Download',
    'Get a Quote',
    'Get Showtimes',
    'Install',
    'Order Now',
    'Play Now',
    'Pre-order Now',
    'See Menu',
    'View More',
    'Watch Now',
    'Book Now',
    'Buy Tickets',
    'Get Directions',
    'Listen Now',
    'Read More',
    'Subscribe',
    'Visit Store',
    'Donate Now',
  ];

  static readonly levelPaths: Record<AdsLevel, string> = {
    CAMPAIGN: 'campaigns',
    ADSET: 'ad_groups',
    AD: 'ads',
  };

  // the entity names of a report filter ("campaign:id==123")
  static readonly filterEntities: Record<AdsLevel, string> = {
    CAMPAIGN: 'campaign',
    ADSET: 'ad_group',
    AD: 'ad',
  };

  // the report breakdown of a level and the column of its rows
  static readonly reportKeys: Record<
    AdsLevel,
    { breakdown: string; column: string }
  > = {
    CAMPAIGN: { breakdown: 'CAMPAIGN_ID', column: 'campaign_id' },
    ADSET: { breakdown: 'AD_GROUP_ID', column: 'ad_group_id' },
    AD: { breakdown: 'AD_ID', column: 'ad_id' },
  };

  // Reddit's report breakdowns for the interface's (there is no AGE and no
  // PLATFORM breakdown); DEVICE is the operating system, a region comes with
  // its country
  static readonly breakdowns: Partial<
    Record<AdsBreakdown, { fields: string[]; columns: string[] }>
  > = {
    GENDER: { fields: ['GENDER'], columns: ['gender'] },
    COUNTRY: { fields: ['COUNTRY'], columns: ['country'] },
    REGION: { fields: ['COUNTRY', 'REGION'], columns: ['country', 'region'] },
    PLACEMENT: { fields: ['PLACEMENT'], columns: ['placement'] },
    DEVICE: { fields: ['OS_TYPE'], columns: ['os_type'] },
  };

  static readonly breakdownWords: Record<string, string> = {
    MALE: 'Male',
    FEMALE: 'Female',
    FEED: 'Feed',
    COMMENTS_PAGE: 'Conversation pages',
    ANDROID: 'Android',
    IOS: 'iOS',
    MACOS: 'macOS',
    WINDOWS: 'Windows',
  };

  // the attribution windows of an ad account; Ads Manager offers 1, 7 and
  // 28 days, so MONTH is read as 28
  static readonly windowDays: Record<string, number> = {
    DAY: 1,
    WEEK: 7,
    MONTH: 28,
  };

  // custom audience types, in the words of the interface
  static readonly audienceTypes: Record<string, string> = {
    CUSTOMER_LIST: 'customer_list',
    PIXEL_RETARGETING: 'website',
    ENGAGEMENT_RETARGETING: 'engagement',
    LOOKALIKE: 'lookalike',
    IN_MARKET: 'in_market',
    THIRD_PARTY: 'third_party',
  };

  // a custom audience that can be targeted
  static readonly readyAudiences = ['VALID', 'SUCCESSFUL'];

  // the kinds of location ids searchTargeting gives (<kind>:<Reddit id>)
  static readonly locationKinds = [
    'country',
    'region',
    'metro',
    'city',
    'postal_code',
  ];

  // the entity types of the history and the level each one is
  static readonly historyLevels: Record<string, AdsLevel> = {
    CAMPAIGN: 'CAMPAIGN',
    AD_GROUP: 'ADSET',
    AD: 'AD',
  };

  static readonly historyFields: Record<string, string> = {
    configured_status: 'Status',
    goal_value: 'Budget',
    spend_cap: 'Spend cap',
    bid_value: 'Bid',
    start_time: 'Start time',
    end_time: 'End time',
    name: 'Name',
    targeting: 'Targeting',
  };

  // fields of the history that hold an amount in micros
  static readonly moneyFields = ['goal_value', 'spend_cap', 'bid_value'];

  static readonly specialAdCategories = ['NONE', 'HOUSING_EMPLOYMENT_CREDIT'];

  static clientId() {
    return process.env.REDDIT_ADS_CLIENT_ID || '';
  }

  static clientSecret() {
    return process.env.REDDIT_ADS_CLIENT_SECRET || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/reddit`;
  }

  static list(value: any): any[] {
    return Array.isArray(value) ? value : [];
  }

  static money(
    micros: number | string | null | undefined,
    currency: string
  ): AdsMoney | undefined {
    const amount = Number(micros);
    if (!micros || !Number.isFinite(amount) || amount <= 0) {
      return undefined;
    }
    return { amount: amount / RedditAdsProvider.micro, currency };
  }

  // in micro units, the opposite of money()
  static micros(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AdsProviderError('The budget must be more than 0', 'INVALID');
    }
    return Math.round(amount * RedditAdsProvider.micro);
  }

  // rows of a report added up. Reach and frequency count people, they can't
  // be added up: they are kept only when there is one row. Purchase values
  // come in hundredths of the currency (the report's "Divide by 100"). The
  // result is what the row's campaign, ad group or ad counts as one.
  static metrics(
    rows: any[],
    attribution?: AdsAttribution,
    result?: { type: AdsMetrics['resultType']; columns: string[] }
  ): AdsMetrics {
    const total = (column: string) =>
      rows.reduce((sum, row) => {
        const value = Number(row?.[column]);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);
    const has = (column: string) =>
      rows.some((row) => row?.[column] !== null && row?.[column] !== undefined);

    const spend = total('spend') / RedditAdsProvider.micro;
    const impressions = total('impressions');
    const clicks = total('clicks');
    const single = rows.length === 1 ? rows[0] : undefined;
    const reach =
      single && has('reach') ? Number(single.reach) || 0 : undefined;
    const frequency =
      single && has('frequency') ? Number(single.frequency) || 0 : undefined;
    const value = total('conversion_purchase_total_value') / 100;

    const actions: AdsActionCount[] = [];
    for (const action of RedditAdsProvider.actions) {
      const count =
        total(`${action.column}_clicks`) + total(`${action.column}_views`);
      if (count > 0) {
        actions.push({
          type: action.type,
          count,
          ...(action.type === 'PURCHASE' && value > 0 ? { value } : {}),
        });
      }
    }
    const videoViews = has('video_watched_3_seconds')
      ? total('video_watched_3_seconds')
      : undefined;
    if (videoViews) {
      actions.push({ type: 'VIDEO_VIEW', count: videoViews });
    }
    const results = result
      ? result.columns.reduce((sum, column) => sum + total(column), 0)
      : undefined;

    return {
      spend,
      impressions,
      clicks,
      ...(reach !== undefined ? { reach } : {}),
      ...(frequency !== undefined ? { frequency } : {}),
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
      ...(videoViews !== undefined ? { videoViews } : {}),
      ...(actions.length ? { actions } : {}),
      ...(result
        ? {
            results,
            resultType: result.type,
            costPerResult: results ? spend / results : undefined,
          }
        : {}),
      ...(value > 0
        ? { conversionValue: value, roas: spend ? value / spend : undefined }
        : {}),
      ...((actions.length || result || value > 0) && attribution
        ? { attribution }
        : {}),
    };
  }

  // the numbers of each id of a report column, with the result each id
  // counts
  static grouped(
    rows: any[],
    column: string,
    attribution?: AdsAttribution,
    resultOf: (
      id: string
    ) =>
      | { type: AdsMetrics['resultType']; columns: string[] }
      | undefined = () => undefined
  ) {
    const groups = new Map<string, any[]>();
    for (const row of rows) {
      const id = String(row?.[column] ?? '');
      if (id) {
        groups.set(id, [...(groups.get(id) || []), row]);
      }
    }
    return new Map(
      [...groups].map(([id, list]) => [
        id,
        RedditAdsProvider.metrics(list, attribution, resultOf(id)),
      ])
    );
  }

  // what a campaign of this objective, or an ad group optimizing for this
  // event, counts as its result
  static resultOf(objective?: string, optimization?: string) {
    if (!objective) {
      return undefined;
    }
    if (RedditAdsProvider.objectiveResults[objective]) {
      return RedditAdsProvider.objectiveResults[objective];
    }
    return RedditAdsProvider.conversionObjectives.includes(objective) &&
      optimization
      ? RedditAdsProvider.eventResults[optimization]
      : undefined;
  }

  // a campaign's result: its objective's, or the event every one of its ad
  // groups optimizes for (none when they differ)
  static campaignResult(campaign: any, adGroups: Iterable<any>) {
    const events = new Set<string>();
    for (const adGroup of adGroups) {
      if (String(adGroup?.campaign_id) === String(campaign?.id)) {
        events.add(String(adGroup.optimization_goal || ''));
      }
    }
    return RedditAdsProvider.resultOf(
      campaign?.objective,
      events.size === 1 ? [...events][0] : undefined
    );
  }

  static adGroupResult(adGroup: any) {
    return RedditAdsProvider.resultOf(
      adGroup?.campaign_objective_type,
      adGroup?.optimization_goal
    );
  }

  // the windows conversions are counted in, as the ad account sets them
  static attribution(adAccount: any): AdsAttribution | undefined {
    const clickDays =
      RedditAdsProvider.windowDays[adAccount?.click_attribution_window];
    const viewDays =
      RedditAdsProvider.windowDays[adAccount?.view_attribution_window];
    if (!clickDays && !viewDays) {
      return undefined;
    }
    return {
      clickDays,
      viewDays,
      label: [
        clickDays ? `${clickDays}-day click` : '',
        viewDays ? `${viewDays}-day view` : '',
      ]
        .filter(Boolean)
        .join(', '),
    };
  }

  // VIDEO_VIEW_6S as a label: Video view 6s
  static label(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  static objective(value?: string) {
    return value
      ? RedditAdsProvider.objectives[value]?.label ||
          RedditAdsProvider.label(value)
      : undefined;
  }

  static country(code: string) {
    try {
      return (
        new Intl.DisplayNames(['en'], { type: 'region' }).of(
          code.toUpperCase()
        ) || code
      );
    } catch (err) {
      return code;
    }
  }

  // the key and the words of a breakdown row (the key is Reddit's values)
  static breakdownRow(by: AdsBreakdown, row: any) {
    const parts = (RedditAdsProvider.breakdowns[by]?.columns || [])
      .map((column) => row?.[column])
      .filter((v) => v !== null && v !== undefined && v !== '')
      .map(String);
    if (!parts.length) {
      return { key: 'UNKNOWN', label: 'Unknown' };
    }
    const key = parts.join(':');
    if (by === 'COUNTRY') {
      return { key, label: RedditAdsProvider.country(parts[0]) };
    }
    if (by === 'REGION') {
      return {
        key,
        label:
          parts.length > 1
            ? `${parts[1]}, ${RedditAdsProvider.country(parts[0])}`
            : parts[0],
      };
    }
    return {
      key,
      label:
        RedditAdsProvider.breakdownWords[parts[0]] ||
        RedditAdsProvider.label(parts[0]) ||
        parts[0],
    };
  }

  // configured_status is the advertiser's switch, effective_status what
  // happens; delivery_status adds PENDING_REVIEW to an active one
  static delivery(row: any): AdsDelivery {
    const own = String(row?.configured_status || '');
    const effective = String(row?.effective_status || own);
    let known: Pick<AdsDelivery, 'state' | 'reason'> = RedditAdsProvider
      .deliveryStates[effective] || {
      state: 'NOT_DELIVERING',
      reason: 'OTHER',
    };

    if (
      known.state === 'ACTIVE' &&
      RedditAdsProvider.list(row?.delivery_status).includes('PENDING_REVIEW')
    ) {
      known = { state: 'IN_REVIEW' };
    }
    if (known.state === 'ACTIVE' && Date.parse(row?.start_time) > Date.now()) {
      known = { state: 'SCHEDULED' };
    }

    // finished, rejected, archived or deleted: it can't be switched anymore
    const switchable = ![
      'COMPLETED',
      'REJECTED',
      'ARCHIVED',
      'DELETED',
    ].includes(known.state);
    const text =
      known.state === 'REJECTED' && row?.rejection_reason
        ? RedditAdsProvider.label(String(row.rejection_reason))
        : known.reason === 'OTHER'
        ? RedditAdsProvider.label(effective)
        : undefined;

    return {
      switch: !switchable
        ? null
        : own === 'ACTIVE'
        ? 'ON'
        : own === 'PAUSED'
        ? 'OFF'
        : null,
      ...known,
      ...(text ? { text } : {}),
    };
  }

  static status(row: any): AdsEntityStatus {
    const effective = String(row?.effective_status || row?.configured_status);
    const status = RedditAdsProvider.entityStatuses[effective] || 'ISSUES';
    return status === 'ACTIVE' &&
      RedditAdsProvider.list(row?.delivery_status).includes('PENDING_REVIEW')
      ? 'IN_REVIEW'
      : status;
  }

  // an ISO 8601 date from Reddit, as UTC
  static time(value?: string | null) {
    const time = Date.parse(value || '');
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  // a moment as the UTC time Reddit takes (no milliseconds, like the API's
  // own samples)
  static instant(time: number) {
    return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  // ISO 8601 with an offset, as the UTC time Reddit takes
  static utc(value?: string) {
    if (!value) {
      return undefined;
    }
    const time = Date.parse(value);
    if (!Number.isFinite(time)) {
      throw new AdsProviderError('Invalid schedule', 'INVALID');
    }
    return RedditAdsProvider.instant(time);
  }

  // an IANA name, the reports are in UTC when the ad account has none
  static timezone(value?: string | null) {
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

  // how far ahead of UTC the time zone is at this moment, in milliseconds
  static offset(time: number, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(time));
    const part = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value);
    return (
      Date.UTC(
        part('year'),
        part('month') - 1,
        part('day'),
        part('hour'),
        part('minute'),
        part('second')
      ) -
      Math.floor(time / 1000) * 1000
    );
  }

  // the moment a day starts in the time zone; the offset is read again at
  // that moment, for the days daylight saving time changes
  static midnight(date: string, timeZone: string) {
    const guess = Date.parse(`${date}T00:00:00Z`);
    const first = guess - RedditAdsProvider.offset(guess, timeZone);
    return guess - RedditAdsProvider.offset(first, timeZone);
  }

  static shift(date: string, days: number) {
    return new Date(
      Date.parse(`${date}T00:00:00Z`) + days * RedditAdsProvider.day
    )
      .toISOString()
      .slice(0, 10);
  }

  // the YYYY-MM-DDTHH:00:00Z a report takes, of a whole hour
  static reportTime(time: number) {
    return `${new Date(time).toISOString().slice(0, 13)}:00:00Z`;
  }

  static checkRange(range: AdsDateRange) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!day.test(range?.from || '') || !day.test(range?.to || '')) {
      throw new AdsProviderError('Invalid dates', 'INVALID');
    }
  }

  // the part of a range Reddit still keeps (24 months back from today in
  // the ad account's time zone), null when it keeps none of it
  static kept(range: AdsDateRange, timeZone: string): AdsDateRange | null {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    const oldest = RedditAdsProvider.shift(
      `${part('year')}-${part('month')}-${part('day')}`,
      -RedditAdsProvider.maxDaysBack
    );
    const from = range.from < oldest ? oldest : range.from;
    return from <= range.to ? { from, to: range.to } : null;
  }

  // CBO campaigns keep a budget, the ad groups of other campaigns keep
  // theirs; ads have none. A non-CBO campaign's spend_cap is a cap over its
  // ad groups' budgets, not a budget, so it isn't shown as one.
  static budgets(level: AdsLevel, row: any, currency: string) {
    const cbo = !!row?.is_campaign_budget_optimization;
    if (level === 'AD' || (level === 'CAMPAIGN' && !cbo)) {
      return {};
    }
    if (level === 'ADSET' && cbo) {
      return {};
    }
    const budget = RedditAdsProvider.money(row?.goal_value, currency);
    return {
      dailyBudget: row?.goal_type === 'DAILY_SPEND' ? budget : undefined,
      lifetimeBudget: row?.goal_type === 'LIFETIME_SPEND' ? budget : undefined,
    };
  }

  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics
  ): AdsEntity {
    return {
      id: String(row.id),
      level,
      parentId:
        level === 'ADSET'
          ? row.campaign_id
          : level === 'AD'
          ? row.ad_group_id
          : undefined,
      name: row.name || String(row.id),
      status: RedditAdsProvider.status(row),
      platformStatus: row.effective_status || row.configured_status || '',
      delivery: RedditAdsProvider.delivery(row),
      ...RedditAdsProvider.budgets(level, row, currency),
      startTime: RedditAdsProvider.time(row.start_time),
      stopTime: RedditAdsProvider.time(row.end_time),
      ...(level === 'CAMPAIGN'
        ? {
            objective: RedditAdsProvider.objective(row.objective),
            goal: RedditAdsProvider.objectives[row.objective]?.goal,
          }
        : {}),
      ...(level === 'ADSET' && row.optimization_goal
        ? { optimization: RedditAdsProvider.label(row.optimization_goal) }
        : {}),
      metrics,
    };
  }

  // what an ad shows, from the post it promotes: the picture (the first of a
  // carousel, the thumbnail of a video), the title, the text and the link.
  // A promoted community post keeps its own title, the ad post's isn't shown.
  static creative(post: any, ad: any): AdsCreativePreview {
    const creative = post?.creative || {};
    const cards = RedditAdsProvider.list(creative.carousel);
    const image = creative.image?.media?.url || cards[0]?.image?.media?.url;
    const thumbnail = creative.thumbnail?.media?.url || image;
    const destination =
      creative.destination ||
      creative.post?.destination ||
      cards[0]?.destination;
    return {
      thumbnail: thumbnail || undefined,
      image: image || undefined,
      video: creative.type === 'VIDEO',
      text: creative.body || undefined,
      headline:
        creative.type === 'PROMOTED_POST'
          ? undefined
          : creative.headline || undefined,
      url: ad?.post_url || post?.url || undefined,
      link: destination?.url || ad?.click_url || undefined,
      callToAction: destination?.call_to_action || undefined,
      ...(cards.length > 1 ? { cards: cards.length } : {}),
    };
  }

  // what an ad shows when its post isn't read
  static adCreative(ad: any): AdsCreativePreview {
    return {
      url: ad?.post_url || undefined,
      link: ad?.click_url || undefined,
    };
  }

  // a location found with searchTargeting: what kind it is from its fields
  static locationKind(row: any) {
    if (row?.postal_code) {
      return 'postal_code';
    }
    if (row?.city) {
      return 'city';
    }
    if (row?.dma) {
      return 'metro';
    }
    if (row?.region) {
      return 'region';
    }
    return 'country';
  }

  // the Reddit ids of locations given as <kind>:<id> (the id can hold a
  // colon itself, CA:6167865)
  static geoIds(options?: AdsTargetingOption[]) {
    return (options || []).map((option) => {
      const id = String(option?.id || '');
      const at = id.indexOf(':');
      const kind = id.slice(0, at);
      const value = id.slice(at + 1);
      if (at < 1 || !value || !RedditAdsProvider.locationKinds.includes(kind)) {
        throw new AdsProviderError(
          `Invalid location: ${option?.name || id}`,
          'INVALID'
        );
      }
      return value;
    });
  }

  // a saved audience of searchTargeting('audience'): audience:<id>
  static audienceIds(audiences?: AdsTargetingOption[]) {
    return (audiences || []).map((audience) => {
      const [type, id] = String(audience?.id || '').split(':');
      if (type !== 'audience' || !/^[A-Za-z0-9_-]+$/.test(id || '')) {
        throw new AdsProviderError(
          `Invalid audience: ${audience?.name || audience?.id || ''}`,
          'INVALID'
        );
      }
      return id;
    });
  }

  // Reddit's ad group targeting. Interests come as interest:<id> and
  // communities (subreddits, targeted by name) as community:<name>, both are
  // found with searchTargeting('interest'). Reddit's ad groups have no age
  // targeting, an age range is refused rather than dropped.
  static targetingSpec(targeting: AdsTargeting) {
    if (targeting.ageMin !== undefined || targeting.ageMax !== undefined) {
      throw new AdsProviderError(
        'Reddit ads can not target an age range',
        'INVALID'
      );
    }

    const geolocations = RedditAdsProvider.geoIds(targeting.locations);
    if (!geolocations.length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    const excluded = RedditAdsProvider.geoIds(targeting.excludedLocations);

    const interests: string[] = [];
    const communities: string[] = [];
    for (const option of targeting.interests || []) {
      const id = String(option?.id || '');
      const at = id.indexOf(':');
      const kind = id.slice(0, at);
      const value = id.slice(at + 1);
      if (kind === 'interest' && value) {
        interests.push(value);
      } else if (kind === 'community' && /^[A-Za-z0-9_]+$/.test(value)) {
        communities.push(value);
      } else {
        throw new AdsProviderError(
          `Reddit can't target ${option?.name || id}`,
          'INVALID'
        );
      }
    }

    const genders = [...new Set(targeting.genders || [])];
    if (genders.some((g) => g !== 'male' && g !== 'female')) {
      throw new AdsProviderError('Invalid gender', 'INVALID');
    }

    const audiences = RedditAdsProvider.audienceIds(targeting.audiences);
    const excludedAudiences = RedditAdsProvider.audienceIds(
      targeting.excludedAudiences
    );

    return {
      geolocations,
      ...(excluded.length ? { excluded_geolocations: excluded } : {}),
      ...(interests.length ? { interests } : {}),
      ...(communities.length ? { communities } : {}),
      // one gender is a choice, both are everyone
      ...(genders.length === 1
        ? { gender: genders[0] === 'male' ? 'MALE' : 'FEMALE' }
        : {}),
      ...(audiences.length ? { custom_audience_ids: audiences } : {}),
      ...(excludedAudiences.length
        ? { excluded_custom_audience_ids: excludedAudiences }
        : {}),
      // the audience chosen is the audience, Reddit doesn't widen it
      expand_targeting: false,
    };
  }

  // special_ad_categories is set on every campaign and can't change after:
  // it has to be chosen, NONE is the explicit "none of them"
  static categories(declarations?: Record<string, string[]>) {
    const other = Object.keys(declarations || {}).find(
      (key) => key !== 'special_ad_categories'
    );
    if (other) {
      throw new AdsProviderError(
        `Reddit has no "${other}" declaration`,
        'INVALID'
      );
    }
    const chosen = declarations?.special_ad_categories || [];
    if (!chosen.length) {
      throw new AdsProviderError(
        'Choose whether the ad is about housing, employment or credit',
        'INVALID'
      );
    }
    if (
      chosen.length > 1 ||
      !RedditAdsProvider.specialAdCategories.includes(chosen[0])
    ) {
      throw new AdsProviderError(
        'Choose one special ad category, or none',
        'INVALID'
      );
    }
    return chosen;
  }

  static checkLink(link: string) {
    if (!/^https?:\/\/[^\s]+$/i.test(link || '')) {
      throw new AdsProviderError('Invalid link', 'INVALID');
    }
  }

  static checkCallToAction(callToAction?: string) {
    if (
      callToAction &&
      !RedditAdsProvider.callToActions.includes(callToAction)
    ) {
      throw new AdsProviderError(
        'This call to action is not available on Reddit',
        'INVALID'
      );
    }
  }

  // Reddit downloads the media from the URL itself ("this will be used to
  // download the media", the structured post schema), Postiz never fetches
  // it, so no SSRF-safe dispatcher is involved; the URL still has to be one of
  // the media library's, and public for Reddit to reach it
  static mediaUrl(url: string) {
    if (!/^https?:\/\//i.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid media', 'INVALID');
    }
    return { media: { type: 'URL', url } };
  }

  // the creative of a post made for an ad: an image, a video (with its
  // thumbnail, Reddit requires one) or a carousel of 2 to 6 images (Reddit
  // Ad Unit Specifications; the API takes up to 7). The headline is the
  // post's title. Every image, video and carousel ad needs a click URL
  // (Set Up a Standard Campaign), so a link is required.
  static postCreative(creative: AdsCreativeSpec) {
    const headline = (creative.headline || '').trim();
    if (!headline) {
      throw new AdsProviderError(
        'Add a headline, Reddit shows it as the title of the post',
        'INVALID'
      );
    }
    // Reddit post titles are up to 300 characters, the text up to 40,000
    if (headline.length > 300) {
      throw new AdsProviderError(
        'A Reddit headline is up to 300 characters',
        'INVALID'
      );
    }
    if ((creative.text || '').length > 40_000) {
      throw new AdsProviderError(
        'The text of a Reddit ad is up to 40,000 characters',
        'INVALID'
      );
    }
    if (creative.description) {
      throw new AdsProviderError(
        'Reddit ads have no description, add it to the text',
        'INVALID'
      );
    }
    const link = (creative.link || '').trim();
    if (!link) {
      throw new AdsProviderError(
        'Add a link, a Reddit ad made from new content sends people to it',
        'INVALID'
      );
    }
    RedditAdsProvider.checkLink(link);
    RedditAdsProvider.checkCallToAction(creative.callToAction);

    const button = creative.callToAction
      ? { call_to_action: creative.callToAction }
      : {};
    const body = creative.text
      ? { body: creative.text, text_format: 'PLAIN_TEXT' }
      : {};
    const media = creative.media || [];
    if (!media.length) {
      throw new AdsProviderError(
        'Add an image or a video to the ad',
        'INVALID'
      );
    }

    if (media.length > 1) {
      if (media.length > 6) {
        throw new AdsProviderError(
          'A Reddit carousel takes 2 to 6 images',
          'INVALID'
        );
      }
      if (media.some((m) => m.type !== 'image')) {
        throw new AdsProviderError(
          'A Reddit carousel takes images only',
          'INVALID'
        );
      }
      return {
        type: 'CAROUSEL',
        headline,
        ...body,
        carousel: media.map((card) => {
          // a card without its own link sends people to the ad's link
          const url = (card.link || link).trim();
          RedditAdsProvider.checkLink(url);
          if ((card.headline || '').length > 180) {
            throw new AdsProviderError(
              'A Reddit carousel caption is up to 180 characters',
              'INVALID'
            );
          }
          return {
            ...(card.headline ? { caption: card.headline } : {}),
            destination: { type: 'URL', url, ...button },
            image: RedditAdsProvider.mediaUrl(card.url),
          };
        }),
      };
    }

    const [item] = media;
    // a card's own headline and link are for carousels
    if (item.headline || (item.link && item.link.trim() !== link)) {
      throw new AdsProviderError(
        'A headline or a link of its own is for the cards of a carousel, use the headline and the link of the ad',
        'INVALID'
      );
    }
    const destination = { type: 'URL', url: link, ...button };

    if (item.type === 'video') {
      if (!item.thumbnail) {
        throw new AdsProviderError(
          'Add a thumbnail to the video, Reddit needs one',
          'INVALID'
        );
      }
      return {
        type: 'VIDEO',
        headline,
        ...body,
        destination,
        video: RedditAdsProvider.mediaUrl(item.url),
        thumbnail: RedditAdsProvider.mediaUrl(item.thumbnail),
      };
    }

    return {
      type: 'IMAGE',
      headline,
      ...body,
      destination,
      image: RedditAdsProvider.mediaUrl(item.url),
    };
  }

  // a report filter of one campaign, ad group or ad
  static filter(level: AdsLevel | undefined, id: string) {
    if (!level) {
      throw new AdsProviderError(
        'Choose whether it is a campaign, an ad group or an ad',
        'INVALID'
      );
    }
    RedditAdsProvider.checkId(id);
    return `${RedditAdsProvider.filterEntities[level]}:id==${id}`;
  }

  // a pagination next_url is followed only on Reddit's Ads API, the token
  // goes nowhere else
  static nextUrl(value: any) {
    if (typeof value !== 'string' || !value) {
      return '';
    }
    try {
      const url = new URL(value);
      return url.origin === RedditAdsProvider.origin ? url.toString() : '';
    } catch (err) {
      return '';
    }
  }

  static accountPath(externalId: string) {
    RedditAdsProvider.checkId(externalId);
    return `/ad_accounts/${externalId}`;
  }

  // ids go into paths and filters: a2_bzv32cgqp, t3_xxxxxxx, numbers, UUIDs
  static checkId(id: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(id || '')) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
  }

  // tokens last an hour or a day; the docs call expires_in both seconds and
  // a Unix time, a Unix time is turned into the seconds left
  static expiresIn(value: any) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return 3600;
    }
    return seconds > 10 * 365 * 86_400
      ? Math.max(0, seconds - Math.floor(Date.now() / 1000))
      : seconds;
  }

  // the error of an answer: { error: { code, message, fields: [{ field,
  // message }] } }, the OAuth { error, message } of the token endpoint, or
  // { error: 429, message } when Reddit is limiting requests
  static message(body: any) {
    const error = body?.error;
    if (!error || typeof error !== 'object') {
      return String(body?.message || body?.error_description || error || '');
    }
    const fields = RedditAdsProvider.list(error.fields)
      .map((f: any) =>
        f?.field && f?.message ? `${f.field}: ${f.message}` : ''
      )
      .filter(Boolean);
    return [error.message, ...fields].filter(Boolean).join(' ');
  }

  // what Reddit refused something for, in words a user can act on
  static refusal(message: string): AdsProviderErrorCode {
    return RedditAdsProvider.policyWords.test(message || '')
      ? 'POLICY'
      : 'INVALID';
  }

  // 401: the token is not valid anymore (expired or revoked); 403: the login
  // lacks a scope or a role on the ad account; 429: the rate limits of the
  // Rate Limiting guide (per login, per minute); 410: the API version ended
  static error(status: number, body: any) {
    const message = RedditAdsProvider.message(body);
    if (status === 401) {
      return new AdsTokenError(message || 'Invalid token');
    }
    if (status === 429) {
      return new AdsProviderError(
        'Reddit is limiting requests, please try again in a minute',
        'RATE_LIMITED'
      );
    }
    if (status === 410) {
      return new AdsProviderError(
        'Reddit retired this version of its Ads API, Postiz needs an update'
      );
    }
    if (status >= 500) {
      return new AdsProviderError(
        'Reddit had a problem, please try again',
        'OTHER',
        true
      );
    }
    if (RedditAdsProvider.refusal(message) === 'POLICY') {
      return new AdsProviderError(message, 'POLICY');
    }
    if (status === 403) {
      return new AdsProviderError(
        message ||
          'This Reddit login is not allowed to do this, check its role on the ad account',
        'PERMISSION'
      );
    }
    return new AdsProviderError(
      message || 'Reddit refused the request',
      'INVALID'
    );
  }

  static async answer(response: Response) {
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      return body;
    }
    throw RedditAdsProvider.error(response.status, body);
  }

  isEnabled() {
    return !!RedditAdsProvider.clientId() && !!RedditAdsProvider.clientSecret();
  }

  async generateAuthUrl() {
    const state = makeSecureId(32);
    return {
      // permanent: a refresh token comes with the code, the access token
      // itself lasts an hour (Authenticate Your Developer Application)
      url:
        'https://www.reddit.com/api/v1/authorize' +
        `?client_id=${encodeURIComponent(RedditAdsProvider.clientId())}` +
        '&response_type=code' +
        `&state=${state}` +
        `&redirect_uri=${encodeURIComponent(RedditAdsProvider.redirectUri())}` +
        '&duration=permanent' +
        `&scope=${encodeURIComponent(RedditAdsProvider.scopes.join(','))}`,
      // Reddit has no PKCE, the verifier is only kept with the state
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: RedditAdsProvider.redirectUri(),
    });

    const details = await this.details(token, '');
    if (
      RedditAdsProvider.requiredScopes.some((s) => !details.scopes.includes(s))
    ) {
      throw new AdsProviderError(
        'Please allow Postiz to access your ad accounts and try again',
        'PERMISSION'
      );
    }
    return details;
  }

  async refreshToken(refreshToken: string): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return this.details(token, refreshToken);
  }

  // the ad accounts of every business of the login. Ad accounts another
  // business shared with these are not listed by Reddit ("won't be returned",
  // List Ad Accounts By Business).
  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    const accounts = new Map<string, AdsAccountDetails>();
    for (const business of await this.paginate('/me/businesses', accessToken)) {
      const businessId = String(business?.id || '');
      if (!/^[A-Za-z0-9_-]+$/.test(businessId)) {
        continue;
      }
      for (const row of await this.paginate(
        `/businesses/${businessId}/ad_accounts`,
        accessToken
      )) {
        const id = String(row?.id || '');
        if (!id || accounts.has(id)) {
          continue;
        }
        const approval = String(row.admin_approval || '');
        accounts.set(id, {
          id,
          name: row.name || id,
          currency: String(row.currency || '').toUpperCase(),
          timezoneName: RedditAdsProvider.timezone(row.time_zone_id),
          // an unknown value is kept as it is, and shown as in review
          status: RedditAdsProvider.accountStatuses[approval] || 'IN_REVIEW',
          platformStatus: [approval, row.suspension_reason]
            .filter(Boolean)
            .join(' '),
          business: business.name || undefined,
        });
      }
    }
    return [...accounts.values()];
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    const rows = (await this.paginate(`${path}/campaigns`, accessToken)).filter(
      (row: any) => row?.id && row.configured_status !== 'DELETED'
    );
    if (!rows.length) {
      return [];
    }

    // a conversion campaign's result is the event of its ad groups
    const adGroups = rows.some((row: any) =>
      RedditAdsProvider.conversionObjectives.includes(row.objective)
    )
      ? await this.paginate(`${path}/ad_groups`, accessToken)
      : [];
    const byId = new Map(rows.map((row: any) => [String(row.id), row]));
    const attribution = await this.attributionOf(accessToken, account);
    const metrics = RedditAdsProvider.grouped(
      await this.report(accessToken, account, range, ['CAMPAIGN_ID']),
      'campaign_id',
      attribution,
      (id) => RedditAdsProvider.campaignResult(byId.get(id), adGroups)
    );

    return rows.map((row: any) => {
      const entity = RedditAdsProvider.entityFrom(
        'CAMPAIGN',
        row,
        account.currency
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
        createdAt: RedditAdsProvider.time(row.created_at),
        metrics: metrics.get(entity.id),
      };
    });
  }

  // the whole ad account, or one campaign, ad group or ad (a report filter);
  // the totals are their own report, reach can't be added up per day
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    RedditAdsProvider.checkRange(range);
    if (!!options.level !== !!options.entityId) {
      throw new AdsProviderError(
        'Choose both the level and the campaign, ad group or ad',
        'INVALID'
      );
    }
    const by = options.breakdown;
    const breakdown = by ? RedditAdsProvider.breakdowns[by] : undefined;
    if (by && !breakdown) {
      throw new AdsProviderError(
        `Reddit can't split results by ${by.toLowerCase()}`,
        'INVALID'
      );
    }

    // one campaign, ad group or ad counts its result, an ad account mixes
    // them
    const result =
      options.level && options.entityId
        ? await this.resultOfEntity(
            accessToken,
            account,
            options.level,
            options.entityId
          )
        : undefined;
    const filter =
      options.level && options.entityId
        ? RedditAdsProvider.filter(options.level, options.entityId)
        : undefined;

    // the start of the range is older than what Reddit keeps
    const kept = RedditAdsProvider.kept(
      range,
      RedditAdsProvider.timezone(account.timezoneName)
    );
    const coverage = kept && kept.from !== range.from ? kept : undefined;

    const attribution = await this.attributionOf(accessToken, account);
    const totals = await this.report(accessToken, account, range, [], {
      filter,
    });
    const days = RedditAdsProvider.grouped(
      await this.report(accessToken, account, range, [], {
        filter,
        daily: true,
      }),
      'date',
      attribution,
      () => result
    );

    let split: AdsResults['breakdown'];
    if (by && breakdown) {
      const groups = new Map<string, { label: string; rows: any[] }>();
      for (const row of await this.report(
        accessToken,
        account,
        range,
        breakdown.fields,
        { filter }
      )) {
        const { key, label } = RedditAdsProvider.breakdownRow(by, row);
        const group = groups.get(key) || { label, rows: [] };
        group.rows.push(row);
        groups.set(key, group);
      }
      split = {
        by,
        rows: [...groups]
          .map(([key, group]) => ({
            key,
            label: group.label,
            ...RedditAdsProvider.metrics(group.rows, attribution, result),
          }))
          .sort((a, b) => b.spend - a.spend),
      };
    }

    return {
      currency: account.currency,
      totals: RedditAdsProvider.metrics(totals, attribution, result),
      daily: [...days.keys()]
        .sort()
        .map((date) => ({ date, ...days.get(date)! })),
      ...(coverage ? { coverage } : {}),
      ...(split ? { breakdown: split } : {}),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Ad' },
      // campaign budget optimization needs a Pixel on the campaign and isn't
      // open to every objective, the budget is set on the ad group
      budgetLevel: 'ADSET',
      goals: ['AWARENESS', 'TRAFFIC', 'VIDEO_VIEWS', 'LEADS', 'SALES'],
      // a promoted community post takes a destination and a button. Video
      // views is left out: only video ads serve there, and what the post
      // holds isn't known.
      boost: {
        sources: ['reddit_post'],
        goals: ['AWARENESS', 'TRAFFIC', 'LEADS', 'SALES'],
        link: true,
      },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      media: { required: true, types: ['image', 'video'], max: 6 },
      metrics: {
        actions: [
          'PURCHASE',
          'ADD_TO_CART',
          'LEAD',
          'REGISTRATION',
          'LANDING_PAGE_VIEW',
          'VIDEO_VIEW',
        ],
        // set per ad account (its attribution windows) on every result
        entityResults: true,
        breakdowns: ['GENDER', 'COUNTRY', 'REGION', 'PLACEMENT', 'DEVICE'],
        maxDaysBack: RedditAdsProvider.maxDaysBack,
      },
      conversions: { leadForms: false, events: true },
      // the schedule is on the ad group; ads and campaigns (without budget
      // optimization) have no end of their own
      edit: {
        CAMPAIGN: { name: true, endTime: false, excludeLocations: false },
        ADSET: { name: true, endTime: true, excludeLocations: true },
        AD: { name: true, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      listWithoutParent: true,
      history: true,
      // a preview link needs a test URL generated in Ads Manager first
      previews: [],
      reachEstimate: true,
      // lookalikes are NARROW, BALANCED or BROAD on Reddit, not a percent of
      // a country
      audiences: { read: true, lookalike: false },
      adLibrary: false,
      // "your ad group may overspend its budget by up to 20%" on a day
      budgetPacing: 'average',
      // goal_type can't be changed on an ad group (it isn't in Update Ad
      // Group)
      budgetTypeLocked: true,
      textLimits: { text: 40_000, headline: 300 },
      // a Reddit ad is a post: its title is the headline, it has no
      // description
      creativeFields: { headline: true, description: false },
      preview: 'feed',
      // archived campaigns, ad groups and ads can be unarchived in Ads Manager
      remove: { verb: 'archive', reversible: true },
      callToActions: RedditAdsProvider.callToActions,
      targeting: {
        locationTypes: ['country', 'region', 'metro', 'city'],
        excludeLocations: true,
        age: false,
        // not used: Reddit's ad groups have no age targeting
        ageRange: { min: 18, max: 65 },
        genders: true,
        // interests and communities (subreddits)
        interests: true,
        audiences: true,
      },
      declarations: [
        {
          id: 'special_ad_categories',
          label: 'Is this ad about housing, employment or credit?',
          options: [
            { id: 'NONE', label: 'None of these' },
            {
              id: 'HOUSING_EMPLOYMENT_CREDIT',
              label: 'Housing, employment or credit',
            },
          ],
        },
      ],
      // no minimum: Reddit's API reference and help center don't state one
      // (only third parties do), a budget under Reddit's own is refused by
      // Reddit with its message
      notes: [
        'Postiz creates everything paused; Reddit reviews every ad before it runs (up to 48 business hours).',
        'The budget and the schedule are set on the ad group, Reddit sets the bids (lowest cost). A daily budget can be overspent by up to 20% on a day.',
        'Every Reddit ad group needs a Reddit Pixel: set one up in Reddit Events Manager first. Leads and Sales campaigns optimize for a Pixel event (Lead or Sign up, Purchase or Add to cart). Awareness, Traffic and Video views campaigns use the ad account’s Pixel, so Postiz creates them only on an ad account with exactly one.',
        'A boost promotes a post in a public, safe-for-work community, from the Reddit account that posted it, which has to be a profile of the ad account. Posts on a user profile, and posts published to several subreddits at once, can not be boosted.',
        'A promoted post keeps its own title.',
        'A new ad is a new post made for ads on the chosen Reddit profile, with comments on; moderate them in Reddit Ads Manager. Reddit’s Ads API can not delete posts: if creating the campaign fails after its post was made, the post stays, without an ad.',
        'Reddit can not target an age range. Communities (subreddits) are chosen with the interests.',
        'Results reach 24 months back, reach and frequency start in June 2024, and the last 6 hours can still change.',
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
    const path = RedditAdsProvider.accountPath(account.externalId);
    if (parentId) {
      RedditAdsProvider.checkId(parentId);
    }

    // listed under the ad account: a parent of another one has nothing
    const rows = (
      await this.paginate(
        `${path}/${RedditAdsProvider.levelPaths[level]}`,
        accessToken,
        parentId
          ? { [level === 'ADSET' ? 'campaign_id' : 'ad_group_id']: parentId }
          : {}
      )
    ).filter((row: any) => row?.id && row.configured_status !== 'DELETED');
    if (!rows.length) {
      return [];
    }

    // an ad counts the result of its ad group
    const byId = new Map(rows.map((row: any) => [String(row.id), row]));
    const adGroups =
      level === 'AD'
        ? await this.adGroupsById(
            accessToken,
            account,
            rows.map((row: any) => row.ad_group_id)
          )
        : byId;
    const attribution = await this.attributionOf(accessToken, account);
    const { breakdown, column } = RedditAdsProvider.reportKeys[level];
    const metrics = RedditAdsProvider.grouped(
      await this.report(accessToken, account, range, [breakdown], {
        filter: parentId
          ? RedditAdsProvider.filter(
              level === 'ADSET' ? 'CAMPAIGN' : 'ADSET',
              parentId
            )
          : undefined,
      }),
      column,
      attribution,
      (id) =>
        RedditAdsProvider.adGroupResult(
          adGroups.get(level === 'AD' ? String(byId.get(id)?.ad_group_id) : id)
        )
    );

    const creatives =
      level === 'AD' &&
      (parentId || rows.length <= RedditAdsProvider.creativesWithoutParent)
        ? await this.creatives(accessToken, rows)
        : undefined;

    return rows.map((row: any) => ({
      ...RedditAdsProvider.entityFrom(
        level,
        row,
        account.currency,
        metrics.get(String(row.id))
      ),
      ...(level === 'AD'
        ? {
            creative:
              creatives?.get(String(row.id)) ||
              RedditAdsProvider.adCreative(row),
          }
        : {}),
    }));
  }

  // the ads that spent in the range, from one report of every ad, and what
  // the most spent show
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    const attribution = await this.attributionOf(accessToken, account);
    const report = await this.report(accessToken, account, range, ['AD_ID']);

    const top = [...RedditAdsProvider.grouped(report, 'ad_id')]
      .filter(([, m]) => m.impressions > 0 || m.spend > 0)
      .sort((a, b) => b[1].spend - a[1].spend)
      .slice(0, Math.max(0, limit));
    if (!top.length) {
      return [];
    }

    const ids = top.map(([id]) => id);
    const rows: any[] = [];
    for (let i = 0; i < ids.length; i += RedditAdsProvider.idsPerRequest) {
      rows.push(
        ...(await this.paginate(`${path}/ads`, accessToken, {
          id: ids.slice(i, i + RedditAdsProvider.idsPerRequest),
        }))
      );
    }
    const byId = new Map(rows.map((row: any) => [String(row.id), row]));
    const ads = ids.filter((id) => byId.has(id));

    // each ad counts the result of its ad group
    const adGroups = await this.adGroupsById(
      accessToken,
      account,
      ads.map((id) => byId.get(id).ad_group_id)
    );
    const metrics = RedditAdsProvider.grouped(
      report.filter((row: any) => byId.has(String(row?.ad_id))),
      'ad_id',
      attribution,
      (id) =>
        RedditAdsProvider.adGroupResult(
          adGroups.get(String(byId.get(id)?.ad_group_id))
        )
    );
    const creatives = await this.creatives(
      accessToken,
      ads.map((id) => byId.get(id))
    );

    return ads.map((id) => ({
      ...RedditAdsProvider.entityFrom(
        'AD',
        byId.get(id),
        account.currency,
        metrics.get(id)
      ),
      creative: creatives.get(id) || RedditAdsProvider.adCreative(byId.get(id)),
    }));
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    return RedditAdsProvider.entityFrom(
      level,
      await this.row(accessToken, account, level, id),
      account.currency
    );
  }

  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ) {
    const row = await this.row(accessToken, account, level, id);
    const levelName = this.capabilities().levels[level].toLowerCase();
    const update: Record<string, any> = {};

    if (change.status) {
      update.configured_status = change.status;
    }

    if (change.name !== undefined) {
      if (!change.name.trim()) {
        throw new AdsProviderError('The name can not be empty', 'INVALID');
      }
      update.name = change.name;
    }

    const daily = change.dailyBudget !== undefined;
    const lifetime = change.lifetimeBudget !== undefined;
    if (daily && lifetime) {
      throw new AdsProviderError(
        'Set a daily or a lifetime budget, not both',
        'INVALID'
      );
    }
    if (daily || lifetime) {
      if (level === 'AD') {
        throw new AdsProviderError(
          'An ad has no budget on Reddit, change it on its ad group',
          'INVALID'
        );
      }
      const cbo = !!row.is_campaign_budget_optimization;
      if (level === 'CAMPAIGN' && !cbo) {
        throw new AdsProviderError(
          'The budget of this campaign is set on its ad groups',
          'INVALID'
        );
      }
      if (
        level === 'ADSET' &&
        (cbo || row.goal_value === null || row.goal_value === undefined)
      ) {
        throw new AdsProviderError(
          'The budget of this ad group is set on its campaign',
          'INVALID'
        );
      }
      // "per day" or "in total" stays as it was created
      if (row.goal_type !== (daily ? 'DAILY_SPEND' : 'LIFETIME_SPEND')) {
        throw new AdsProviderError(
          `This ${levelName} has a ${daily ? 'lifetime' : 'daily'} budget`,
          'INVALID'
        );
      }
      update.goal_value = RedditAdsProvider.micros(
        daily ? change.dailyBudget! : change.lifetimeBudget!
      );
    }

    if (change.endTime !== undefined) {
      if (level !== 'ADSET') {
        throw new AdsProviderError(
          `The end date of a Reddit ${levelName} can't be changed, change it on its ad group`,
          'INVALID'
        );
      }
      if (change.endTime === null && row.goal_type === 'LIFETIME_SPEND') {
        throw new AdsProviderError(
          'A lifetime budget needs an end date',
          'INVALID'
        );
      }
      update.end_time =
        change.endTime === null ? null : RedditAdsProvider.utc(change.endTime);
    }

    if (change.excludeLocations?.length) {
      if (level !== 'ADSET') {
        throw new AdsProviderError(
          'Locations are left out on the ad group',
          'INVALID'
        );
      }
      // the whole targeting is sent back, only the excluded locations grow
      const current = RedditAdsProvider.list(
        row.targeting?.excluded_geolocations
      ).map(String);
      update.targeting = {
        ...(row.targeting || {}),
        excluded_geolocations: [
          ...new Set([
            ...current,
            ...RedditAdsProvider.geoIds(change.excludeLocations),
          ]),
        ],
      };
    }

    if (!Object.keys(update).length) {
      return;
    }

    await this.request(
      `/${RedditAdsProvider.levelPaths[level]}/${row.id}`,
      accessToken,
      { method: 'PATCH', body: { data: update } }
    );
  }

  // ads are posted as a Reddit profile of the ad account
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    return (await this.profiles(accessToken, account)).map((profile: any) => ({
      id: String(profile.id),
      name: profile.name ? `u/${profile.name}` : String(profile.id),
      type: 'reddit',
    }));
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    const search = (query || '').trim().toLowerCase();

    if (type === 'audience') {
      // the saved audiences that can be used in an ad now, an empty query
      // lists them all
      return (await this.audiences(accessToken, account))
        .filter((a) => a.ready && a.name.toLowerCase().includes(search))
        .map((a) => ({
          id: `audience:${a.id}`,
          name: a.name,
          type: 'audience',
          description:
            [
              a.type.replace(/_/g, ' '),
              a.size ? `${a.size.toLocaleString('en-US')}+ people` : '',
            ]
              .filter(Boolean)
              .join(', ') || undefined,
        }));
    }
    if (!search) {
      return [];
    }

    const found: Array<{ at: number; option: AdsTargetingOption }> = [];
    const add = (name: string, option: AdsTargetingOption) => {
      const at = name.toLowerCase().indexOf(search);
      if (at > -1) {
        found.push({ at, option });
      }
    };

    if (type === 'location') {
      // the list without a filter holds the countries, regions and metro
      // areas (it can't be searched by name); cities are searched by name
      const [areas, cities] = await Promise.all([
        this.request('/targeting/geolocations', accessToken),
        search.length > 1
          ? this.request('/targeting/geolocations', accessToken, {
              query: { cities_search: query.trim() },
            })
          : { data: [] },
      ]);
      const seen = new Set<string>();
      for (const row of [
        ...RedditAdsProvider.list(areas?.data).filter(
          (r: any) => !r?.city && !r?.postal_code
        ),
        ...RedditAdsProvider.list(cities?.data),
      ]) {
        const id = String(row?.id || '');
        if (!id || !row?.name || seen.has(id)) {
          continue;
        }
        seen.add(id);
        const kind = RedditAdsProvider.locationKind(row);
        add(String(row.name), {
          id: `${kind}:${id}`,
          name: String(row.name),
          type: kind,
          description:
            [
              kind === 'city' ? row.region : '',
              kind !== 'country' && row.country
                ? RedditAdsProvider.country(String(row.country))
                : '',
            ]
              .filter(Boolean)
              .join(', ') || undefined,
        });
      }
    } else {
      // interests are one list, matched here; communities are searched
      const [interests, communities] = await Promise.all([
        this.request('/targeting/interests', accessToken),
        this.request('/targeting/communities/search', accessToken, {
          query: { query: query.trim(), 'page.size': '25' },
        }),
      ]);
      for (const row of RedditAdsProvider.list(interests?.data)) {
        if (row?.id && row?.name) {
          add(`${row.name} ${row.category || ''}`, {
            id: `interest:${row.id}`,
            name: String(row.name),
            type: 'interest',
            description: row.category || undefined,
          });
        }
      }
      for (const row of RedditAdsProvider.list(communities?.data)) {
        const name = String(row?.name || '');
        if (/^[A-Za-z0-9_]+$/.test(name)) {
          // found by Reddit by name or topic, it ranks after names that match
          found.push({
            at: Math.max(0, name.toLowerCase().indexOf(search)) + 1,
            option: {
              id: `community:${name}`,
              name: `r/${name}`,
              type: 'community',
              description: Number(row.subscriber_count)
                ? `${Number(row.subscriber_count).toLocaleString(
                    'en-US'
                  )} members`
                : row.description || undefined,
            },
          });
        }
      }
    }

    // names that start with the search first, then the shortest
    return found
      .sort(
        (a, b) => a.at - b.at || a.option.name.length - b.option.name.length
      )
      .slice(0, 25)
      .map(({ option }) => option);
  }

  // promotes a published community post, as the Reddit account that posted
  // it: a PROMOTED_POST made for the ad points to the post, and the ad runs
  // it (Set Up a Standard Campaign, "Promoted post")
  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    if (
      spec.source.network !== 'reddit' ||
      spec.source.type !== 'reddit_post' ||
      !/^t3_[a-z0-9]+$/i.test(spec.source.id)
    ) {
      throw new AdsProviderError(
        'This post can not be promoted on Reddit',
        'INVALID'
      );
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError(
        'This goal is not available for a boost',
        'INVALID'
      );
    }

    // a promoted post without a destination opens the post itself; a goal
    // counted on a website needs a link
    const link = (spec.link || '').trim();
    if (spec.callToAction && !link) {
      throw new AdsProviderError('A call to action needs a link', 'INVALID');
    }
    if (!link && spec.goal !== 'AWARENESS') {
      throw new AdsProviderError(
        'Add a link, this goal sends people to a website',
        'INVALID'
      );
    }
    if (link) {
      RedditAdsProvider.checkLink(link);
    }
    RedditAdsProvider.checkCallToAction(spec.callToAction);

    // everything is checked before Reddit makes anything
    const plan = await this.plan(accessToken, account, spec);
    const profile = await this.authorProfile(
      accessToken,
      account,
      spec.source.accountId
    );

    const postId = await this.newPost(
      accessToken,
      profile,
      {
        type: 'PROMOTED_POST',
        // required, but the ad shows the post's own title
        headline: spec.name,
        post: {
          type: 'PROMOTED_COMMUNITY_POST',
          post_id: spec.source.id,
          ...(link
            ? {
                destination: {
                  type: 'URL',
                  url: link,
                  ...(spec.callToAction
                    ? { call_to_action: spec.callToAction }
                    : {}),
                },
              }
            : {}),
        },
      },
      // the comments stay on the original post (Reddit's own sample)
      false
    );

    return this.createTree(accessToken, account, spec.name, plan, {
      postId,
      link: link || undefined,
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    const creative = RedditAdsProvider.postCreative(spec.creative);
    if (spec.goal === 'VIDEO_VIEWS' && creative.type !== 'VIDEO') {
      throw new AdsProviderError(
        'A Video views campaign shows video ads only',
        'INVALID'
      );
    }

    // everything is checked before Reddit makes anything
    const plan = await this.plan(accessToken, account, spec);
    const profile = await this.profile(
      accessToken,
      account,
      spec.creative.identityId
    );
    const postId = await this.newPost(accessToken, profile, creative, true);

    return this.createTree(accessToken, account, spec.name, plan, {
      postId,
      link: (spec.creative.link || '').trim(),
    });
  }

  // a new ad in an ad group that already exists, PAUSED
  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    // only an ad group of this ad account
    const adGroup = await this.row(accessToken, account, 'ADSET', spec.adSetId);
    if (['ARCHIVED', 'DELETED'].includes(adGroup.configured_status)) {
      throw new AdsProviderError('This ad group is archived', 'INVALID');
    }

    const creative = RedditAdsProvider.postCreative(spec.creative);
    if (
      (adGroup.campaign_objective_type === 'VIDEO_VIEWABLE_IMPRESSIONS' ||
        String(adGroup.optimization_goal || '').startsWith('VIDEO_VIEW')) &&
      creative.type !== 'VIDEO'
    ) {
      throw new AdsProviderError(
        'This ad group shows video ads only',
        'INVALID'
      );
    }

    const profile = await this.profile(
      accessToken,
      account,
      spec.creative.identityId
    );
    const postId = await this.newPost(accessToken, profile, creative, true);
    const id = await this.createAdRow(
      accessToken,
      RedditAdsProvider.accountPath(account.externalId),
      {
        name: spec.name,
        adGroupId: String(adGroup.id),
        postId,
        link: (spec.creative.link || '').trim(),
      }
    );
    return { entities: [{ level: 'AD', id }] };
  }

  // after a create whose answer was lost, what it made: the campaign (with
  // its ad groups and ads) or the ad with this name created since `since`
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const after = Date.parse(since);
    if (!Number.isFinite(after)) {
      throw new AdsProviderError('Invalid date', 'INVALID');
    }
    const path = RedditAdsProvider.accountPath(account.externalId);
    const found = (
      await this.paginate(
        `${path}/${RedditAdsProvider.levelPaths[level]}`,
        accessToken
      )
    )
      .filter(
        (row: any) =>
          row?.name === name &&
          row.configured_status !== 'DELETED' &&
          Date.parse(row.created_at) >= after
      )
      // the newest, a retry can leave two of the same name
      .sort(
        (a: any, b: any) => Date.parse(b.created_at) - Date.parse(a.created_at)
      )[0];
    if (!found) {
      return null;
    }
    if (level === 'AD') {
      return { entities: [{ level: 'AD', id: String(found.id) }] };
    }

    const campaignId = String(found.id);
    const [adGroups, ads] = await Promise.all([
      this.paginate(`${path}/ad_groups`, accessToken, {
        campaign_id: campaignId,
      }),
      this.paginate(`${path}/ads`, accessToken, { campaign_id: campaignId }),
    ]);
    return {
      entities: [
        { level: 'CAMPAIGN', id: campaignId },
        ...adGroups.map((row: any) => ({
          level: 'ADSET' as const,
          id: String(row.id),
        })),
        ...ads.map((row: any) => ({
          level: 'AD' as const,
          id: String(row.id),
        })),
      ],
    };
  }

  // the ad account's change log, of campaigns, ad groups and ads; who did it
  // is their Reddit username (or their partner business), never their email
  async history(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsHistoryEvent[]> {
    RedditAdsProvider.checkRange(range);
    const path = RedditAdsProvider.accountPath(account.externalId);
    const timeZone = RedditAdsProvider.timezone(account.timezoneName);
    const start = RedditAdsProvider.midnight(range.from, timeZone);
    const end = Math.min(
      RedditAdsProvider.midnight(
        RedditAdsProvider.shift(range.to, 1),
        timeZone
      ),
      Date.now()
    );
    if (!(start < end)) {
      return [];
    }

    const rows = await this.postPages(
      `${path}/history`,
      accessToken,
      {
        data: {
          start_time: RedditAdsProvider.instant(start),
          end_time: RedditAdsProvider.instant(end),
        },
      },
      (answer) => RedditAdsProvider.list(answer?.data)
    );

    // amounts are read as the micros the API keeps everywhere else
    const value = (field: string, raw: any) => {
      if (raw === null || raw === undefined || raw === '') {
        return undefined;
      }
      const text = String(raw);
      return RedditAdsProvider.moneyFields.includes(field) && /^\d+$/.test(text)
        ? `${Number(text) / RedditAdsProvider.micro} ${account.currency}`
        : text;
    };

    const events: AdsHistoryEvent[] = [];
    for (const row of rows) {
      const change = row?.change || {};
      const cause = row?.cause || {};
      const level = RedditAdsProvider.historyLevels[change.entity_type];
      const time = RedditAdsProvider.time(cause.changed_at);
      if (!level || !time || !change.entity_id) {
        continue;
      }
      const field = String(change.field_name || '');
      events.push({
        time,
        level,
        entityId: String(change.entity_id),
        entityName: change.entity_name || undefined,
        event: `${
          RedditAdsProvider.historyFields[field] ||
          RedditAdsProvider.label(field) ||
          'Settings'
        } changed`,
        from: value(field, change.before_value),
        to: value(field, change.after_value),
        actor: cause.reddit_username
          ? `u/${cause.reddit_username}`
          : cause.partner_business_name || undefined,
      });
    }
    return events.sort((a, b) => b.time.localeCompare(a.time));
  }

  // how many people the targeting reaches (the next 30 days), and a day of
  // results for the budget (Reddit forecasts a week, divided by 7 here).
  // Leads and sales are forecast with their main event (Lead, Purchase):
  // nothing is created, it only shapes the forecast.
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    const goal = RedditAdsProvider.goals[request.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    // the forecast requires goal_value, Postiz doesn't make a budget up
    if (!request.budget) {
      throw new AdsProviderError(
        'Add a daily budget to see the estimate',
        'INVALID'
      );
    }
    // a lifetime budget is spread on the ad group's dates, which an
    // estimate doesn't have
    if (request.budget.type !== 'DAILY') {
      throw new AdsProviderError(
        'Reddit estimates a daily budget only',
        'INVALID'
      );
    }

    const path = RedditAdsProvider.accountPath(account.externalId);
    const optimization = goal.optimization || goal.events?.[0];
    const answer = await this.request(
      `${path}/forecasting/audience_and_delivery_estimates`,
      accessToken,
      {
        method: 'POST',
        body: {
          data: {
            objective: goal.objective,
            ad_group_configs: [
              {
                bid_strategy: 'BIDLESS',
                bid_type: goal.bidType,
                ...(optimization ? { optimization_goal: optimization } : {}),
                ...(goal.events
                  ? {
                      view_through_conversion_type:
                        'SEVEN_DAY_CLICKS_ONE_DAY_VIEW',
                    }
                  : {}),
                goal_type: 'DAILY_SPEND',
                goal_value: RedditAdsProvider.micros(request.budget.amount),
                targeting: RedditAdsProvider.targetingSpec(request.targeting),
              },
            ],
          },
        },
      }
    );

    const data = answer?.data || {};
    const audience = data.target_audience_range || {};
    const weekly = data.delivery_estimates?.[goal.estimate];
    const number = (value: any) =>
      Number.isFinite(Number(value)) && value !== null
        ? Number(value)
        : undefined;
    return {
      min: number(audience.min),
      max: number(audience.max),
      ...(weekly
        ? {
            dailyResults: {
              min:
                number(weekly.min) !== undefined
                  ? Math.floor(Number(weekly.min) / 7)
                  : undefined,
              max:
                number(weekly.max) !== undefined
                  ? Math.ceil(Number(weekly.max) / 7)
                  : undefined,
              type: goal.estimate.split('_').join(' '),
            },
          }
        : {}),
    };
  }

  // the custom audiences of the ad account. Audiences of a data partner
  // (cost) are left out: they charge for the data on top of the budget.
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    return (await this.paginate(`${path}/custom_audiences`, accessToken))
      .filter(
        (row: any) =>
          row?.id && row?.name && row.status !== 'DELETED' && !row.cost
      )
      .map((row: any) => ({
        id: String(row.id),
        name: String(row.name),
        type:
          RedditAdsProvider.audienceTypes[row.type] ||
          String(row.type || '').toLowerCase(),
        size: Number(row.size_range_lower) || undefined,
        ready: RedditAdsProvider.readyAudiences.includes(row.status),
      }));
  }

  // the events of the ad account's Pixels a campaign can optimize for, as
  // <pixel id>:<event>
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    const events: AdsConversionEvent[] = [];
    for (const pixel of await this.paginate(`${path}/pixels`, accessToken)) {
      const pixelId = String(pixel?.id || '');
      if (!/^[A-Za-z0-9_-]+$/.test(pixelId)) {
        continue;
      }
      // when each event last came, unknown when it can't be read
      let fired: any;
      try {
        fired =
          (await this.request(`/pixels/${pixelId}/last_fired_at`, accessToken))
            ?.data || {};
      } catch (err) {
        if (err instanceof AdsTokenError) {
          throw err;
        }
      }
      const source = pixel.name || pixelId;
      for (const event of RedditAdsProvider.pixelEvents) {
        const last = Date.parse(fired?.[event.fired] || '');
        events.push({
          id: `${pixelId}:${event.event}`,
          name: `${event.label} (${source})`,
          type: event.type,
          source,
          ...(fired
            ? {
                active:
                  Number.isFinite(last) &&
                  Date.now() - last <
                    RedditAdsProvider.firedDays * RedditAdsProvider.day,
              }
            : {}),
        });
      }
    }
    return events;
  }

  // what a new campaign needs, checked before anything is made: the goal,
  // the budget, the schedule, the audience, the declaration and the Pixel
  private async plan(
    accessToken: string,
    account: AdsAccountReference,
    spec: {
      goal: AdsGoal;
      budget: AdsBudget;
      schedule: AdsSchedule;
      targeting: AdsTargeting;
      declarations?: Record<string, string[]>;
      conversion?: AdsConversionSpec;
    }
  ) {
    const goal = RedditAdsProvider.goals[spec.goal];
    if (!goal) {
      throw new AdsProviderError(
        'This goal is not available on Reddit',
        'INVALID'
      );
    }
    if (!['DAILY', 'LIFETIME'].includes(spec.budget?.type)) {
      throw new AdsProviderError(
        'Choose a daily or a lifetime budget',
        'INVALID'
      );
    }
    if (spec.budget.type === 'LIFETIME' && !spec.schedule?.endTime) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
    }

    return {
      goal,
      goalType: spec.budget.type === 'DAILY' ? 'DAILY_SPEND' : 'LIFETIME_SPEND',
      budget: RedditAdsProvider.micros(spec.budget.amount),
      start: RedditAdsProvider.utc(spec.schedule?.startTime),
      end: RedditAdsProvider.utc(spec.schedule?.endTime),
      targeting: RedditAdsProvider.targetingSpec(spec.targeting),
      categories: RedditAdsProvider.categories(spec.declarations),
      ...(await this.measurement(
        accessToken,
        account,
        spec.goal,
        spec.conversion
      )),
    };
  }

  // Every ad group needs a Pixel ("conversion_pixel_id is required for all
  // ad groups starting July 13th, 2026"). Leads and sales optimize for the
  // event chosen, and use its Pixel. A conversion is what leads and sales
  // count (the interface), other goals take none: they use the ad account's
  // Pixel when it has exactly one, Reddit leaves no other way. With several
  // Postiz doesn't pick one.
  private async measurement(
    accessToken: string,
    account: AdsAccountReference,
    goal: AdsGoal,
    conversion?: AdsConversionSpec
  ): Promise<{ pixelId: string; event?: string }> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    const events = RedditAdsProvider.goals[goal]?.events;
    if (conversion?.leadFormId) {
      throw new AdsProviderError(
        'Reddit lead forms are no longer available, choose a Pixel event',
        'INVALID'
      );
    }
    if (conversion?.eventId && !events) {
      throw new AdsProviderError(
        'Only leads and sales campaigns take a conversion event',
        'INVALID'
      );
    }
    if (events && !conversion?.eventId) {
      throw new AdsProviderError(
        'Choose the conversion event this campaign optimizes for',
        'INVALID'
      );
    }

    const pixels = (await this.paginate(`${path}/pixels`, accessToken)).map(
      (pixel: any) => String(pixel?.id || '')
    );

    if (conversion?.eventId) {
      const at = conversion.eventId.lastIndexOf(':');
      const pixelId = conversion.eventId.slice(0, at);
      const event = conversion.eventId.slice(at + 1);
      if (at < 1 || !pixels.includes(pixelId)) {
        throw new AdsProviderError(
          'This conversion event is not one of the ad account',
          'INVALID'
        );
      }
      if (!events!.includes(event)) {
        throw new AdsProviderError(
          'This conversion event is not available for this goal',
          'INVALID'
        );
      }
      return { pixelId, event };
    }

    if (!pixels.length) {
      throw new AdsProviderError(
        'Reddit needs a Pixel on every ad group: set up the Reddit Pixel in Reddit Events Manager first',
        'INVALID'
      );
    }
    if (pixels.length > 1) {
      throw new AdsProviderError(
        'This ad account has several Reddit Pixels and Reddit needs one on every ad group; Postiz does not choose one for you, create this campaign in Reddit Ads Manager',
        'INVALID'
      );
    }
    return { pixelId: pixels[0] };
  }

  // campaign > ad group (budget, schedule, audience, Pixel) > ad (the post),
  // all PAUSED: Reddit runs what it creates as ACTIVE unless told. The
  // campaign has no budget optimization, the ad group holds the budget. What
  // was created is deleted again when a later step fails; the post made for
  // the ad stays, the Ads API has no way to delete a post (only to edit it).
  private async createTree(
    accessToken: string,
    account: AdsAccountReference,
    name: string,
    plan: Awaited<ReturnType<RedditAdsProvider['plan']>>,
    ad: { postId: string; link?: string }
  ): Promise<AdsCreated> {
    const path = RedditAdsProvider.accountPath(account.externalId);
    const created: AdsCreated['entities'] = [];

    try {
      const campaign = await this.request(`${path}/campaigns`, accessToken, {
        method: 'POST',
        body: {
          data: {
            name,
            objective: plan.goal.objective,
            configured_status: 'PAUSED',
            special_ad_categories: plan.categories,
            is_campaign_budget_optimization: false,
          },
        },
      });
      const campaignId = String(campaign?.data?.id || '');
      if (!campaignId) {
        throw new AdsProviderError('Reddit did not create the campaign');
      }
      created.push({ level: 'CAMPAIGN', id: campaignId });

      const adGroup = await this.request(`${path}/ad_groups`, accessToken, {
        method: 'POST',
        body: {
          data: {
            name,
            campaign_id: campaignId,
            configured_status: 'PAUSED',
            bid_strategy: 'BIDLESS',
            bid_type: plan.goal.bidType,
            ...(plan.goal.optimization || plan.event
              ? { optimization_goal: plan.goal.optimization || plan.event }
              : {}),
            ...(plan.event
              ? {
                  view_through_conversion_type: 'SEVEN_DAY_CLICKS_ONE_DAY_VIEW',
                }
              : {}),
            goal_type: plan.goalType,
            goal_value: plan.budget,
            // no start: now (Reddit needs a start with an end)
            start_time: plan.start || RedditAdsProvider.instant(Date.now()),
            ...(plan.end ? { end_time: plan.end } : {}),
            targeting: plan.targeting,
            conversion_pixel_id: plan.pixelId,
          },
        },
      });
      const adGroupId = String(adGroup?.data?.id || '');
      if (!adGroupId) {
        throw new AdsProviderError('Reddit did not create the ad group');
      }
      created.push({ level: 'ADSET', id: adGroupId });

      created.push({
        level: 'AD',
        id: await this.createAdRow(accessToken, path, {
          name,
          adGroupId,
          postId: ad.postId,
          link: ad.link,
        }),
      });

      return { entities: created };
    } catch (err) {
      const campaign = created.find((c) => c.level === 'CAMPAIGN');
      if (campaign) {
        await this.request(`/campaigns/${campaign.id}`, accessToken, {
          method: 'PATCH',
          body: { data: { configured_status: 'DELETED' } },
        }).catch(() => undefined);
      }
      throw err;
    }
  }

  // a PAUSED ad of a post in an ad group; click_url is where the ad sends
  // people, Reddit asks for it on image, video and carousel ads
  private async createAdRow(
    accessToken: string,
    path: string,
    ad: { name: string; adGroupId: string; postId: string; link?: string }
  ): Promise<string> {
    const row = await this.request(`${path}/ads`, accessToken, {
      method: 'POST',
      body: {
        data: {
          ad_group_id: ad.adGroupId,
          name: ad.name,
          post_id: ad.postId,
          configured_status: 'PAUSED',
          ...(ad.link ? { click_url: ad.link } : {}),
        },
      },
    });
    const id = String(row?.data?.id || '');
    if (!id) {
      throw new AdsProviderError('Reddit did not create the ad');
    }
    return id;
  }

  // a post made for an ad, under a profile. Reddit makes it in a job
  // (downloading the media), checked until it ends. A post that can't be
  // made isn't retried here: the job may still finish later.
  private async newPost(
    accessToken: string,
    profileId: string,
    creative: Record<string, any>,
    allowComments: boolean
  ): Promise<string> {
    RedditAdsProvider.checkId(profileId);
    const started = await this.request(
      `/profiles/${profileId}/structured_posts/jobs`,
      accessToken,
      {
        method: 'POST',
        body: { data: { allow_comments: allowComments, creative } },
      }
    );

    let job = started?.data;
    for (let check = 0; check < RedditAdsProvider.postChecks; check++) {
      if (job?.status === 'SUCCESS' && job.post_id) {
        return String(job.post_id);
      }
      if (job?.status === 'CLIENT_ERROR') {
        const message = String(job.error_message || '');
        throw new AdsProviderError(
          message || 'Reddit refused the post of the ad',
          RedditAdsProvider.refusal(message)
        );
      }
      if (job?.status === 'SERVER_ERROR') {
        throw new AdsProviderError(
          'Reddit could not make the post of the ad, please try again later',
          'OTHER',
          true
        );
      }
      if (!job?.id || !/^[A-Za-z0-9_-]+$/.test(String(job.id))) {
        throw new AdsProviderError('Reddit did not start the post of the ad');
      }
      await new Promise((resolve) =>
        setTimeout(resolve, RedditAdsProvider.postInterval)
      );
      job = (
        await this.request(`/structured_posts/jobs/${job.id}`, accessToken)
      )?.data;
    }
    throw new AdsProviderError(
      'Reddit is still preparing the post of the ad, please try again in a few minutes'
    );
  }

  private async profiles(accessToken: string, account: AdsAccountReference) {
    const path = RedditAdsProvider.accountPath(account.externalId);
    return (await this.paginate(`${path}/profiles`, accessToken)).filter(
      (profile: any) => profile?.id
    );
  }

  // the profile chosen for a new ad, one of the ad account's
  private async profile(
    accessToken: string,
    account: AdsAccountReference,
    identityId: string
  ) {
    const found = (await this.profiles(accessToken, account)).find(
      (profile: any) => String(profile.id) === identityId
    );
    if (!found) {
      throw new AdsProviderError(
        'Choose the Reddit profile the ad is posted as',
        'INVALID'
      );
    }
    return String(found.id);
  }

  // the profile of the Reddit account that published a post (t2_<id>)
  private async authorProfile(
    accessToken: string,
    account: AdsAccountReference,
    accountId: string
  ) {
    const author = accountId.startsWith('t2_') ? accountId : `t2_${accountId}`;
    const found = (await this.profiles(accessToken, account)).find(
      (profile: any) => String(profile.reddit_user_id) === author
    );
    if (!found) {
      throw new AdsProviderError(
        'The Reddit account that published this post is not a profile of this ad account, add it in Reddit Ads Manager first',
        'INVALID'
      );
    }
    return String(found.id);
  }

  // a campaign, ad group or ad of the ad account as Reddit returns it, read
  // through the ad account's list so another account's id finds nothing
  private async row(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    RedditAdsProvider.checkId(id);
    const path = RedditAdsProvider.accountPath(account.externalId);
    const answer = await this.request(
      `${path}/${RedditAdsProvider.levelPaths[level]}`,
      accessToken,
      { query: { id: [id] } }
    );
    const row = RedditAdsProvider.list(answer?.data).find(
      (r: any) => String(r?.id) === id
    );
    if (!row) {
      throw new AdsProviderError(
        `This ${this.capabilities().levels[
          level
        ].toLowerCase()} was not found in the ad account`,
        'INVALID'
      );
    }
    return row;
  }

  // ad groups of the ad account by id, read 100 at a time
  private async adGroupsById(
    accessToken: string,
    account: AdsAccountReference,
    ids: string[]
  ) {
    const path = `${RedditAdsProvider.accountPath(
      account.externalId
    )}/ad_groups`;
    const unique = [...new Set(ids.map(String))].filter((id) =>
      /^[A-Za-z0-9_-]+$/.test(id)
    );
    const adGroups = new Map<string, any>();
    for (let i = 0; i < unique.length; i += RedditAdsProvider.idsPerRequest) {
      for (const row of await this.paginate(path, accessToken, {
        id: unique.slice(i, i + RedditAdsProvider.idsPerRequest),
      })) {
        if (row?.id) {
          adGroups.set(String(row.id), row);
        }
      }
    }
    return adGroups;
  }

  // what one campaign, ad group or ad counts as its result; reading it also
  // makes sure it is one of the ad account's
  private async resultOfEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    const row = await this.row(accessToken, account, level, id);
    if (level === 'CAMPAIGN') {
      return RedditAdsProvider.campaignResult(
        row,
        RedditAdsProvider.conversionObjectives.includes(row.objective)
          ? await this.paginate(
              `${RedditAdsProvider.accountPath(account.externalId)}/ad_groups`,
              accessToken,
              { campaign_id: String(row.id) }
            )
          : []
      );
    }
    return RedditAdsProvider.adGroupResult(
      level === 'ADSET'
        ? row
        : await this.row(accessToken, account, 'ADSET', String(row.ad_group_id))
    );
  }

  // the posts of ads, a few at a time; an ad whose post can't be read keeps
  // its link only
  private async creatives(accessToken: string, ads: any[]) {
    const creatives = new Map<string, AdsCreativePreview>();
    const list = ads.filter(
      (ad) => ad?.id && /^[A-Za-z0-9_-]+$/.test(String(ad.post_id || ''))
    );
    for (let i = 0; i < list.length; i += RedditAdsProvider.creativesAtOnce) {
      await Promise.all(
        list.slice(i, i + RedditAdsProvider.creativesAtOnce).map(async (ad) => {
          try {
            const post = await this.request(
              `/structured_posts/${ad.post_id}`,
              accessToken
            );
            creatives.set(
              String(ad.id),
              RedditAdsProvider.creative(post?.data, ad)
            );
          } catch (err) {
            if (err instanceof AdsTokenError) {
              throw err;
            }
          }
        })
      );
    }
    return creatives;
  }

  // the attribution windows of the ad account, every count of actions comes
  // with them
  private async attributionOf(
    accessToken: string,
    account: AdsAccountReference
  ) {
    const answer = await this.request(
      RedditAdsProvider.accountPath(account.externalId),
      accessToken
    );
    return RedditAdsProvider.attribution(answer?.data);
  }

  // The rows of a report for the range, in the ad account's days. With a
  // DATE breakdown Reddit counts the days in the time_zone_id sent; without
  // one the hours sent are UTC moments (Add Adaptive Time Zone Parameters).
  // Totals are asked from the ad account's midnights, which works for time
  // zones of whole hours (a report takes YYYY-MM-DDTHH:00:00Z); for others
  // the days are asked and added up, without reach. How Reddit reads the
  // hours sent with a time zone isn't documented: the days asked start a day
  // before and end a day after, and only the days of the range are kept.
  // Days older than Reddit keeps aren't asked.
  private async report(
    accessToken: string,
    account: AdsAccountReference,
    asked: AdsDateRange,
    breakdowns: string[],
    options: { daily?: boolean; filter?: string } = {}
  ): Promise<any[]> {
    RedditAdsProvider.checkRange(asked);
    const path = `${RedditAdsProvider.accountPath(account.externalId)}/reports`;
    const timeZone = RedditAdsProvider.timezone(account.timezoneName);
    const range = RedditAdsProvider.kept(asked, timeZone);
    if (!range) {
      return [];
    }
    const hour = RedditAdsProvider.hour;
    // nothing is asked past the coming hour
    const now = Math.ceil(Date.now() / hour) * hour;
    const base = {
      fields: RedditAdsProvider.reportFields,
      ...(options.filter ? { filter: options.filter } : {}),
    };
    const rowsOf = (answer: any) =>
      RedditAdsProvider.list(answer?.data?.metrics);

    if (!options.daily) {
      const start = RedditAdsProvider.midnight(range.from, timeZone);
      const end = Math.min(
        RedditAdsProvider.midnight(
          RedditAdsProvider.shift(range.to, 1),
          timeZone
        ),
        now
      );
      if (start % hour === 0 && end % hour === 0) {
        if (!(start < end)) {
          return [];
        }
        return this.postPages(
          path,
          accessToken,
          {
            data: {
              ...base,
              ...(breakdowns.length ? { breakdowns } : {}),
              starts_at: RedditAdsProvider.reportTime(start),
              ends_at: RedditAdsProvider.reportTime(end),
            },
          },
          rowsOf
        );
      }
    }

    const start = Date.parse(
      `${RedditAdsProvider.shift(range.from, -1)}T00:00:00Z`
    );
    const end = Math.min(
      Date.parse(`${RedditAdsProvider.shift(range.to, 2)}T00:00:00Z`),
      now
    );
    if (!(start < end)) {
      return [];
    }
    const rows = await this.postPages(
      path,
      accessToken,
      {
        data: {
          ...base,
          breakdowns: [...breakdowns, 'DATE'],
          starts_at: RedditAdsProvider.reportTime(start),
          ends_at: RedditAdsProvider.reportTime(end),
          ...(timeZone !== 'UTC' ? { time_zone_id: timeZone } : {}),
        },
      },
      rowsOf
    );
    return rows
      .map((row: any) => ({
        ...row,
        date: String(row?.date || '').slice(0, 10),
      }))
      .filter((row: any) => row.date >= range.from && row.date <= range.to);
  }

  // the login behind a token
  private async details(
    token: any,
    refreshToken: string
  ): Promise<AdsAuthDetails> {
    const me = (await this.request('/me', token.access_token))?.data || {};
    const id = String(me.id || me.reddit_user_id || '');
    if (!id) {
      throw new AdsProviderError('Reddit did not return the login');
    }
    return {
      id,
      name: me.reddit_username ? `u/${me.reddit_username}` : id,
      picture: '',
      accessToken: token.access_token,
      // a refresh can return a new refresh token, the old one is kept otherwise
      refreshToken: token.refresh_token || refreshToken,
      expiresIn: RedditAdsProvider.expiresIn(token.expires_in),
      scopes: String(token.scope || '')
        .split(/[\s,]+/)
        .filter(Boolean),
    };
  }

  private async token(params: Record<string, string>) {
    let response: Response;
    try {
      response = await fetch('https://www.reddit.com/api/v1/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': RedditAdsProvider.userAgent,
          Authorization: `Basic ${Buffer.from(
            `${RedditAdsProvider.clientId()}:${RedditAdsProvider.clientSecret()}`
          ).toString('base64')}`,
        },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(RedditAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'Reddit did not answer, please try again',
        'OTHER',
        true
      );
    }

    // Reddit answers some refusals with a 200 and an error (invalid_grant)
    const body = await response.json().catch(() => ({}));
    if (response.ok && body?.access_token && !body?.error) {
      return body;
    }

    // limited or down: the login stays, it's tried again later
    if (response.status === 429 || response.status >= 500) {
      throw RedditAdsProvider.error(response.status, body);
    }

    const message = RedditAdsProvider.message(body);
    // a refresh token that is refused (revoked, or the app was removed)
    // means connecting again
    if (params.grant_type === 'refresh_token') {
      throw new AdsTokenError(message || 'Invalid refresh token');
    }
    throw new AdsProviderError(
      message || 'Reddit refused the login, please try again',
      'INVALID'
    );
  }

  private async paginate(
    path: string,
    accessToken: string,
    query: Record<string, string | string[]> = {}
  ) {
    const rows: any[] = [];
    let answer = await this.request(path, accessToken, {
      query: { ...query, 'page.size': RedditAdsProvider.pageSize },
    });
    rows.push(...RedditAdsProvider.list(answer?.data));
    for (let page = 1; page < RedditAdsProvider.maxPages; page++) {
      const next = RedditAdsProvider.nextUrl(answer?.pagination?.next_url);
      if (!next) {
        break;
      }
      // next_url carries the whole query
      answer = await this.request(next, accessToken);
      rows.push(...RedditAdsProvider.list(answer?.data));
    }
    if (RedditAdsProvider.nextUrl(answer?.pagination?.next_url)) {
      throw AdsProviderAbstract.incompleteList();
    }
    return rows;
  }

  // the pages of a POST that lists (reports, history): the next page is the
  // same body sent to next_url
  private async postPages(
    path: string,
    accessToken: string,
    body: any,
    rowsOf: (answer: any) => any[]
  ) {
    const rows: any[] = [];
    let answer = await this.request(path, accessToken, {
      method: 'POST',
      query: { 'page.size': RedditAdsProvider.pageSize },
      body,
    });
    rows.push(...rowsOf(answer));
    for (let page = 1; page < RedditAdsProvider.maxPages; page++) {
      const next = RedditAdsProvider.nextUrl(answer?.pagination?.next_url);
      if (!next) {
        break;
      }
      answer = await this.request(next, accessToken, { method: 'POST', body });
      rows.push(...rowsOf(answer));
    }
    if (RedditAdsProvider.nextUrl(answer?.pagination?.next_url)) {
      throw AdsProviderAbstract.incompleteList();
    }
    return rows;
  }

  // a path of the API, or a next_url already checked by nextUrl()
  private async request(
    path: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST' | 'PATCH';
      // a list is sent comma separated, as Reddit's filters take it
      query?: Record<string, string | string[]>;
      body?: any;
    } = {}
  ) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query || {})) {
      query.set(key, [value].flat().join(','));
    }
    const search = query.toString();
    const url = path.startsWith(`${RedditAdsProvider.origin}/`)
      ? path
      : `${RedditAdsProvider.api}${path}`;

    let response: Response;
    try {
      response = await fetch(
        `${url}${search ? `${url.includes('?') ? '&' : '?'}${search}` : ''}`,
        {
          method: options.method || 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'User-Agent': RedditAdsProvider.userAgent,
            Accept: 'application/json',
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          signal: AbortSignal.timeout(RedditAdsProvider.timeout),
        }
      );
    } catch (err) {
      throw new AdsProviderError(
        'Reddit did not answer, please try again',
        'OTHER',
        true
      );
    }

    return RedditAdsProvider.answer(response);
  }
}
