import { createHmac, randomBytes } from 'crypto';
import { TwitterApi } from 'twitter-api-v2';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAccountStatus,
  AdsActionCount,
  AdsActionType,
  AdsAttribution,
  AdsAudience,
  AdsAuthDetails,
  AdsBoostSpec,
  AdsBudget,
  AdsAdSpec,
  AdsCampaign,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsConversionEvent,
  AdsCreated,
  AdsCreativeMedia,
  AdsCreativePreview,
  AdsCreativeSpec,
  AdsDateRange,
  AdsEntity,
  AdsEntityChange,
  AdsDelivery,
  AdsEntityStatus,
  AdsGoal,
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

// X Ads API v12 (https://docs.x.com/x-ads-api), still the newest version
// (https://docs.x.com/x-ads-api/fundamentals/versioning). It uses the X
// channel's app (X_API_KEY / X_API_SECRET), which needs Ads API access
// approved by X (the "Ads API Access Form") and <FRONTEND_URL>/ads/connect/x
// as a callback URL.
// Requests are signed with OAuth 1.0a, which X retires on January 31, 2027
// (https://docs.x.com/x-ads-api/fundamentals/making-authenticated-requests).
// Until that date every stored token:secret can be exchanged for an OAuth 2.0
// token pair from the server, without asking anyone to connect again, and the
// Ads API takes those Bearer tokens (scopes ads.read ads.write). After it,
// signed requests fail and the exchange is gone too
// (https://docs.x.com/fundamentals/authentication/oauth-2-0/oauth-1-0a-token-exchange).
// X and Reddit are the strictest networks for ads writes
@AdsProvider({ provider: 'x', maxConcurrentJob: 2, perSecond: 1 })
export class XAdsProvider extends AdsProviderAbstract {
  identifier = 'x';
  name = 'X';

  static readonly version = '12';
  static readonly adsHost = 'https://ads-api.x.com';
  static readonly apiHost = 'https://api.x.com';
  static readonly timeout = 30_000;
  // following `next_cursor` stops there, a login with more is very unusual
  static readonly maxPages = 100;
  static readonly pageSize = '1000';
  // the synchronous stats take up to 7 days and 20 entities per request,
  // active entities up to 90 days
  static readonly statsDays = 7;
  static readonly activityDays = 90;
  static readonly statsIds = 20;
  // the placements the stats can be asked for, one per request; every one
  // an entity can deliver on, or its spend there is never counted (an ad
  // made on ads.x.com can run on the X Audience Platform: PUBLISHER_NETWORK)
  static readonly statsPlacements = [
    'ALL_ON_TWITTER',
    'PUBLISHER_NETWORK',
    'SPOTLIGHT',
    'TREND',
  ];
  // conversion metrics are asked for apart from the others ("Best
  // Practices" of https://docs.x.com/x-ads-api/analytics)
  static readonly statsGroups = 'ENGAGEMENT,BILLING,VIDEO';
  static readonly conversionGroup = 'WEB_CONVERSION';
  // tweet_image takes up to 5 MB
  static readonly maxImageBytes = 5 * 1024 * 1024;
  // A promoted video is mp4 or mov, up to 500 MB, uploaded with
  // media_category amplify_video ("Promoted Video" in
  // https://docs.x.com/x-ads-api/creatives), in segments of at most 5 MB
  // (https://docs.x.com/x-api/media/quickstart/media-upload-chunked)
  static readonly maxVideoBytes = 500 * 1024 * 1024;
  static readonly videoSegmentBytes = 4 * 1024 * 1024;
  // by content type, or by the file's extension when it has none
  static readonly videoTypes: Record<string, string> = {
    'video/mp4': 'video/mp4',
    'video/quicktime': 'video/quicktime',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
  };
  // about 3 minutes of processing, then the person tries again
  static readonly videoChecks = 36;
  static readonly videoInterval = 5_000;
  static readonly day = 24 * 60 * 60 * 1000;
  // X keeps whole seconds and its clock isn't ours: what was made up to a
  // minute before `since` still counts as made by the create (findCreated)
  static readonly createdLeeway = 60_000;

  // Money is in micros (5.50 USD is 5500000) and has to be a multiple of the
  // currency's smallest unit: two decimals for most, none for these, three
  // for those (https://docs.x.com/x-ads-api/fundamentals/currency)
  static readonly noDecimals = ['VND', 'KRW', 'CLP', 'JPY'];
  static readonly threeDecimals = ['KWD', 'IQD', 'BHD', 'TND'];

  // How each goal is set up on a line item. Sales and leads are website
  // conversions: a WEBSITE_CLICKS line item optimized for a conversion event
  // (goal WEBSITE_CONVERSIONS with a primary_web_event_tag,
  // https://docs.x.com/x-ads-api/campaign-management/reference#post-accounts-account-id-line-items
  // and https://docs.x.com/x-ads-api/guides/create-a-dpa-campaign)
  static readonly objectives: Record<
    AdsGoal,
    { objective: string; goal?: string }
  > = {
    AWARENESS: { objective: 'REACH' },
    TRAFFIC: { objective: 'WEBSITE_CLICKS' },
    ENGAGEMENT: { objective: 'ENGAGEMENTS' },
    VIDEO_VIEWS: { objective: 'VIDEO_VIEWS' },
    LEADS: { objective: 'WEBSITE_CLICKS', goal: 'WEBSITE_CONVERSIONS' },
    SALES: { objective: 'WEBSITE_CLICKS', goal: 'WEBSITE_CONVERSIONS' },
  };

  // the goal a line item's objective maps back to (website conversions by
  // the action of their conversion event, conversionGoals)
  static readonly goals: Record<string, AdsGoal> = {
    REACH: 'AWARENESS',
    WEBSITE_CLICKS: 'TRAFFIC',
    ENGAGEMENTS: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEWS',
    PREROLL_VIEWS: 'VIDEO_VIEWS',
  };

  // What a line item counts as its result, by what it optimizes for (its
  // `goal`), and which number of the stats that is. Video bid units count
  // their own kind of view ("VIDEO" metrics of
  // https://docs.x.com/x-ads-api/analytics).
  static readonly results: Record<
    string,
    {
      type: 'LINK_CLICK' | 'ENGAGEMENT' | 'VIDEO_VIEW' | 'IMPRESSION';
      count:
        | 'impressions'
        | 'linkClicks'
        | 'engagements'
        | 'videoViews'
        | 'video3s100pct'
        | 'video6s'
        | 'video15s';
    }
  > = {
    LINK_CLICKS: { type: 'LINK_CLICK', count: 'linkClicks' },
    ENGAGEMENT: { type: 'ENGAGEMENT', count: 'engagements' },
    MAX_REACH: { type: 'IMPRESSION', count: 'impressions' },
    VIDEO_VIEW: { type: 'VIDEO_VIEW', count: 'videoViews' },
    VIEW_3S_100PCT: { type: 'VIDEO_VIEW', count: 'video3s100pct' },
    VIEW_6S: { type: 'VIDEO_VIEW', count: 'video6s' },
    VIEW_15S: { type: 'VIDEO_VIEW', count: 'video15s' },
  };

  // a line item without a goal optimizes for its objective's default
  static readonly objectiveResults: Record<string, string> = {
    REACH: 'MAX_REACH',
    WEBSITE_CLICKS: 'LINK_CLICKS',
    ENGAGEMENTS: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEW',
  };

  // The WEB_CONVERSION metrics, by the action they count. The others (sign
  // ups aside, downloads, content views, searches...) have no action of
  // their own, they are left out rather than added to another one.
  static readonly conversions: Record<string, AdsActionType> = {
    conversion_purchases: 'PURCHASE',
    conversion_sign_ups: 'REGISTRATION',
    conversion_add_to_carts: 'ADD_TO_CART',
    conversion_checkouts_initiated: 'CHECKOUT',
    conversion_site_visits: 'LANDING_PAGE_VIEW',
    conversion_custom: 'CONVERSION',
  };

  // the type of a conversion event (web event tag), as the action it counts
  static readonly eventTypes: Record<string, AdsActionType> = {
    PURCHASE: 'PURCHASE',
    SIGN_UP: 'REGISTRATION',
    ADD_TO_CART: 'ADD_TO_CART',
    CHECKOUT_INITIATED: 'CHECKOUT',
    SITE_VISIT: 'LANDING_PAGE_VIEW',
    CUSTOM: 'CONVERSION',
  };

  // the goal of a website conversions line item, by its event's action
  static readonly conversionGoals: Partial<Record<AdsActionType, AdsGoal>> = {
    PURCHASE: 'SALES',
    ADD_TO_CART: 'SALES',
    CHECKOUT: 'SALES',
    REGISTRATION: 'LEADS',
  };

  // X counts the conversions of each conversion event within that event's
  // own windows after an engagement and after a view (click_window and
  // view_through_window, set on ads.x.com); attribution() gives the days
  // when every event of the ad account uses the same
  static readonly defaultAttribution: AdsAttribution = {
    label:
      "Each X conversion event's own window after an engagement and after a view",
  };

  // The Ads API error codes that say more than their HTTP status
  // (https://docs.x.com/x-ads-api/fundamentals/error-codes-and-responses)
  static readonly errorCodes: Record<string, AdsProviderErrorCode> = {
    TOO_MANY_REQUESTS: 'RATE_LIMITED',
    TWEET_RATE_LIMIT_EXCEEDED: 'RATE_LIMITED',
    TWEET_IS_SPAM: 'POLICY',
    MALWARE_STATUS: 'POLICY',
    GENERIC_TWEET_ERROR: 'POLICY',
    CURRENT_USER_SUSPENDED: 'POLICY',
    ACCOUNT_LOCKED_OUT: 'POLICY',
    FUNDING_INSTRUMENT_EXCEEDS_AVAILABLE_CREDIT_LIMIT: 'INVALID',
  };

  // custom audiences' audience_type, as the interface names the kinds
  static readonly audienceTypes: Record<string, string> = {
    CRM: 'customer_list',
    WEB: 'website',
    MOBILE: 'app',
    FLEXIBLE: 'combined',
  };

  // location_type of the targeting options (the search returns the plural,
  // the targeting criteria the singular)
  static readonly locationTypes: Record<string, string> = {
    COUNTRIES: 'country',
    COUNTRY: 'country',
    REGIONS: 'region',
    REGION: 'region',
    METROS: 'metro',
    METRO: 'metro',
    CITIES: 'city',
    CITY: 'city',
    POSTAL_CODES: 'postal_code',
    POSTAL_CODE: 'postal_code',
  };

  // GENDER targeting values
  static readonly genders: Record<'male' | 'female', string> = {
    male: '1',
    female: '2',
  };

  // X targets one age bucket per line item, and the current reference no
  // longer lists the buckets, so ages aren't offered (capabilities). 13 is
  // the youngest X serves, 65 the interface's "and over".
  static readonly ageRange = { min: 13, max: 65 };

  // where each level lives under the ad account
  static readonly levelPaths: Record<AdsLevel, string> = {
    CAMPAIGN: 'campaigns',
    ADSET: 'line_items',
    AD: 'promoted_tweets',
  };

  // the entity each level is in the stats
  static readonly statsEntities: Record<
    AdsLevel,
    'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET'
  > = {
    CAMPAIGN: 'CAMPAIGN',
    ADSET: 'LINE_ITEM',
    AD: 'PROMOTED_TWEET',
  };

  // the counts of emptySum, added up the same way
  static readonly counts = [
    'micros',
    'impressions',
    'clicks',
    'linkClicks',
    'engagements',
    'videoViews',
    'video3s100pct',
    'video6s',
    'video15s',
  ] as const;

  static appKey() {
    return process.env.X_API_KEY || '';
  }

  static appSecret() {
    return process.env.X_API_SECRET || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/x`;
  }

  static adsUrl(path: string) {
    return `${XAdsProvider.adsHost}/${XAdsProvider.version}${path}`;
  }

  // RFC 3986, what the OAuth 1.0a signature needs (encodeURIComponent leaves
  // !'()* alone)
  static percent(value: string) {
    return encodeURIComponent(value).replace(
      /[!'()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
    );
  }

  // the query string sent is encoded like the signed one
  static query(params: Record<string, string>) {
    return Object.keys(params)
      .map(
        (key) =>
          `${XAdsProvider.percent(key)}=${XAdsProvider.percent(params[key])}`
      )
      .join('&');
  }

  // the connection keeps the user's token and token secret as token:secret
  static tokens(accessToken: string) {
    const index = (accessToken || '').indexOf(':');
    if (index < 1) {
      throw new AdsTokenError('Invalid token');
    }
    return {
      token: accessToken.slice(0, index),
      secret: accessToken.slice(index + 1),
    };
  }

  // OAuth 1.0a HMAC-SHA1 header ("Creating a signature"): the query and form
  // parameters are signed, a JSON body isn't
  static authorization(
    method: string,
    url: string,
    params: Record<string, string>,
    token: string,
    secret: string,
    nonce = randomBytes(16).toString('hex'),
    timestamp = String(Math.floor(Date.now() / 1000))
  ) {
    const oauth: Record<string, string> = {
      oauth_consumer_key: XAdsProvider.appKey(),
      oauth_nonce: nonce,
      oauth_signature_method: 'HMAC-SHA1',
      oauth_timestamp: timestamp,
      oauth_token: token,
      oauth_version: '1.0',
    };

    const signed: Record<string, string> = { ...params, ...oauth };
    const parameters = Object.keys(signed)
      .map((key) => [
        XAdsProvider.percent(key),
        XAdsProvider.percent(signed[key]),
      ])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join('&');

    const base = [
      method.toUpperCase(),
      XAdsProvider.percent(url),
      XAdsProvider.percent(parameters),
    ].join('&');

    oauth.oauth_signature = createHmac(
      'sha1',
      `${XAdsProvider.percent(XAdsProvider.appSecret())}&${XAdsProvider.percent(
        secret
      )}`
    )
      .update(base)
      .digest('base64');

    return (
      'OAuth ' +
      Object.keys(oauth)
        .sort()
        .map(
          (key) =>
            `${XAdsProvider.percent(key)}="${XAdsProvider.percent(oauth[key])}"`
        )
        .join(', ')
    );
  }

  // Ads API errors are in `errors` (batch items in `operation_errors`), the
  // X API v2 ones in `errors`, `detail` or `title`
  static errorMessage(body: any): string | undefined {
    const operation = (body?.operation_errors || [])
      .flat()
      .find((error: any) => error?.message);
    return (
      body?.errors?.[0]?.message ||
      operation?.message ||
      body?.detail ||
      body?.title ||
      undefined
    );
  }

  // What kind of refusal an answer is: its error code when X has one that
  // says more, otherwise its HTTP status
  static errorCode(status: number, code: string): AdsProviderErrorCode {
    if (XAdsProvider.errorCodes[code]) {
      return XAdsProvider.errorCodes[code];
    }
    if (status === 429) {
      return 'RATE_LIMITED';
    }
    if (status === 403) {
      return 'PERMISSION';
    }
    // 402 is the app's own X API credits, 408 and 423 a request X dropped
    if (status >= 400 && status < 500 && ![402, 408, 423].includes(status)) {
      return 'INVALID';
    }
    return 'OTHER';
  }

  // the ad account's id in paths, base36
  static accountPath(externalId: string) {
    if (!/^[a-z0-9]+$/i.test(externalId || '')) {
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return `/accounts/${externalId}`;
  }

  // campaign, line item and promoted tweet ids are base36 too
  static entityId(id: string) {
    if (!/^[a-z0-9]+$/i.test(id || '')) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
    return id;
  }

  // X takes names of 1 to 255 characters, it is sent as it was written
  static entityName(name: string) {
    const value = name ?? '';
    if (!value.trim() || value.length > 255) {
      throw new AdsProviderError(
        'The name has to have 1 to 255 characters',
        'INVALID'
      );
    }
    return value;
  }

  // the post of a new ad is labeled with the ad's name, X keeps 80
  // characters of it (POST accounts/:account_id/tweet `name`)
  static tweetName(name: string) {
    return (name || '').slice(0, 80);
  }

  // the smallest amount of the currency, in micros
  static denomination(currency: string) {
    if (XAdsProvider.noDecimals.includes(currency)) {
      return 1_000_000;
    }
    if (XAdsProvider.threeDecimals.includes(currency)) {
      return 1_000;
    }
    return 10_000;
  }

  // Main unit to micros. An amount finer than the currency's smallest unit
  // is refused, not rounded: X would refuse it (INVALID_DENOMINATION).
  static micros(amount: number, currency: string) {
    const unit = XAdsProvider.denomination(currency);
    const exact = amount * 1_000_000;
    const rounded = Math.round(exact / unit) * unit;
    if (!Number.isFinite(exact) || Math.abs(exact - rounded) > 0.5) {
      throw new AdsProviderError(
        `X takes ${currency} amounts with ${Math.round(
          Math.log10(1_000_000 / unit)
        )} decimals`,
        'INVALID'
      );
    }
    return rounded;
  }

  // micros to the main unit, exactly (three decimals stay three)
  static money(
    micros: number | string | null | undefined,
    currency: string
  ): AdsMoney | undefined {
    const value = Number(micros);
    if (micros === null || micros === undefined || !(value > 0)) {
      return undefined;
    }
    return { amount: value / 1_000_000, currency };
  }

  // X's times (2017-06-29T05:06:57Z) as ISO 8601 UTC with milliseconds
  static iso(value?: string | null) {
    const parsed = Date.parse(value || '');
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
  }

  // Campaigns, line items and promoted tweets. The docs list entity_status
  // ACTIVE, PAUSED and DRAFT; approval_status and reasons_not_servable only
  // show up in examples (ACCEPTED; PAUSED_BY_ADVERTISER, INCOMPLETE, EXPIRED,
  // FUNDING_PROBLEM), so the others are matched by their words.
  // Promoted posts (switchable false) have no switch: they serve while their
  // ad group and campaign are on. Expired, exhausted, halted and draft ones
  // can only be deleted on X, not paused or turned on.
  static status(
    entity: any,
    switchable = true
  ): {
    status: AdsEntityStatus;
    platformStatus: string;
    delivery: AdsDelivery;
  } {
    const own = String(entity?.entity_status || '');
    const ownSwitch =
      switchable && own === 'ACTIVE'
        ? 'ON'
        : switchable && own === 'PAUSED'
        ? 'OFF'
        : null;

    if (entity?.deleted) {
      return {
        status: 'ARCHIVED',
        platformStatus: 'DELETED',
        delivery: { switch: null, state: 'DELETED' },
      };
    }
    if (own === 'DRAFT') {
      return {
        status: 'PAUSED',
        platformStatus: own,
        delivery: { switch: null, state: 'DRAFT' },
      };
    }

    const approval = String(entity?.approval_status || '');
    if (approval && approval !== 'ACCEPTED') {
      const rejected = /REJECT/.test(approval);
      return {
        status: rejected ? 'REJECTED' : 'IN_REVIEW',
        platformStatus: approval,
        delivery: rejected
          ? { switch: ownSwitch, state: 'REJECTED', reason: 'POLICY' }
          : { switch: ownSwitch, state: 'IN_REVIEW' },
      };
    }

    // an entity that doesn't serve says why
    const reasons: string[] = (entity?.reasons_not_servable || []).filter(
      (reason: string) => reason !== 'PAUSED_BY_ADVERTISER'
    );
    const ended =
      !!reasons.length && reasons.every((reason) => reason === 'EXPIRED');

    if (own !== 'ACTIVE') {
      return {
        status: 'PAUSED',
        platformStatus: own || 'PAUSED',
        delivery: ended
          ? { switch: null, state: 'COMPLETED', reason: 'ENDED' }
          : { switch: ownSwitch, state: 'OFF' },
      };
    }

    if (entity?.servable !== false || !reasons.length) {
      const start = Date.parse(entity?.start_time || '');
      return {
        status: 'ACTIVE',
        platformStatus: own,
        delivery: {
          switch: ownSwitch,
          state: start && start > Date.now() ? 'SCHEDULED' : 'ACTIVE',
        },
      };
    }

    const words = reasons.join(' ');
    return {
      // it ran until its end, nothing to fix
      status: ended ? 'PAUSED' : 'ISSUES',
      platformStatus: reasons.join(', '),
      delivery: ended
        ? { switch: null, state: 'COMPLETED', reason: 'ENDED' }
        : {
            switch: /EXHAUST|HALT/.test(words) ? null : ownSwitch,
            state: 'NOT_DELIVERING',
            reason: /FUNDING|PAYMENT|BILLING/.test(words)
              ? 'BILLING'
              : /PARENT|CAMPAIGN|LINE_ITEM/.test(words)
              ? 'PARENT_OFF'
              : /BUDGET|EXHAUST/.test(words)
              ? 'BUDGET_SPENT'
              : 'OTHER',
            text: reasons.join(', '),
          },
    };
  }

  // GET accounts gives approval_status (only ACCEPTED is in the docs), the
  // funding instruments tell whether it can pay for anything
  static accountStatus(account: any, canFund: boolean): AdsAccountStatus {
    const approval = String(account?.approval_status || '');
    if (account?.deleted) {
      return 'CLOSED';
    }
    if (approval === 'ACCEPTED') {
      return canFund ? 'ACTIVE' : 'UNSETTLED';
    }
    return /PENDING|REVIEW/.test(approval) ? 'IN_REVIEW' : 'DISABLED';
  }

  static canFund(instrument: any) {
    return (
      !instrument?.deleted &&
      !instrument?.cancelled &&
      !instrument?.paused &&
      instrument?.able_to_fund !== false &&
      (!instrument?.entity_status || instrument.entity_status === 'ACTIVE') &&
      (!instrument?.end_time || Date.parse(instrument.end_time) > Date.now())
    );
  }

  // WEBSITE_CLICKS as a label: Website clicks
  static objective(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // the action a line item's conversion event (web event tag) counts
  static eventType(tags: any[], tagId: string) {
    const tag = tags.find((t) => String(t?.id) === String(tagId || ''));
    return tag ? XAdsProvider.eventTypes[tag.type] : undefined;
  }

  // the goal a line item maps to, website conversions by their event
  static goalOf(lineItem: any, tags: any[]): AdsGoal | undefined {
    if (lineItem?.goal === 'WEBSITE_CONVERSIONS') {
      const type = XAdsProvider.eventType(tags, lineItem.primary_web_event_tag);
      return type ? XAdsProvider.conversionGoals[type] : undefined;
    }
    return XAdsProvider.goals[lineItem?.objective];
  }

  // What a line item counts as its result: website conversions the action
  // of their conversion event (X's stats count conversions by type, not by
  // event), the others what they optimize for
  static result(
    lineItem: any,
    tags: any[]
  ):
    | {
        type: AdsActionType | 'IMPRESSION';
        count: (sum: ReturnType<typeof XAdsProvider.emptySum>) => number;
      }
    | undefined {
    if (!lineItem) {
      return undefined;
    }
    if (lineItem.goal === 'WEBSITE_CONVERSIONS') {
      const type = XAdsProvider.eventType(tags, lineItem.primary_web_event_tag);
      return type
        ? { type, count: (sum) => sum.actions[type]?.count || 0 }
        : undefined;
    }
    const result =
      XAdsProvider.results[
        lineItem.goal || XAdsProvider.objectiveResults[lineItem.objective]
      ];
    return result
      ? { type: result.type, count: (sum) => sum[result.count] }
      : undefined;
  }

  // the result of line items that all count the same thing (a campaign's)
  static sharedResult(lineItems: any[], tags: any[]) {
    const [first] = lineItems;
    return first &&
      lineItems.every(
        (item) =>
          item.objective === first.objective &&
          item.goal === first.goal &&
          item.primary_web_event_tag === first.primary_web_event_tag
      )
      ? XAdsProvider.result(first, tags)
      : undefined;
  }

  // the windows conversions are counted with: the days, when every
  // conversion event of the ad account uses the same
  static attribution(tags: any[]): AdsAttribution {
    const windows = [
      ...new Set(
        tags.map(
          (tag) =>
            `${Number(tag?.click_window)}:${Number(tag?.view_through_window)}`
        )
      ),
    ];
    const [clickDays, viewDays] = (windows[0] || '').split(':').map(Number);
    if (windows.length !== 1 || !(clickDays > 0) || !(viewDays >= 0)) {
      return XAdsProvider.defaultAttribution;
    }
    return {
      clickDays,
      viewDays,
      label: `${clickDays}-day after engagement, ${viewDays}-day after view`,
    };
  }

  // The targeting options' ids are `${targeting_type}:${targeting_value}`,
  // what a targeting criterion is made of
  static targetingValue(option: AdsTargetingOption, type: string) {
    const prefix = `${type}:`;
    const value = (option?.id || '').startsWith(prefix)
      ? option.id.slice(prefix.length)
      : '';
    if (!value || value.length > 200) {
      throw new AdsProviderError(
        `Invalid targeting: ${option?.name || ''}`,
        'INVALID'
      );
    }
    return value;
  }

  // The targeting criteria of a line item. Saved audiences are left out
  // with operator_type NE, X's negated targeting (POST
  // accounts/:account_id/targeting_criteria); X documents no exclusion of
  // locations, so excluded locations are refused.
  static criteria(targeting: AdsTargeting) {
    if (targeting?.excludedLocations?.length) {
      throw new AdsProviderError(
        "X ad groups can't leave locations out",
        'INVALID'
      );
    }
    // the whole range is everyone, any other age isn't offered on X
    const ages = XAdsProvider.ageRange;
    if (
      (targeting?.ageMin !== undefined && targeting.ageMin !== ages.min) ||
      (targeting?.ageMax !== undefined && targeting.ageMax !== ages.max)
    ) {
      throw new AdsProviderError(
        'X targets ages in fixed buckets, Postiz can only target every age on X',
        'INVALID'
      );
    }

    const criteria: Array<Record<string, string>> = [];
    for (const location of targeting?.locations || []) {
      criteria.push({
        targeting_type: 'LOCATION',
        targeting_value: XAdsProvider.targetingValue(location, 'LOCATION'),
        operator_type: 'EQ',
      });
    }
    for (const interest of targeting?.interests || []) {
      criteria.push({
        targeting_type: 'INTEREST',
        targeting_value: XAdsProvider.targetingValue(interest, 'INTEREST'),
        operator_type: 'EQ',
      });
    }
    for (const [audiences, operator] of [
      [targeting?.audiences, 'EQ'],
      [targeting?.excludedAudiences, 'NE'],
    ] as Array<[AdsTargetingOption[] | undefined, string]>) {
      for (const audience of audiences || []) {
        criteria.push({
          targeting_type: 'CUSTOM_AUDIENCE',
          targeting_value: XAdsProvider.targetingValue(
            audience,
            'CUSTOM_AUDIENCE'
          ),
          operator_type: operator,
        });
      }
    }
    // no gender, or both, is everyone
    const genders = [...new Set(targeting?.genders || [])];
    if (genders.length === 1 && XAdsProvider.genders[genders[0]]) {
      criteria.push({
        targeting_type: 'GENDER',
        targeting_value: XAdsProvider.genders[genders[0]],
        operator_type: 'EQ',
      });
    }
    return criteria;
  }

  // ISO 8601 in UTC, without milliseconds (X's format is %Y-%m-%dT%H:%M:%S%z)
  static time(value: string | number) {
    const parsed = typeof value === 'number' ? value : Date.parse(value);
    if (!Number.isFinite(parsed)) {
      throw new AdsProviderError('Invalid schedule', 'INVALID');
    }
    return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  // the daily budget a lifetime one is spread into (budget), as a launch
  // sets it
  override lifetimeDaily(
    budget: AdsBudget,
    schedule: AdsSchedule | undefined,
    currency: string
  ) {
    if (budget?.type !== 'LIFETIME') {
      return undefined;
    }
    try {
      const times = XAdsProvider.schedule(schedule as AdsSchedule, budget);
      const daily = XAdsProvider.budget(
        budget,
        times,
        currency
      ).daily_budget_amount_local_micro;
      return daily ? Number(daily) / 1_000_000 : undefined;
    } catch (err) {
      return undefined;
    }
  }

  static schedule(schedule: AdsSchedule, budget: AdsBudget) {
    const start = XAdsProvider.time(schedule?.startTime || Date.now());
    const end = schedule?.endTime ? XAdsProvider.time(schedule.endTime) : '';
    if (end && Date.parse(end) <= Date.parse(start)) {
      throw new AdsProviderError(
        'The end has to be after the start',
        'INVALID'
      );
    }
    if (budget?.type === 'LIFETIME' && !end) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
    }
    return { start, end };
  }

  // The campaign keeps the budget (budget_optimization is always LINE_ITEM,
  // and the daily budget is required for most funding instruments). A
  // lifetime budget is spread evenly over the days of the schedule as the
  // daily budget, so it isn't spent on the first day.
  static budget(
    budget: AdsBudget,
    times: { start: string; end: string },
    currency: string
  ) {
    if (!budget || !(budget.amount > 0)) {
      throw new AdsProviderError('Invalid budget', 'INVALID');
    }
    const total = XAdsProvider.micros(budget.amount, currency);
    if (budget.type !== 'LIFETIME') {
      return { daily_budget_amount_local_micro: String(total) };
    }

    const unit = XAdsProvider.denomination(currency);
    const days = Math.max(
      1,
      Math.ceil(
        (Date.parse(times.end) - Date.parse(times.start)) / XAdsProvider.day
      )
    );
    const daily = Math.floor(total / days / unit) * unit;
    return {
      total_budget_amount_local_micro: String(total),
      daily_budget_amount_local_micro: String(daily > 0 ? daily : total),
    };
  }

  static addDays(date: string, days: number) {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  }

  // The range in windows of `size` days, `to` excluded. The stats take
  // dates without a time as midnight in the ad account's timezone (the
  // reference's examples), so no timezone math happens here.
  static windows(range: AdsDateRange, size: number) {
    const windows: Array<{ from: string; to: string }> = [];
    const end = XAdsProvider.addDays(range.to, 1);
    for (
      let from = range.from;
      from < end;
      from = XAdsProvider.addDays(from, size)
    ) {
      const to = XAdsProvider.addDays(from, size);
      windows.push({ from, to: to < end ? to : end });
    }
    return windows;
  }

  static chunks<T>(list: T[], size: number) {
    const chunks: T[][] = [];
    for (let i = 0; i < list.length; i += size) {
      chunks.push(list.slice(i, i + size));
    }
    return chunks;
  }

  // the numbers are added up in micros, and turned into AdsMetrics once
  static emptySum() {
    return {
      micros: 0,
      impressions: 0,
      clicks: 0,
      linkClicks: 0,
      engagements: 0,
      videoViews: 0,
      // the views each video bid unit counts (results of video ad groups)
      video3s100pct: 0,
      video6s: 0,
      video15s: 0,
      // conversions by action, with what they were worth in micros
      actions: {} as Partial<
        Record<AdsActionType, { count: number; micros: number }>
      >,
    };
  }

  static add(
    to: ReturnType<typeof XAdsProvider.emptySum>,
    from: ReturnType<typeof XAdsProvider.emptySum>
  ) {
    for (const key of XAdsProvider.counts) {
      to[key] += from[key];
    }
    for (const [type, action] of Object.entries(from.actions) as Array<
      [AdsActionType, { count: number; micros: number }]
    >) {
      const known = to.actions[type] || { count: 0, micros: 0 };
      to.actions[type] = {
        count: known.count + action.count,
        micros: known.micros + action.micros,
      };
    }
    return to;
  }

  // Day `i` of a window of one stats row: every metric is a series with a
  // value per day, null for none. The WEB_CONVERSION metrics are objects of
  // series: `metric` (every conversion, after an engagement or a view) and
  // `sale_amount`, taken as local micros like every amount of the Ads API
  // (the reference doesn't give its unit).
  static daySum(metrics: any, i: number) {
    const at = (series: any) => Number(series?.[i]) || 0;
    const sum = XAdsProvider.emptySum();
    sum.micros = at(metrics?.billed_charge_local_micro);
    sum.impressions = at(metrics?.impressions);
    sum.clicks = at(metrics?.clicks);
    sum.linkClicks = at(metrics?.url_clicks);
    sum.engagements = at(metrics?.engagements);
    sum.videoViews = at(metrics?.video_total_views);
    sum.video3s100pct = at(metrics?.video_3s100pct_views);
    sum.video6s = at(metrics?.video_6s_views);
    sum.video15s = at(metrics?.video_15s_views);

    for (const [metric, type] of Object.entries(XAdsProvider.conversions)) {
      const conversion = metrics?.[metric];
      const count = conversion?.metric
        ? at(conversion.metric)
        : at(conversion?.post_engagement) + at(conversion?.post_view);
      const micros = at(conversion?.sale_amount);
      if (count || micros) {
        sum.actions[type] = { count, micros };
      }
    }
    return sum;
  }

  static metrics(
    sum: ReturnType<typeof XAdsProvider.emptySum>,
    tags: any[] = [],
    result?: ReturnType<typeof XAdsProvider.result>
  ): AdsMetrics {
    const spend = sum.micros / 1_000_000;
    const actions = (
      [
        { type: 'LINK_CLICK', count: sum.linkClicks },
        { type: 'ENGAGEMENT', count: sum.engagements },
        { type: 'VIDEO_VIEW', count: sum.videoViews },
        ...(
          Object.entries(sum.actions) as Array<
            [AdsActionType, { count: number; micros: number }]
          >
        ).map(([type, action]) => ({
          type,
          count: action.count,
          ...(action.micros > 0 ? { value: action.micros / 1_000_000 } : {}),
        })),
      ] as AdsActionCount[]
    ).filter((action) => action.count > 0);
    const value = (sum.actions.PURCHASE?.micros || 0) / 1_000_000;
    const results = result ? result.count(sum) : undefined;

    return {
      spend,
      impressions: sum.impressions,
      clicks: sum.clicks,
      ctr: sum.impressions ? (sum.clicks / sum.impressions) * 100 : undefined,
      cpc: sum.clicks ? spend / sum.clicks : undefined,
      cpm: sum.impressions ? (spend / sum.impressions) * 1000 : undefined,
      linkClicks: sum.linkClicks,
      videoViews: sum.videoViews,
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
      ...(actions.length || result
        ? { attribution: XAdsProvider.attribution(tags) }
        : {}),
    };
  }

  // a row's days added up
  static total(
    days: Map<string, ReturnType<typeof XAdsProvider.emptySum>> | undefined,
    tags: any[],
    result?: ReturnType<typeof XAdsProvider.result>
  ) {
    return XAdsProvider.metrics(
      [...(days?.values() || [])].reduce(
        (sum, day) => XAdsProvider.add(sum, day),
        XAdsProvider.emptySum()
      ),
      tags,
      result
    );
  }

  isEnabled() {
    return !!XAdsProvider.appKey() && !!XAdsProvider.appSecret();
  }

  // The same 3-legged OAuth 1.0a handshake as the X channel. The connect page
  // sends oauth_token back as the state and oauth_verifier as the code.
  async generateAuthUrl() {
    let link: { url: string; oauth_token: string; oauth_token_secret: string };
    try {
      link = await new TwitterApi({
        appKey: XAdsProvider.appKey(),
        appSecret: XAdsProvider.appSecret(),
      }).generateAuthLink(XAdsProvider.redirectUri(), {
        authAccessType: 'write',
        linkMode: 'authorize',
      });
    } catch (err) {
      throw new AdsProviderError(
        'X did not answer, please try again',
        'OTHER',
        true
      );
    }

    return {
      url: link.url,
      state: link.oauth_token,
      codeVerifier: `${link.oauth_token}:${link.oauth_token_secret}`,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails> {
    const request = XAdsProvider.tokens(params.codeVerifier);

    let login: {
      accessToken: string;
      accessSecret: string;
      userId: string;
      screenName: string;
    };
    try {
      login = await new TwitterApi({
        appKey: XAdsProvider.appKey(),
        appSecret: XAdsProvider.appSecret(),
        accessToken: request.token,
        accessSecret: request.secret,
      }).login(params.code);
    } catch (err) {
      throw new AdsProviderError('Could not connect to X, please try again');
    }

    const accessToken = `${login.accessToken}:${login.accessSecret}`;

    // the name and picture are nice to have, the id comes with the token
    let me: any = {};
    try {
      me =
        (
          await this.request(
            'GET',
            `${XAdsProvider.apiHost}/2/users/me`,
            { 'user.fields': 'profile_image_url' },
            accessToken
          )
        )?.data || {};
    } catch (err) {
      me = {};
    }

    return {
      id: String(login.userId),
      name: me.name || login.screenName,
      picture: me.profile_image_url || '',
      accessToken,
      // OAuth 1.0a tokens don't expire, they're revoked
      refreshToken: '',
      expiresIn: 0,
      scopes: [],
    };
  }

  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    const accounts = await this.paginate('/accounts', {}, accessToken);

    // the currency is the funding instruments', an ad account has none
    return Promise.all(
      accounts
        .filter((account: any) => account?.id)
        .map(async (account: any) => {
          let instruments: any[] = [];
          try {
            instruments = await this.paginate(
              `${XAdsProvider.accountPath(account.id)}/funding_instruments`,
              {},
              accessToken
            );
          } catch (err) {
            if (err instanceof AdsTokenError) {
              throw err;
            }
            // a role that can't see the billing still sees the account
          }

          const funding =
            instruments.find((i) => XAdsProvider.canFund(i)) ||
            instruments.find((i) => !i?.deleted);

          return {
            id: account.id,
            name: account.name || account.id,
            currency: String(funding?.currency || '').toUpperCase(),
            timezoneName: account.timezone || 'UTC',
            status: XAdsProvider.accountStatus(
              account,
              instruments.some((i) => XAdsProvider.canFund(i))
            ),
            platformStatus: account.deleted
              ? 'DELETED'
              : String(account.approval_status || ''),
            business: account.business_name || undefined,
          };
        })
    );
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const path = XAdsProvider.accountPath(account.externalId);

    // the objective and the schedule are on the line items
    const [campaigns, lineItems, { rows, tags }] = await Promise.all([
      this.paginate(`${path}/campaigns`, {}, accessToken),
      this.paginate(`${path}/line_items`, {}, accessToken),
      this.stats(accessToken, path, 'CAMPAIGN', range),
    ]);

    const children = new Map<string, any[]>();
    for (const lineItem of lineItems) {
      children.set(lineItem.campaign_id, [
        ...(children.get(lineItem.campaign_id) || []),
        lineItem,
      ]);
    }

    return campaigns.map((campaign: any) => {
      const items = children.get(campaign.id) || [];
      const starts = items
        .map((item) => item.start_time)
        .filter(Boolean)
        .sort();
      const ends = items.map((item) => item.end_time);
      const currency = campaign.currency || account.currency;

      return {
        id: campaign.id,
        name: campaign.name || campaign.id,
        ...XAdsProvider.status(campaign),
        // every line item of a campaign has the same objective
        objective: XAdsProvider.objective(items[0]?.objective),
        goal: items[0] ? XAdsProvider.goalOf(items[0], tags) : undefined,
        dailyBudget: XAdsProvider.money(
          campaign.daily_budget_amount_local_micro,
          currency
        ),
        lifetimeBudget: XAdsProvider.money(
          campaign.total_budget_amount_local_micro,
          currency
        ),
        startTime: XAdsProvider.iso(starts[0]),
        // a line item without an end runs until it's paused
        stopTime:
          ends.length && ends.every(Boolean)
            ? XAdsProvider.iso(ends.sort().pop())
            : undefined,
        createdAt: XAdsProvider.iso(campaign.created_at),
        metrics: XAdsProvider.total(
          rows.get(campaign.id),
          tags,
          XAdsProvider.sharedResult(items, tags)
        ),
      };
    });
  }

  // Spend isn't available for the ACCOUNT entity, so the account's numbers
  // are its campaigns' added up. One campaign, ad group or promoted post is
  // read on its own, with the result its ad groups count. X splits results
  // (segmentation) only in its asynchronous jobs, which its docs keep out of
  // requests a person waits for (https://docs.x.com/x-ads-api/analytics),
  // so there are no breakdowns.
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options?: AdsResultsOptions
  ): Promise<AdsResults> {
    if (options?.breakdown) {
      throw new AdsProviderError(
        "X can't split results by age, gender or place on request",
        'INVALID'
      );
    }
    const path = XAdsProvider.accountPath(account.externalId);

    let entity: 'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET' = 'CAMPAIGN';
    let filter: Record<string, string> = {};
    let only: string | undefined;
    if (options?.level || options?.entityId) {
      if (!options.level || !options.entityId) {
        throw new AdsProviderError(
          'Choose the campaign, ad group or promoted post',
          'INVALID'
        );
      }
      only = XAdsProvider.entityId(options.entityId);
      entity = XAdsProvider.statsEntities[options.level];
      // active entities filters by campaign or line item, a promoted post
      // by its line item
      filter =
        options.level === 'CAMPAIGN'
          ? { campaign_ids: only }
          : {
              line_item_ids: XAdsProvider.entityId(
                options.level === 'ADSET'
                  ? only
                  : String(
                      (
                        await this.request(
                          'GET',
                          XAdsProvider.adsUrl(
                            `${path}/promoted_tweets/${only}`
                          ),
                          { with_deleted: 'true' },
                          accessToken
                        )
                      )?.data?.line_item_id || ''
                    )
              ),
            };
    }

    const [lineItems, { rows, tags }] = await Promise.all([
      only
        ? this.paginate(
            `${path}/line_items`,
            { ...filter, with_deleted: 'true' },
            accessToken
          )
        : Promise.resolve([]),
      this.stats(accessToken, path, entity, range, filter, only),
    ]);
    // an ad account mixes result types, one entity counts its ad groups'
    const result = XAdsProvider.sharedResult(lineItems, tags);

    const days = new Map<string, ReturnType<typeof XAdsProvider.emptySum>>();
    for (
      let date = range.from;
      date <= range.to;
      date = XAdsProvider.addDays(date, 1)
    ) {
      days.set(date, XAdsProvider.emptySum());
    }
    for (const row of rows.values()) {
      for (const [date, sum] of row) {
        if (days.has(date)) {
          XAdsProvider.add(days.get(date), sum);
        }
      }
    }

    const total = XAdsProvider.emptySum();
    for (const sum of days.values()) {
      XAdsProvider.add(total, sum);
    }

    return {
      currency: account.currency,
      totals: XAdsProvider.metrics(total, tags, result),
      daily: [...days.entries()].map(([date, sum]) => ({
        date,
        ...XAdsProvider.metrics(sum, tags, result),
      })),
    };
  }

  capabilities(): AdsCapabilities {
    const goals: AdsGoal[] = [
      'AWARENESS',
      'TRAFFIC',
      'ENGAGEMENT',
      'VIDEO_VIEWS',
      'LEADS',
      'SALES',
    ];
    return {
      // X's own names: line items are "ad groups" in X Ads
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Promoted post' },
      budgetLevel: 'CAMPAIGN',
      // a new post is text with a picture or a video; sales and leads count
      // a conversion event of the X Pixel (conversionEvents)
      goals,
      // a boosted post keeps its own link
      boost: { sources: ['tweet'], goals, link: false },
      createCampaign: true,
      createAd: true,
      // a promoted post has no status: X can't update promoted tweets
      // ("It is not possible to update (PUT) promoted Tweet entities"), its
      // pause on ads.x.com deletes it. Added to a running ad group it runs.
      adStatus: false,
      // a post can be text only; one picture or one video (four pictures
      // make a grid, not a carousel with a link per card)
      media: { required: false, types: ['image', 'video'], max: 1 },
      metrics: {
        actions: [
          'LINK_CLICK',
          'ENGAGEMENT',
          'VIDEO_VIEW',
          'PURCHASE',
          'REGISTRATION',
          'ADD_TO_CART',
          'CHECKOUT',
          'LANDING_PAGE_VIEW',
          'CONVERSION',
        ],
        attribution: XAdsProvider.defaultAttribution,
        entityResults: true,
        breakdowns: [],
      },
      // Lead Gen forms need cards Postiz doesn't make
      conversions: { leadForms: false, events: true },
      // X campaigns have no end in v12 (their line items do), and X
      // documents no exclusion of locations; a promoted post has no name or
      // end of its own
      edit: {
        CAMPAIGN: { name: true, endTime: false, excludeLocations: false },
        ADSET: { name: true, endTime: true, excludeLocations: false },
        AD: { name: false, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      // line items and promoted tweets are listed for the whole ad account
      listWithoutParent: true,
      // X documents no learning phase
      history: false,
      previews: [],
      reachEstimate: true,
      // custom audiences; X's lookalikes are a targeting type
      // (CUSTOM_AUDIENCE_EXPANDED), not audiences that can be made
      audiences: { read: true, lookalike: false },
      adLibrary: false,
      budgetPacing: 'target',
      budgetTypeLocked: false,
      // the post's limit depends on the X account (longer with Premium), X
      // checks it. Only a video takes a headline, its title (video_title);
      // its description (200) is checked when the ad is made.
      textLimits: { headline: 70 },
      preview: 'feed',
      // X has no archive: DELETE is final
      remove: { verb: 'delete', reversible: false },
      callToActions: [],
      targeting: {
        locationTypes: ['country', 'region', 'metro', 'city', 'postal_code'],
        excludeLocations: false,
        age: false,
        ageRange: XAdsProvider.ageRange,
        genders: true,
        interests: true,
        audiences: true,
      },
      declarations: [],
      notes: [
        'The post has to come from an X account the ad account can promote (its own account, or one X added to it)',
        'A traffic, sales or leads campaign needs a link in the post, a video views campaign a video or GIF',
        "A new post is promoted-only: it isn't shown on the profile or to followers. It can have one picture or one video",
        'Sales and leads campaigns optimize for a conversion event of the X Pixel, made on ads.x.com',
        "Archiving deletes the campaign, ad group or promoted post on X, it can't be undone",
        "A promoted post can't be paused on its own on X, pause its ad group instead",
        'X finalizes the spend within 3 days, until then it is an estimate',
      ],
    };
  }

  // Without a parent: every line item or promoted tweet of the ad account
  async entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string | undefined,
    range: AdsDateRange
  ): Promise<AdsEntity[]> {
    const path = XAdsProvider.accountPath(account.externalId);
    const parent =
      parentId === undefined ? undefined : XAdsProvider.entityId(parentId);

    if (level === 'ADSET') {
      const filter: Record<string, string> = parent
        ? { campaign_ids: parent }
        : {};
      const [lineItems, { rows, tags }] = await Promise.all([
        this.paginate(`${path}/line_items`, filter, accessToken),
        this.stats(accessToken, path, 'LINE_ITEM', range, filter),
      ]);
      return lineItems.map((lineItem: any) => ({
        ...XAdsProvider.lineItem(lineItem, account.currency, tags),
        metrics: XAdsProvider.total(
          rows.get(lineItem.id),
          tags,
          XAdsProvider.result(lineItem, tags)
        ),
      }));
    }

    const filter: Record<string, string> = parent
      ? { line_item_ids: parent }
      : {};
    const [promoted, { rows, tags }] = await Promise.all([
      this.paginate(`${path}/promoted_tweets`, filter, accessToken),
      this.stats(accessToken, path, 'PROMOTED_TWEET', range, filter),
    ]);
    const [details, lineItems] = await Promise.all([
      this.tweetDetails(
        accessToken,
        path,
        promoted.map((p: any) => p.tweet_id)
      ),
      this.lineItemsById(
        accessToken,
        path,
        promoted.map((p: any) => p.line_item_id)
      ),
    ]);

    return promoted.map((ad: any) => ({
      ...XAdsProvider.promotedTweet(ad, details),
      metrics: XAdsProvider.total(
        rows.get(ad.id),
        tags,
        XAdsProvider.result(lineItems.get(String(ad.line_item_id)), tags)
      ),
    }));
  }

  // the stats say which promoted posts ran, the most spent are read
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const path = XAdsProvider.accountPath(account.externalId);
    const { rows, tags } = await this.stats(
      accessToken,
      path,
      'PROMOTED_TWEET',
      range
    );
    const top = [...rows.entries()]
      .map(([id, days]) => ({ id, metrics: XAdsProvider.total(days, tags) }))
      .filter((ad) => ad.metrics.impressions > 0 || ad.metrics.spend > 0)
      .sort((a, b) => b.metrics.spend - a.metrics.spend)
      .slice(0, limit);
    if (!top.length) {
      return [];
    }

    const promoted = await this.paginate(
      `${path}/promoted_tweets`,
      {
        promoted_tweet_ids: top.map((ad) => ad.id).join(','),
        // a promoted post removed since still has its numbers
        with_deleted: 'true',
      },
      accessToken
    );
    const [details, lineItems] = await Promise.all([
      this.tweetDetails(
        accessToken,
        path,
        promoted.map((p: any) => p.tweet_id)
      ),
      this.lineItemsById(
        accessToken,
        path,
        promoted.map((p: any) => p.line_item_id)
      ),
    ]);
    const byId = new Map<string, any>(
      promoted.map((p: any) => [String(p.id), p])
    );

    return top
      .filter((ad) => byId.has(ad.id))
      .map((ad) => {
        const promotedTweet = byId.get(ad.id);
        return {
          ...XAdsProvider.promotedTweet(promotedTweet, details),
          metrics: XAdsProvider.total(
            rows.get(ad.id),
            tags,
            XAdsProvider.result(
              lineItems.get(String(promotedTweet.line_item_id)),
              tags
            )
          ),
        };
      });
  }

  // a line item keeps the objective, what it optimizes for (goal) and the
  // schedule
  static lineItem(
    lineItem: any,
    currency: string,
    tags: any[] = []
  ): AdsEntity {
    return {
      id: lineItem.id,
      level: 'ADSET',
      parentId: lineItem.campaign_id,
      name: lineItem.name || `Ad group ${lineItem.id}`,
      ...XAdsProvider.status(lineItem),
      dailyBudget: XAdsProvider.money(
        lineItem.daily_budget_amount_local_micro,
        lineItem.currency || currency
      ),
      lifetimeBudget: XAdsProvider.money(
        lineItem.total_budget_amount_local_micro,
        lineItem.currency || currency
      ),
      startTime: XAdsProvider.iso(lineItem.start_time),
      stopTime: XAdsProvider.iso(lineItem.end_time),
      objective: XAdsProvider.objective(lineItem.objective),
      goal: XAdsProvider.goalOf(lineItem, tags),
      optimization: XAdsProvider.objective(lineItem.goal),
    };
  }

  // a promoted tweet has no name of its own, the post's text is shown
  static promotedTweet(
    ad: any,
    details: Map<string, { name: string; creative: AdsCreativePreview }>
  ): AdsEntity {
    const tweet = details.get(String(ad.tweet_id));
    return {
      id: ad.id,
      level: 'AD',
      parentId: ad.line_item_id,
      name: tweet?.name || `Post ${ad.tweet_id}`,
      ...XAdsProvider.status(ad, false),
      creative: tweet?.creative || {
        url: /^\d+$/.test(String(ad.tweet_id || ''))
          ? `https://x.com/i/web/status/${ad.tweet_id}`
          : undefined,
      },
    };
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    const path = XAdsProvider.accountPath(account.externalId);
    const data =
      (
        await this.request(
          'GET',
          XAdsProvider.adsUrl(
            `${path}/${XAdsProvider.levelPaths[level]}/${XAdsProvider.entityId(
              id
            )}`
          ),
          {},
          accessToken
        )
      )?.data || {};

    if (level === 'ADSET') {
      return XAdsProvider.lineItem(data, account.currency);
    }

    if (level === 'AD') {
      return XAdsProvider.promotedTweet(
        data,
        await this.tweetDetails(accessToken, path, [data.tweet_id])
      );
    }

    const currency = data.currency || account.currency;
    return {
      id: data.id,
      level: 'CAMPAIGN',
      name: data.name || data.id,
      ...XAdsProvider.status(data),
      dailyBudget: XAdsProvider.money(
        data.daily_budget_amount_local_micro,
        currency
      ),
      lifetimeBudget: XAdsProvider.money(
        data.total_budget_amount_local_micro,
        currency
      ),
    };
  }

  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ): Promise<void> {
    const url = XAdsProvider.adsUrl(
      `${XAdsProvider.accountPath(account.externalId)}/${
        XAdsProvider.levelPaths[level]
      }/${XAdsProvider.entityId(id)}`
    );

    // X has no archive: DELETE is final, the entity and its numbers can still
    // be read with with_deleted. Nothing else is changed with it.
    if (change.status === 'ARCHIVED') {
      if (
        (Object.keys(change) as Array<keyof AdsEntityChange>).some(
          (key) => key !== 'status' && change[key] !== undefined
        )
      ) {
        throw new AdsProviderError(
          'Deleting on X is a change of its own, send the other changes apart',
          'INVALID'
        );
      }
      await this.request('DELETE', url, {}, accessToken);
      return;
    }

    if (change.excludeLocations?.length) {
      throw new AdsProviderError(
        "X ad groups can't leave locations out",
        'INVALID'
      );
    }

    if (level === 'AD') {
      if (
        change.dailyBudget !== undefined ||
        change.lifetimeBudget !== undefined
      ) {
        throw new AdsProviderError(
          'X keeps the budget on the campaign and the ad group',
          'INVALID'
        );
      }
      // promoted tweets can't be updated, they serve while their ad group
      // and campaign are active (X's own pause deletes them)
      if (change.status) {
        throw new AdsProviderError(
          "A promoted post can't be paused or turned on on its own on X, change its ad group instead",
          'INVALID'
        );
      }
      if (change.name !== undefined || change.endTime !== undefined) {
        throw new AdsProviderError(
          'A promoted post has no name or end of its own on X',
          'INVALID'
        );
      }
      return;
    }

    const params: Record<string, string> = {};
    if (change.status) {
      params.entity_status = change.status;
    }
    if (change.dailyBudget !== undefined) {
      params.daily_budget_amount_local_micro = String(
        XAdsProvider.micros(change.dailyBudget, account.currency)
      );
    }
    if (change.lifetimeBudget !== undefined) {
      params.total_budget_amount_local_micro = String(
        XAdsProvider.micros(change.lifetimeBudget, account.currency)
      );
    }
    if (change.name !== undefined) {
      params.name = XAdsProvider.entityName(change.name);
    }
    if (change.endTime !== undefined) {
      // PUT campaigns has no end_time in v12, line items do
      if (level === 'CAMPAIGN') {
        throw new AdsProviderError(
          'An X campaign has no end of its own, change the end of its ad groups',
          'INVALID'
        );
      }
      // X documents no way to take an end away
      if (change.endTime === null) {
        throw new AdsProviderError(
          "The end of an X ad group can't be removed, set a later end instead",
          'INVALID'
        );
      }
      params.end_time = XAdsProvider.time(change.endTime);
    }
    if (!Object.keys(params).length) {
      return;
    }

    await this.request('PUT', url, params, accessToken);
  }

  // A new post can only be created for the ad account's FULL promotable user
  // (the others can only have their own posts promoted)
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    const users = (await this.promotableUsers(accessToken, account)).filter(
      (user: any) => user.promotable_user_type === 'FULL'
    );
    if (!users.length) {
      return [];
    }

    // the names and pictures come from the X API, without them the id shows
    const profiles = new Map<string, any>();
    try {
      const response = await this.request(
        'GET',
        `${XAdsProvider.apiHost}/2/users`,
        {
          ids: users.map((user: any) => user.user_id).join(','),
          'user.fields': 'profile_image_url,username',
        },
        accessToken
      );
      for (const profile of response?.data || []) {
        profiles.set(profile.id, profile);
      }
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
    }

    return users.map((user: any) => {
      const profile = profiles.get(user.user_id);
      return {
        id: user.user_id,
        name: profile
          ? `${profile.name} (@${profile.username})`
          : `X account ${user.user_id}`,
        picture: profile?.profile_image_url,
        type: 'x',
      };
    });
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    // the ad account's custom audiences that can be targeted, an empty query
    // lists them all
    if (type === 'audience') {
      return (
        await this.customAudiences(
          accessToken,
          account,
          (query || '').trim().slice(0, 255)
        )
      )
        .filter((audience) => audience.ready)
        .map((audience) => ({
          id: audience.id,
          name: audience.name,
          type: 'audience',
          description: audience.type,
        }));
    }

    // the options are the same for every ad account
    const q = (query || '').trim().slice(0, 100);
    if (!q) {
      return [];
    }

    const response = await this.request(
      'GET',
      XAdsProvider.adsUrl(
        `/targeting_criteria/${type === 'location' ? 'locations' : 'interests'}`
      ),
      { q, count: '50' },
      accessToken
    );

    return (response?.data || [])
      .filter((option: any) => option?.targeting_value)
      .map((option: any) =>
        type === 'location'
          ? {
              id: `LOCATION:${option.targeting_value}`,
              name: option.name,
              type:
                XAdsProvider.locationTypes[option.location_type] || 'location',
              description: option.country_code || undefined,
            }
          : {
              id: `INTEREST:${option.targeting_value}`,
              name: option.name,
              type: 'interest',
            }
      );
  }

  // The custom audiences (GET accounts/:account_id/custom_audiences). The id
  // is the one targeting takes, so both lists use the same.
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    return this.customAudiences(accessToken, account);
  }

  // The X Pixel's conversion events (web event tags), what a sales or leads
  // ad group optimizes for
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const tags = await this.paginate(
      `${XAdsProvider.accountPath(account.externalId)}/web_event_tags`,
      {},
      accessToken,
      null
    );
    return tags
      .filter((tag: any) => tag?.id && !tag.deleted)
      .map((tag: any) => ({
        id: String(tag.id),
        name: tag.name || String(tag.id),
        type: XAdsProvider.eventTypes[tag.type] || 'CONVERSION',
        source: tag.website_tag_id ? String(tag.website_tag_id) : undefined,
      }));
  }

  // How many people the targeting reaches (POST
  // accounts/:account_id/audience_estimate). X estimates the audience only:
  // the goal and the budget don't change it.
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    if (!request?.targeting?.locations?.length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    const response = await this.request(
      'POST',
      XAdsProvider.adsUrl(
        `${XAdsProvider.accountPath(account.externalId)}/audience_estimate`
      ),
      {},
      accessToken,
      { targeting_criteria: XAdsProvider.criteria(request.targeting) }
    );
    const size = response?.data?.audience_size;
    return {
      min: Number(size?.min) || undefined,
      max: Number(size?.max) || undefined,
    };
  }

  // After a create whose answer was lost: the campaign with exactly this
  // name (and its line items and promoted tweets), or the promoted tweet
  // whose post has the ad's name, made since `since`
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const path = XAdsProvider.accountPath(account.externalId);
    const from = Date.parse(since || '');
    if (!Number.isFinite(from)) {
      throw new AdsProviderError('Invalid time', 'INVALID');
    }
    const recent = (row: any) =>
      Date.parse(row?.created_at || '') >= from - XAdsProvider.createdLeeway;

    if (level === 'CAMPAIGN') {
      // q scopes campaigns by name, the newest first
      const campaign = (
        await this.paginate(
          `${path}/campaigns`,
          { q: XAdsProvider.entityName(name), sort_by: 'created_at-desc' },
          accessToken
        )
      ).find((row: any) => row?.name === name && recent(row));
      if (!campaign) {
        return null;
      }

      const lineItems = await this.paginate(
        `${path}/line_items`,
        { campaign_ids: XAdsProvider.entityId(String(campaign.id)) },
        accessToken
      );
      const promoted = lineItems.length
        ? await this.paginate(
            `${path}/promoted_tweets`,
            { line_item_ids: lineItems.map((item: any) => item.id).join(',') },
            accessToken
          )
        : [];

      return {
        entities: [
          { level: 'CAMPAIGN', id: String(campaign.id) },
          ...lineItems.map((item: any) => ({
            level: 'ADSET' as const,
            id: String(item.id),
          })),
          ...promoted.map((ad: any) => ({
            level: 'AD' as const,
            id: String(ad.id),
          })),
        ],
      };
    }

    // a promoted tweet has no name, its post has the ad's (newTweet)
    const label = XAdsProvider.tweetName(name);
    if (!label) {
      throw new AdsProviderError('Invalid name', 'INVALID');
    }
    const tweets = await this.request(
      'GET',
      XAdsProvider.adsUrl(`${path}/tweets`),
      {
        tweet_type: 'PUBLISHED',
        timeline_type: 'NULLCAST',
        trim_user: 'true',
        name: label,
      },
      accessToken
    );
    const ids = new Set<string>(
      (tweets?.data || [])
        .filter((tweet: any) => String(tweet?.name || '') === label)
        .map((tweet: any) => String(tweet?.id_str || tweet?.tweet_id || ''))
        .filter(Boolean)
    );
    if (!ids.size) {
      return null;
    }

    // the newest promoted tweets, the one made by the create is among them
    const promoted = await this.request(
      'GET',
      XAdsProvider.adsUrl(`${path}/promoted_tweets`),
      { sort_by: 'created_at-desc', count: XAdsProvider.pageSize },
      accessToken
    );
    const ad = (promoted?.data || []).find(
      (row: any) => ids.has(String(row?.tweet_id)) && recent(row)
    );
    return ad ? { entities: [{ level: 'AD', id: String(ad.id) }] } : null;
  }

  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    const source = spec.source;
    if (
      source?.network !== 'x' ||
      source?.type !== 'tweet' ||
      !/^\d+$/.test(source?.id || '') ||
      !/^\d+$/.test(source?.accountId || '')
    ) {
      throw new AdsProviderError(
        'This post can not be promoted on X',
        'INVALID'
      );
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError('This goal is not available on X', 'INVALID');
    }
    // the promoted post keeps its own link and has no button
    if (spec.link || spec.callToAction) {
      throw new AdsProviderError(
        'A promoted X post keeps its own link, it takes no other link or button',
        'INVALID'
      );
    }

    const [prepared, users] = await Promise.all([
      this.prepare(accessToken, account, spec),
      this.promotableUsers(accessToken, account),
    ]);

    if (!users.some((user: any) => user.user_id === source.accountId)) {
      throw new AdsProviderError(
        "This X account can't be promoted by this ad account, add it on ads.x.com first",
        'PERMISSION'
      );
    }

    return this.promote(accessToken, prepared, source.id);
  }

  // The post is created as promoted-only (nullcast) for the identity, with
  // a picture or a video uploaded from the media library
  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!this.capabilities().goals.includes(spec.goal)) {
      throw new AdsProviderError(
        'This goal is not available for a new X post',
        'INVALID'
      );
    }
    // the website people are sent to is the link in the post
    if (
      ['TRAFFIC', 'SALES', 'LEADS'].includes(spec.goal) &&
      !(spec.creative.link || '').trim()
    ) {
      throw new AdsProviderError('This campaign needs a link', 'INVALID');
    }
    if (
      spec.goal === 'VIDEO_VIEWS' &&
      spec.creative.media?.[0]?.type !== 'video'
    ) {
      throw new AdsProviderError(
        'A video views campaign needs a video',
        'INVALID'
      );
    }

    const prepared = await this.prepare(accessToken, account, spec);
    const tweetId = await this.newTweet(
      accessToken,
      prepared.path,
      account,
      spec.creative,
      spec.name
    );

    // if the campaign fails the post stays, it's promoted-only so nobody sees
    // it
    return this.promote(accessToken, prepared, tweetId);
  }

  // a promoted post in an ad group (line item) that already exists. It has no
  // status of its own: in a running ad group it runs at once.
  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    const path = XAdsProvider.accountPath(account.externalId);
    // only an ad group of this ad account (the path is the ad account's)
    const lineItem = await this.entity(
      accessToken,
      account,
      'ADSET',
      spec.adSetId
    );
    if (lineItem.status === 'ARCHIVED') {
      throw new AdsProviderError('This ad group is deleted', 'INVALID');
    }

    const tweetId = await this.newTweet(
      accessToken,
      path,
      account,
      spec.creative,
      spec.name
    );
    return {
      entities: [
        {
          level: 'AD',
          id: await this.promoteTweet(accessToken, path, lineItem.id, tweetId),
        },
      ],
    };
  }

  // the post promoted in a line item: the promoted tweet is the ad
  private async promoteTweet(
    accessToken: string,
    path: string,
    lineItemId: string,
    tweetId: string
  ) {
    const promoted = await this.request(
      'POST',
      XAdsProvider.adsUrl(`${path}/promoted_tweets`),
      { line_item_id: lineItemId, tweet_ids: tweetId },
      accessToken
    );
    return XAdsProvider.createdId({ data: promoted?.data?.[0] });
  }

  // The promoted-only (nullcast) post of a new ad, as the identity, with its
  // picture or video uploaded from the media library. An X post has no
  // cards and no button: its link is in the text. A video can show a title
  // and a description under it (video_title, video_description).
  private async newTweet(
    accessToken: string,
    path: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec,
    name: string
  ) {
    if (!/^\d+$/.test(creative?.identityId || '')) {
      throw new AdsProviderError('Choose the X account to post as', 'INVALID');
    }
    const media = creative.media || [];
    if (media.length > 1) {
      throw new AdsProviderError(
        'An X ad has one picture or one video',
        'INVALID'
      );
    }
    const item = media[0];
    if (item && item.type !== 'image' && item.type !== 'video') {
      throw new AdsProviderError('Invalid media', 'INVALID');
    }
    if (
      (item?.headline && item.headline !== creative.headline) ||
      (item?.link && item.link !== creative.link)
    ) {
      throw new AdsProviderError(
        'An X post has no cards, it has one link in its text',
        'INVALID'
      );
    }
    if (creative.callToAction) {
      throw new AdsProviderError(
        'An X post has no button, its link is in the text',
        'INVALID'
      );
    }
    const video = item?.type === 'video';
    if (item?.thumbnail && !video) {
      throw new AdsProviderError('Only a video takes a thumbnail', 'INVALID');
    }
    const headline = (creative.headline || '').trim();
    const description = (creative.description || '').trim();
    if (!video && (headline || description)) {
      throw new AdsProviderError(
        'Only an X post with a video has a title and a description, add them to the text',
        'INVALID'
      );
    }
    if (headline.length > 70 || description.length > 200) {
      throw new AdsProviderError(
        'X takes a video title up to 70 characters and a description up to 200',
        'INVALID'
      );
    }

    const link = (creative.link || '').trim();
    const body = (creative.text || '').trim();
    // a website link in the post is what a WEBSITE_CLICKS line item needs
    const text =
      link && !body.includes(link) ? `${body}\n\n${link}`.trim() : body;
    if (!text && !item) {
      throw new AdsProviderError(
        'The post needs a text, a picture or a video',
        'INVALID'
      );
    }

    const users = await this.promotableUsers(accessToken, account);
    if (
      !users.some(
        (user: any) =>
          user.user_id === creative.identityId &&
          user.promotable_user_type === 'FULL'
      )
    ) {
      throw new AdsProviderError(
        "This X account can't post ads for this ad account",
        'PERMISSION'
      );
    }

    const mediaId = !item
      ? ''
      : video
      ? await this.uploadVideo(accessToken, path, item, creative.identityId)
      : (await this.uploadImage(accessToken, item.url, creative.identityId)).id;

    // media_keys takes the media id (the "Media Library" guide's example)
    const tweet = await this.request(
      'POST',
      XAdsProvider.adsUrl(`${path}/tweet`),
      {
        as_user_id: creative.identityId,
        nullcast: 'true',
        trim_user: 'true',
        name: XAdsProvider.tweetName(name),
        ...(text ? { text } : {}),
        ...(mediaId ? { media_keys: mediaId } : {}),
        ...(headline ? { video_title: headline } : {}),
        ...(description ? { video_description: description } : {}),
      },
      accessToken
    );

    // ids above 2^53 lose digits as JSON numbers, id_str keeps them
    const tweetId = tweet?.data?.id_str || tweet?.data?.tweet_id;
    if (!tweetId) {
      throw new AdsProviderError('X did not create the post');
    }
    return String(tweetId);
  }

  // everything a campaign needs before anything is created
  private async prepare(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec | AdsCampaignSpec
  ) {
    const path = XAdsProvider.accountPath(account.externalId);
    if (!spec.targeting?.locations?.length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    const setup = XAdsProvider.objectives[spec.goal];
    if (!setup) {
      throw new AdsProviderError('This goal is not available on X', 'INVALID');
    }
    if (Object.values(spec.declarations || {}).some((value) => value?.length)) {
      throw new AdsProviderError('X has no declarations to make', 'INVALID');
    }
    // sales and leads count a conversion event, the others none
    if (spec.conversion?.leadFormId) {
      throw new AdsProviderError(
        "X lead forms aren't available in Postiz, choose a conversion event",
        'INVALID'
      );
    }
    const eventId = spec.conversion?.eventId || '';
    const conversions = setup.goal === 'WEBSITE_CONVERSIONS';
    if (conversions && !eventId) {
      throw new AdsProviderError(
        'Choose the conversion event the campaign counts',
        'INVALID'
      );
    }
    if (!conversions && eventId) {
      throw new AdsProviderError(
        'Only sales and leads campaigns count a conversion event',
        'INVALID'
      );
    }

    const criteria = XAdsProvider.criteria(spec.targeting);
    const times = XAdsProvider.schedule(spec.schedule, spec.budget);
    const budget = XAdsProvider.budget(spec.budget, times, account.currency);
    const name = XAdsProvider.entityName(spec.name);

    // a campaign is paid by a funding instrument, created on ads.x.com
    const [instruments, tags] = await Promise.all([
      this.paginate(`${path}/funding_instruments`, {}, accessToken),
      conversions
        ? this.paginate(`${path}/web_event_tags`, {}, accessToken, null)
        : Promise.resolve([]),
    ]);
    const funding = instruments.find((i) => XAdsProvider.canFund(i));
    if (!funding) {
      throw new AdsProviderError(
        'This X ad account has no payment method that can pay for a campaign, add one on ads.x.com',
        'INVALID'
      );
    }
    if (
      conversions &&
      !tags.some((tag: any) => String(tag?.id) === eventId && !tag.deleted)
    ) {
      throw new AdsProviderError(
        'Choose a conversion event of this ad account',
        'INVALID'
      );
    }

    return {
      path,
      criteria,
      // created PAUSED: X's default is ACTIVE
      campaign: {
        funding_instrument_id: funding.id,
        name,
        entity_status: 'PAUSED',
        ...budget,
      } as Record<string, string>,
      lineItem: {
        name,
        objective: setup.objective,
        ...(setup.goal ? { goal: setup.goal } : {}),
        ...(eventId ? { primary_web_event_tag: eventId } : {}),
        product_type: 'PROMOTED_TWEETS',
        placements: 'ALL_ON_TWITTER',
        // X bids for the budget and the schedule, no bid amount to choose
        bid_strategy: 'AUTO',
        entity_status: 'PAUSED',
        start_time: times.start,
        ...(times.end ? { end_time: times.end } : {}),
      } as Record<string, string>,
    };
  }

  // campaign, line item, its targeting and the promoted tweet, removed again
  // when a step fails
  private async promote(
    accessToken: string,
    prepared: Awaited<ReturnType<XAdsProvider['prepare']>>,
    tweetId: string
  ): Promise<AdsCreated> {
    const created: AdsCreated['entities'] = [];
    try {
      const campaign = await this.request(
        'POST',
        XAdsProvider.adsUrl(`${prepared.path}/campaigns`),
        prepared.campaign,
        accessToken
      );
      created.push({ level: 'CAMPAIGN', id: XAdsProvider.createdId(campaign) });

      const lineItem = await this.request(
        'POST',
        XAdsProvider.adsUrl(`${prepared.path}/line_items`),
        { ...prepared.lineItem, campaign_id: created[0].id },
        accessToken
      );
      created.push({ level: 'ADSET', id: XAdsProvider.createdId(lineItem) });

      // the batch succeeds or fails as a whole
      const targeting = await this.request(
        'POST',
        XAdsProvider.adsUrl(`/batch${prepared.path}/targeting_criteria`),
        {},
        accessToken,
        prepared.criteria.map((criterion) => ({
          operation_type: 'Create',
          params: { ...criterion, line_item_id: created[1].id },
        }))
      );
      const failed = XAdsProvider.errorMessage({
        operation_errors: targeting?.operation_errors,
      });
      if (failed) {
        throw new AdsProviderError(failed, 'INVALID');
      }

      // a promoted tweet has no status of its own, the paused line item and
      // campaign keep it from serving
      created.push({
        level: 'AD',
        id: await this.promoteTweet(
          accessToken,
          prepared.path,
          created[1].id,
          tweetId
        ),
      });

      return { entities: created };
    } catch (err) {
      // newest first, X doesn't cascade deletes
      for (const entity of [...created].reverse()) {
        await this.request(
          'DELETE',
          XAdsProvider.adsUrl(
            `${prepared.path}/${XAdsProvider.levelPaths[entity.level]}/${
              entity.id
            }`
          ),
          {},
          accessToken
        ).catch((): undefined => undefined);
      }
      throw err;
    }
  }

  static createdId(response: any) {
    const id = response?.data?.id;
    if (!id) {
      throw new AdsProviderError('X did not return the id of what it created');
    }
    return String(id);
  }

  private async promotableUsers(
    accessToken: string,
    account: AdsAccountReference
  ) {
    return this.paginate(
      `${XAdsProvider.accountPath(account.externalId)}/promotable_users`,
      {},
      accessToken
    );
  }

  // the custom audiences that aren't deleted, `q` matches the start of
  // their name. X's size is approximate; targetable says it can be used.
  private async customAudiences(
    accessToken: string,
    account: AdsAccountReference,
    q = ''
  ): Promise<AdsAudience[]> {
    const audiences = await this.paginate(
      `${XAdsProvider.accountPath(account.externalId)}/custom_audiences`,
      q ? { q } : {},
      accessToken
    );
    return audiences
      .filter((audience: any) => audience?.id && !audience.deleted)
      .map((audience: any) => ({
        id: `CUSTOM_AUDIENCE:${audience.id}`,
        name: audience.name || String(audience.id),
        type:
          XAdsProvider.audienceTypes[audience.audience_type] ||
          String(audience.audience_type || 'custom').toLowerCase(),
        size: Number(audience.audience_size) || undefined,
        ready: audience.targetable === true,
      }));
  }

  // the conversion events (web event tags) for the stats: none when the
  // login can't read them, the numbers are read without conversions then
  private async webEventTags(accessToken: string, path: string) {
    try {
      return (
        await this.paginate(`${path}/web_event_tags`, {}, accessToken, null)
      ).filter((tag: any) => tag?.id && !tag.deleted);
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
      return [];
    }
  }

  // line items by id, for what their promoted tweets count as a result
  private async lineItemsById(
    accessToken: string,
    path: string,
    ids: string[]
  ) {
    const lineItems = new Map<string, any>();
    const unique = [...new Set(ids.map(String))].filter((id) =>
      /^[a-z0-9]+$/i.test(id)
    );
    for (const chunk of XAdsProvider.chunks(unique, 200)) {
      for (const lineItem of await this.paginate(
        `${path}/line_items`,
        { line_item_ids: chunk.join(','), with_deleted: 'true' },
        accessToken
      )) {
        lineItems.set(String(lineItem.id), lineItem);
      }
    }
    return lineItems;
  }

  // the posts' text and media, for the promoted tweets' names and what they
  // show. The ad account's FULL promotable user's posts only: the others
  // keep the default name
  private async tweetDetails(
    accessToken: string,
    path: string,
    tweetIds: string[]
  ) {
    const details = new Map<
      string,
      { name: string; creative: AdsCreativePreview }
    >();
    const ids = tweetIds.filter((id) => /^\d+$/.test(id || ''));
    try {
      for (const chunk of XAdsProvider.chunks(ids, 200)) {
        const response = await this.request(
          'GET',
          XAdsProvider.adsUrl(`${path}/tweets`),
          {
            tweet_type: 'PUBLISHED',
            timeline_type: 'ALL',
            trim_user: 'true',
            tweet_ids: chunk.join(','),
          },
          accessToken
        );
        for (const tweet of response?.data || []) {
          const id = String(tweet?.tweet_id || tweet?.id_str || '');
          if (!id) {
            continue;
          }
          const text = String(tweet?.full_text || tweet?.text || '').trim();
          const name = String(tweet?.name || text).trim();
          // a video or a GIF has a still of its own
          const media =
            tweet?.extended_entities?.media?.[0] || tweet?.entities?.media?.[0];
          details.set(id, {
            name: name.slice(0, 100),
            creative: {
              thumbnail: media?.media_url_https || undefined,
              image: media?.media_url_https || undefined,
              video: media?.type === 'video' || media?.type === 'animated_gif',
              text: text || undefined,
              url: `https://x.com/i/web/status/${id}`,
            },
          });
        }
      }
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
    }
    return details;
  }

  // POST /2/media/upload with tweet_image; the identity is an additional
  // owner so the post made for it can use the picture. The media key is
  // what a video's poster is set with.
  private async uploadImage(accessToken: string, url: string, owner: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid picture', 'INVALID');
    }

    let bytes: Buffer;
    try {
      // the url is user-influenced, it goes through the SSRF-safe dispatcher
      const response = await fetch(url, {
        signal: AbortSignal.timeout(XAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      if (
        !response.ok ||
        Number(response.headers.get('content-length')) >
          XAdsProvider.maxImageBytes
      ) {
        throw new Error('unreadable');
      }
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (err) {
      throw new AdsProviderError(
        'Could not read the picture, please try again',
        'OTHER',
        true
      );
    }
    if (bytes.length > XAdsProvider.maxImageBytes) {
      throw new AdsProviderError('X takes pictures up to 5 MB', 'INVALID');
    }

    const uploaded = await this.request(
      'POST',
      `${XAdsProvider.apiHost}/2/media/upload`,
      {},
      accessToken,
      {
        media: bytes.toString('base64'),
        media_category: 'tweet_image',
        additional_owners: owner,
      }
    );
    const id = uploaded?.data?.id;
    if (!id) {
      throw new AdsProviderError('X did not accept the picture');
    }
    return { id: String(id), key: String(uploaded?.data?.media_key || '') };
  }

  // A promoted video: the v2 chunked upload with media_category
  // amplify_video, read from the media library one segment at a time, then
  // added to the ad account's media library once X processed it. A
  // thumbnail becomes the video's poster there (poster_media_key), without
  // one X uses the first frame.
  private async uploadVideo(
    accessToken: string,
    path: string,
    media: AdsCreativeMedia,
    owner: string
  ) {
    const url = media.url;
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid video', 'INVALID');
    }

    let size = 0;
    let contentType = '';
    try {
      // identity encoding, so the size is the bytes the segments read
      const head = await fetch(url, {
        method: 'HEAD',
        headers: { 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(XAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      size = Number(head.headers.get('content-length'));
      contentType = String(head.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!head.ok || !(size > 0)) {
        throw new Error('unreadable');
      }
    } catch (err) {
      throw new AdsProviderError(
        'Could not read the video, please try again',
        'OTHER',
        true
      );
    }
    if (size > XAdsProvider.maxVideoBytes) {
      throw new AdsProviderError('X takes videos up to 500 MB', 'INVALID');
    }
    const extension = (new URL(url).pathname.split('.').pop() || '')
      .toLowerCase()
      .trim();
    const mediaType =
      XAdsProvider.videoTypes[contentType] ||
      XAdsProvider.videoTypes[extension];
    if (!mediaType) {
      throw new AdsProviderError('X takes mp4 or mov videos', 'INVALID');
    }

    const started = await this.request(
      'POST',
      `${XAdsProvider.apiHost}/2/media/upload/initialize`,
      {},
      accessToken,
      {
        media_type: mediaType,
        total_bytes: size,
        media_category: 'amplify_video',
        additional_owners: [owner],
      }
    );
    const id = String(started?.data?.id || '');
    if (!/^\d+$/.test(id)) {
      throw new AdsProviderError('X did not accept the video');
    }

    for (
      let index = 0;
      index * XAdsProvider.videoSegmentBytes < size;
      index++
    ) {
      const start = index * XAdsProvider.videoSegmentBytes;
      const end = Math.min(start + XAdsProvider.videoSegmentBytes, size) - 1;
      await this.request(
        'POST',
        `${XAdsProvider.apiHost}/2/media/upload/${id}/append`,
        {},
        accessToken,
        {
          media: (await this.videoSegment(url, start, end)).toString('base64'),
          segment_index: index,
        }
      );
    }

    const finished = await this.request(
      'POST',
      `${XAdsProvider.apiHost}/2/media/upload/${id}/finalize`,
      {},
      accessToken
    );

    // without processing_info the video is ready
    let processing = finished?.data?.processing_info;
    for (
      let check = 0;
      processing && processing.state !== 'succeeded';
      check++
    ) {
      if (processing.state === 'failed') {
        throw new AdsProviderError(
          `X could not process the video${
            processing.error?.message ? `: ${processing.error.message}` : ''
          }`,
          'INVALID'
        );
      }
      if (check >= XAdsProvider.videoChecks) {
        throw new AdsProviderError(
          'X is still processing the video, please try again in a few minutes',
          'OTHER',
          true
        );
      }
      await new Promise((resolve) =>
        setTimeout(resolve, XAdsProvider.videoInterval)
      );
      processing = (
        await this.request(
          'GET',
          `${XAdsProvider.apiHost}/2/media/upload`,
          { command: 'STATUS', media_id: id },
          accessToken
        )
      )?.data?.processing_info;
    }

    // a processed video is added to the ad account's media library before a
    // post uses it ("Add the video to the ads account" in
    // https://docs.x.com/x-ads-api/campaign-management), with its poster
    const key = String(
      finished?.data?.media_key || started?.data?.media_key || ''
    );
    if (!/^\d+_\d+$/.test(key)) {
      throw new AdsProviderError('X did not accept the video');
    }
    const poster = media.thumbnail
      ? (await this.uploadImage(accessToken, media.thumbnail, owner)).key
      : '';
    if (media.thumbnail && !/^\d+_\d+$/.test(poster)) {
      throw new AdsProviderError('X did not accept the thumbnail');
    }
    await this.request(
      'POST',
      XAdsProvider.adsUrl(`${path}/media_library`),
      { media_key: key, ...(poster ? { poster_media_key: poster } : {}) },
      accessToken
    );

    return id;
  }

  // One segment of the video, read with a Range request so only one segment
  // is in memory at a time
  private async videoSegment(url: string, start: number, end: number) {
    try {
      // the url is user-influenced, it goes through the SSRF-safe dispatcher
      const response = await fetch(url, {
        headers: {
          Range: `bytes=${start}-${end}`,
          'accept-encoding': 'identity',
        },
        signal: AbortSignal.timeout(XAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      // anything but 206 is the whole file, it would be read into memory
      if (response.status !== 206) {
        await response.body?.cancel().catch((): undefined => undefined);
        throw new Error('no range');
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length !== end - start + 1) {
        throw new Error('short read');
      }
      return bytes;
    } catch (err) {
      throw new AdsProviderError(
        'Could not read the video, please try again',
        'OTHER',
        true
      );
    }
  }

  // The entities that had numbers in the range, with their placements and
  // the times they had them (active entities, in windows of 90 days)
  private async activeEntities(
    accessToken: string,
    path: string,
    entity: 'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET',
    range: AdsDateRange,
    filter: Record<string, string>
  ) {
    const active = new Map<
      string,
      { placements: Set<string>; start: number; end: number }
    >();
    for (const window of XAdsProvider.windows(
      range,
      XAdsProvider.activityDays
    )) {
      const response = await this.request(
        'GET',
        XAdsProvider.adsUrl(`/stats${path}/active_entities`),
        { entity, start_time: window.from, end_time: window.to, ...filter },
        accessToken
      );
      for (const row of response?.data || []) {
        const start = Date.parse(row.activity_start_time);
        const end = Date.parse(row.activity_end_time);
        const known = active.get(row.entity_id) || {
          placements: new Set<string>(),
          start: Infinity,
          end: -Infinity,
        };
        for (const placement of row.placements || []) {
          known.placements.add(placement);
        }
        known.start = Math.min(
          known.start,
          Number.isFinite(start) ? start : -Infinity
        );
        known.end = Math.max(known.end, Number.isFinite(end) ? end : Infinity);
        active.set(row.entity_id, known);
      }
    }
    return active;
  }

  // The numbers per entity and per day, and the conversion events they are
  // counted with. Only the active entities are asked for (with `only`, one
  // of them): in windows of 7 days, 20 entities at a time, the conversions
  // in requests of their own when the ad account has conversion events.
  private async stats(
    accessToken: string,
    path: string,
    entity: 'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET',
    range: AdsDateRange,
    filter: Record<string, string> = {},
    only?: string
  ) {
    const [tags, active] = await Promise.all([
      this.webEventTags(accessToken, path),
      this.activeEntities(accessToken, path, entity, range, filter),
    ]);
    if (only) {
      for (const id of [...active.keys()]) {
        if (id !== only) {
          active.delete(id);
        }
      }
    }

    const rows = new Map<
      string,
      Map<string, ReturnType<typeof XAdsProvider.emptySum>>
    >();
    if (!active.size) {
      return { rows, tags };
    }

    const groups = [
      XAdsProvider.statsGroups,
      ...(tags.length ? [XAdsProvider.conversionGroup] : []),
    ];

    for (const window of XAdsProvider.windows(range, XAdsProvider.statsDays)) {
      // the window is in the ad account's timezone, a day either side covers
      // any offset
      const from = Date.parse(`${window.from}T00:00:00Z`) - XAdsProvider.day;
      const to = Date.parse(`${window.to}T00:00:00Z`) + XAdsProvider.day;

      const requests = XAdsProvider.statsPlacements.flatMap((placement) =>
        XAdsProvider.chunks(
          [...active.entries()]
            .filter(
              ([, known]) =>
                known.placements.has(placement) &&
                known.start < to &&
                known.end >= from
            )
            .map(([id]) => id),
          XAdsProvider.statsIds
        ).flatMap((ids) =>
          groups.map((metricGroups) =>
            this.request(
              'GET',
              XAdsProvider.adsUrl(`/stats${path}`),
              {
                entity,
                entity_ids: ids.join(','),
                start_time: window.from,
                end_time: window.to,
                granularity: 'DAY',
                metric_groups: metricGroups,
                placement,
              },
              accessToken
            )
          )
        )
      );

      for (const response of await Promise.all(requests)) {
        for (const row of response?.data || []) {
          const days =
            rows.get(row.id) ||
            new Map<string, ReturnType<typeof XAdsProvider.emptySum>>();
          for (const segment of row.id_data || []) {
            // the series has a value per day of the window
            for (
              let i = 0, date = window.from;
              date < window.to;
              i++, date = XAdsProvider.addDays(date, 1)
            ) {
              days.set(
                date,
                XAdsProvider.add(
                  days.get(date) || XAdsProvider.emptySum(),
                  XAdsProvider.daySum(segment?.metrics, i)
                )
              );
            }
          }
          rows.set(row.id, days);
        }
      }
    }

    return { rows, tags };
  }

  // `pageSize` null leaves the count to X, for lists whose maximum isn't
  // documented
  private async paginate(
    path: string,
    params: Record<string, string>,
    accessToken: string,
    pageSize: string | null = XAdsProvider.pageSize
  ) {
    const rows: any[] = [];
    let cursor = '';
    for (let page = 0; page < XAdsProvider.maxPages; page++) {
      const response = await this.request(
        'GET',
        XAdsProvider.adsUrl(path),
        {
          ...params,
          ...(pageSize ? { count: pageSize } : {}),
          ...(cursor ? { cursor } : {}),
        },
        accessToken
      );
      rows.push(...(response?.data || []));
      cursor = response?.next_cursor || '';
      if (!cursor) {
        break;
      }
    }
    if (cursor) {
      throw AdsProviderAbstract.incompleteList();
    }
    return rows;
  }

  // One attempt per call, the retries are the caller's. The parameters go in
  // the query string (signed), `json` is sent as the body (not signed).
  private async request(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    params: Record<string, string>,
    accessToken: string,
    json?: unknown
  ) {
    const { token, secret } = XAdsProvider.tokens(accessToken);
    const query = XAdsProvider.query(params);

    let response: Response;
    try {
      response = await fetch(query ? `${url}?${query}` : url, {
        method,
        headers: {
          Authorization: XAdsProvider.authorization(
            method,
            url,
            params,
            token,
            secret
          ),
          ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
        signal: AbortSignal.timeout(XAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'X did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      return body;
    }

    const message = XAdsProvider.errorMessage(body);
    const code = String(body?.errors?.[0]?.code || '');

    // UNAUTHORIZED_ACCESS: the token was revoked or is invalid
    if (response.status === 401 || code === 'UNAUTHORIZED_ACCESS') {
      throw new AdsTokenError(message || 'Invalid token');
    }

    const kind = XAdsProvider.errorCode(response.status, code);
    if (kind === 'RATE_LIMITED') {
      // x-rate-limit-reset: when the window opens again, in epoch seconds
      const wait = Math.ceil(
        (Number(response.headers.get('x-rate-limit-reset')) * 1000 -
          Date.now()) /
          60_000
      );
      throw new AdsProviderError(
        `X limits how often ads can be read and changed, please try again in ${
          wait > 1 ? `${wait} minutes` : 'a minute'
        }`,
        'RATE_LIMITED'
      );
    }

    // X's own failures (5xx, a dropped request) can work on a new try
    throw new AdsProviderError(
      message || 'X refused the request',
      kind,
      kind === 'OTHER' &&
        (response.status >= 500 || [408, 423].includes(response.status))
    );
  }
}
