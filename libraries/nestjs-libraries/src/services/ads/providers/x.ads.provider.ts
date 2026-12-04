import { createHmac, randomBytes } from 'crypto';
import { TwitterApi } from 'twitter-api-v2';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAccountStatus,
  AdsAuthDetails,
  AdsBoostSpec,
  AdsBudget,
  AdsAdSpec,
  AdsCampaign,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsCreated,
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
  AdsResults,
  AdsSchedule,
  AdsTargeting,
  AdsTargetingOption,
  AdsTokenError,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// X Ads API (https://docs.x.com/x-ads-api). It uses the X channel's app
// (X_API_KEY / X_API_SECRET), which needs Ads API access approved by X (the
// "Ads API Access Form") and <FRONTEND_URL>/ads/connect/x as a callback URL.
// Requests are signed with OAuth 1.0a, which X turns off on January 31, 2027:
// the stored token:secret can then be exchanged for OAuth 2.0 tokens (scopes
// ads.read ads.write) from the server, without asking anyone to connect again.
@AdsProvider({ provider: 'x' })
export class XAdsProvider extends AdsProviderAbstract {
  identifier = 'x';
  name = 'X';

  static readonly version = '12';
  static readonly adsHost = 'https://ads-api.x.com';
  static readonly apiHost = 'https://api.x.com';
  static readonly timeout = 30_000;
  // following `next_cursor` stops there, a login with more is very unusual
  static readonly maxPages = 20;
  static readonly pageSize = '1000';
  // the synchronous stats take up to 7 days and 20 entities per request,
  // active entities up to 90 days
  static readonly statsDays = 7;
  static readonly activityDays = 90;
  static readonly statsIds = 20;
  // the placements the stats can be asked for, one per request
  static readonly statsPlacements = ['ALL_ON_TWITTER', 'SPOTLIGHT', 'TREND'];
  // tweet_image takes up to 5 MB
  static readonly maxImageBytes = 5 * 1024 * 1024;
  static readonly day = 24 * 60 * 60 * 1000;

  // Money is in micros (5.50 USD is 5500000) and has to be a multiple of the
  // currency's smallest unit ("Currency": two decimals for most, none for
  // these, three for those)
  static readonly noDecimals = ['VND', 'KRW', 'CLP', 'JPY'];
  static readonly threeDecimals = ['KWD', 'IQD', 'BHD', 'TND'];

  // what each goal is on a line item
  static readonly objectives: Partial<Record<AdsGoal, string>> = {
    AWARENESS: 'REACH',
    TRAFFIC: 'WEBSITE_CLICKS',
    ENGAGEMENT: 'ENGAGEMENTS',
    VIDEO_VIEWS: 'VIDEO_VIEWS',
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

  // where each level lives under the ad account
  static readonly levelPaths: Record<AdsLevel, string> = {
    CAMPAIGN: 'campaigns',
    ADSET: 'line_items',
    AD: 'promoted_tweets',
  };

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

  // the ad account's id in paths, base36
  static accountPath(externalId: string) {
    if (!/^[a-z0-9]+$/i.test(externalId || '')) {
      throw new AdsProviderError('Invalid ad account');
    }
    return `/accounts/${externalId}`;
  }

  // campaign, line item and promoted tweet ids are base36 too
  static entityId(id: string) {
    if (!/^[a-z0-9]+$/i.test(id || '')) {
      throw new AdsProviderError('Invalid id');
    }
    return id;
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

  // main unit to micros, on the currency's smallest unit
  static micros(amount: number, currency: string) {
    const unit = XAdsProvider.denomination(currency);
    return Math.round((amount * 1_000_000) / unit) * unit;
  }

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

  // The targeting options' ids are `${targeting_type}:${targeting_value}`,
  // what a targeting criterion is made of
  static targetingValue(option: AdsTargetingOption, type: string) {
    const prefix = `${type}:`;
    const value = (option?.id || '').startsWith(prefix)
      ? option.id.slice(prefix.length)
      : '';
    if (!value || value.length > 200) {
      throw new AdsProviderError(`Invalid targeting: ${option?.name || ''}`);
    }
    return value;
  }

  static criteria(targeting: AdsTargeting) {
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
    // no gender, or both, is everyone. The age buckets aren't in the docs
    // anymore, so age isn't offered (capabilities)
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
      throw new AdsProviderError('Invalid schedule');
    }
    return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  static schedule(schedule: AdsSchedule, budget: AdsBudget) {
    const start = XAdsProvider.time(schedule?.startTime || Date.now());
    const end = schedule?.endTime ? XAdsProvider.time(schedule.endTime) : '';
    if (end && Date.parse(end) <= Date.parse(start)) {
      throw new AdsProviderError('The end has to be after the start');
    }
    if (budget?.type === 'LIFETIME' && !end) {
      throw new AdsProviderError('A lifetime budget needs an end date');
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
      throw new AdsProviderError('Invalid budget');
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
    return { micros: 0, impressions: 0, clicks: 0 };
  }

  static add(
    to: { micros: number; impressions: number; clicks: number },
    from: { micros: number; impressions: number; clicks: number }
  ) {
    to.micros += from.micros;
    to.impressions += from.impressions;
    to.clicks += from.clicks;
    return to;
  }

  static metrics(sum: {
    micros: number;
    impressions: number;
    clicks: number;
  }): AdsMetrics {
    const spend = sum.micros / 1_000_000;
    return {
      spend,
      impressions: sum.impressions,
      clicks: sum.clicks,
      ctr: sum.impressions ? (sum.clicks / sum.impressions) * 100 : undefined,
      cpc: sum.clicks ? spend / sum.clicks : undefined,
      cpm: sum.impressions ? (spend / sum.impressions) * 1000 : undefined,
    };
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
      throw new AdsProviderError('X did not answer, please try again');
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
    const [campaigns, lineItems, stats] = await Promise.all([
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
        objective: XAdsProvider.objective(items[0]?.objective),
        dailyBudget: XAdsProvider.money(
          campaign.daily_budget_amount_local_micro,
          currency
        ),
        lifetimeBudget: XAdsProvider.money(
          campaign.total_budget_amount_local_micro,
          currency
        ),
        startTime: starts[0],
        // a line item without an end runs until it's paused
        stopTime:
          ends.length && ends.every(Boolean) ? ends.sort().pop() : undefined,
        createdAt: campaign.created_at,
        metrics: XAdsProvider.metrics(
          [...(stats.get(campaign.id)?.values() || [])].reduce(
            (sum, day) => XAdsProvider.add(sum, day),
            XAdsProvider.emptySum()
          )
        ),
      };
    });
  }

  // Spend isn't available for the ACCOUNT entity, so the account's numbers are
  // its campaigns' added up
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsResults> {
    const path = XAdsProvider.accountPath(account.externalId);
    const stats = await this.stats(accessToken, path, 'CAMPAIGN', range);

    const days = new Map<string, ReturnType<typeof XAdsProvider.emptySum>>();
    for (
      let date = range.from;
      date <= range.to;
      date = XAdsProvider.addDays(date, 1)
    ) {
      days.set(date, XAdsProvider.emptySum());
    }
    for (const campaign of stats.values()) {
      for (const [date, sum] of campaign) {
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
      totals: XAdsProvider.metrics(total),
      daily: [...days.entries()].map(([date, sum]) => ({
        date,
        ...XAdsProvider.metrics(sum),
      })),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      // X's own names: line items are "ad groups" in X Ads
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Promoted post' },
      budgetLevel: 'CAMPAIGN',
      // a new post is text and a picture, video views need a video
      goals: ['AWARENESS', 'TRAFFIC', 'ENGAGEMENT'],
      boost: {
        sources: ['tweet'],
        goals: ['AWARENESS', 'TRAFFIC', 'ENGAGEMENT', 'VIDEO_VIEWS'],
      },
      createCampaign: true,
      createAd: true,
      // a promoted post has no status: added to a running ad group it runs
      adStatus: false,
      // a post can be text only
      media: { required: false, types: ['image'] },
      budgetPacing: 'target',
      budgetTypeLocked: false,
      // the post's limit depends on the X account (longer with Premium), X
      // checks it
      textLimits: {},
      preview: 'feed',
      // X has no archive: DELETE is final
      remove: { verb: 'delete', reversible: false },
      callToActions: [],
      targeting: {
        locationTypes: ['country', 'region', 'metro', 'city', 'postal_code'],
        age: false,
        genders: true,
        interests: true,
      },
      declarations: [],
      notes: [
        'The post has to come from an X account the ad account can promote (its own account, or one X added to it)',
        'A traffic campaign needs a link in the post, a video views campaign a video or GIF',
        "A new post is promoted-only: it isn't shown on the profile or to followers. It can have one picture, not a video",
        "Archiving deletes the campaign, ad group or promoted post on X, it can't be undone",
        "A promoted post can't be paused on its own on X, pause its ad group instead",
        'X finalizes the spend within 3 days, until then it is an estimate',
      ],
    };
  }

  async entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string,
    range: AdsDateRange
  ): Promise<AdsEntity[]> {
    const path = XAdsProvider.accountPath(account.externalId);
    const parent = XAdsProvider.entityId(parentId);

    if (level === 'ADSET') {
      const [lineItems, stats] = await Promise.all([
        this.paginate(
          `${path}/line_items`,
          { campaign_ids: parent },
          accessToken
        ),
        this.stats(accessToken, path, 'LINE_ITEM', range, {
          campaign_ids: parent,
        }),
      ]);
      return lineItems.map((lineItem: any) => ({
        ...XAdsProvider.lineItem(lineItem, account.currency),
        metrics: XAdsProvider.metrics(
          [...(stats.get(lineItem.id)?.values() || [])].reduce(
            (sum, day) => XAdsProvider.add(sum, day),
            XAdsProvider.emptySum()
          )
        ),
      }));
    }

    const [promoted, stats] = await Promise.all([
      this.paginate(
        `${path}/promoted_tweets`,
        { line_item_ids: parent },
        accessToken
      ),
      this.stats(accessToken, path, 'PROMOTED_TWEET', range, {
        line_item_ids: parent,
      }),
    ]);
    const details = await this.tweetDetails(
      accessToken,
      path,
      promoted.map((p: any) => p.tweet_id)
    );

    return promoted.map((ad: any) => ({
      ...XAdsProvider.promotedTweet(ad, details),
      metrics: XAdsProvider.metrics(
        [...(stats.get(ad.id)?.values() || [])].reduce(
          (sum, day) => XAdsProvider.add(sum, day),
          XAdsProvider.emptySum()
        )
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
    const stats = await this.stats(accessToken, path, 'PROMOTED_TWEET', range);
    const top = [...stats.entries()]
      .map(([id, days]) => ({
        id,
        metrics: XAdsProvider.metrics(
          [...days.values()].reduce(
            (sum, day) => XAdsProvider.add(sum, day),
            XAdsProvider.emptySum()
          )
        ),
      }))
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
    const details = await this.tweetDetails(
      accessToken,
      path,
      promoted.map((p: any) => p.tweet_id)
    );
    const byId = new Map<string, any>(
      promoted.map((p: any) => [String(p.id), p])
    );

    return top
      .filter((ad) => byId.has(ad.id))
      .map((ad) => ({
        ...XAdsProvider.promotedTweet(byId.get(ad.id), details),
        metrics: ad.metrics,
      }));
  }

  static lineItem(lineItem: any, currency: string): AdsEntity {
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
      startTime: lineItem.start_time || undefined,
      stopTime: lineItem.end_time || undefined,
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
    // be read with with_deleted
    if (change.status === 'ARCHIVED') {
      await this.request('DELETE', url, {}, accessToken);
      return;
    }

    if (level === 'AD') {
      if (
        change.dailyBudget !== undefined ||
        change.lifetimeBudget !== undefined
      ) {
        throw new AdsProviderError(
          'X keeps the budget on the campaign and the ad group'
        );
      }
      // promoted tweets can't be updated, they serve while their ad group
      // and campaign are active (X's own pause deletes them)
      if (change.status === 'PAUSED') {
        throw new AdsProviderError(
          "A promoted post can't be paused on its own on X, pause its ad group instead"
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
    type: 'location' | 'interest',
    query: string
  ): Promise<AdsTargetingOption[]> {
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
      throw new AdsProviderError('This post can not be promoted on X');
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError('This goal is not available on X');
    }

    const [prepared, users] = await Promise.all([
      this.prepare(accessToken, account, spec),
      this.promotableUsers(accessToken, account),
    ]);

    if (!users.some((user: any) => user.user_id === source.accountId)) {
      throw new AdsProviderError(
        "This X account can't be promoted by this ad account, add it on ads.x.com first"
      );
    }

    return this.promote(accessToken, prepared, source.id);
  }

  // The post is created as promoted-only (nullcast) for the identity, with
  // one picture uploaded from the media library. Videos need X's chunked
  // upload and its processing, which isn't done here: publish and boost them.
  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!this.capabilities().goals.includes(spec.goal)) {
      throw new AdsProviderError('This goal is not available for a new X post');
    }
    if (spec.goal === 'TRAFFIC' && !(spec.creative.link || '').trim()) {
      throw new AdsProviderError('A traffic campaign needs a link');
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
      throw new AdsProviderError('This ad group is deleted');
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

  // the promoted-only (nullcast) post of a new ad, as the identity, with its
  // picture uploaded from the media library
  private async newTweet(
    accessToken: string,
    path: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec,
    name: string
  ) {
    if (!/^\d+$/.test(creative?.identityId || '')) {
      throw new AdsProviderError('Choose the X account to post as');
    }
    const media = creative.media?.[0];
    if (media && media.type !== 'image') {
      throw new AdsProviderError(
        'A new X ad can have a picture, to promote a video publish it and boost the post'
      );
    }

    const link = (creative.link || '').trim();
    const body = (creative.text || '').trim();
    // a website link in the post is what a WEBSITE_CLICKS line item needs
    const text =
      link && !body.includes(link) ? `${body}\n\n${link}`.trim() : body;
    if (!text && !media) {
      throw new AdsProviderError('The post needs a text or a picture');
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
        "This X account can't post ads for this ad account"
      );
    }

    const mediaId = media
      ? await this.uploadImage(accessToken, media.url, creative.identityId)
      : '';

    // media_keys takes the media id (the "Media Library" guide's example)
    const tweet = await this.request(
      'POST',
      XAdsProvider.adsUrl(`${path}/tweet`),
      {
        as_user_id: creative.identityId,
        nullcast: 'true',
        trim_user: 'true',
        name: (name || '').slice(0, 80),
        ...(text ? { text } : {}),
        ...(mediaId ? { media_keys: mediaId } : {}),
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
      throw new AdsProviderError('Choose at least one location');
    }
    const criteria = XAdsProvider.criteria(spec.targeting);
    const times = XAdsProvider.schedule(spec.schedule, spec.budget);
    const budget = XAdsProvider.budget(spec.budget, times, account.currency);
    const name = (spec.name || 'Postiz').slice(0, 255);

    // a campaign is paid by a funding instrument, created on ads.x.com
    const instruments = await this.paginate(
      `${path}/funding_instruments`,
      {},
      accessToken
    );
    const funding = instruments.find((i) => XAdsProvider.canFund(i));
    if (!funding) {
      throw new AdsProviderError(
        'This X ad account has no payment method that can pay for a campaign, add one on ads.x.com'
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
        objective: XAdsProvider.objectives[spec.goal],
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
        throw new AdsProviderError(failed);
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
  // owner so the post made for it can use the picture
  private async uploadImage(accessToken: string, url: string, owner: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid picture');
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
        'Could not read the picture, please try again'
      );
    }
    if (bytes.length > XAdsProvider.maxImageBytes) {
      throw new AdsProviderError('X takes pictures up to 5 MB');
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
    return String(id);
  }

  // The numbers per entity and per day. Active entities says which entities
  // had numbers (and on which placements), only those are asked for: in
  // windows of 7 days, 20 entities at a time.
  private async stats(
    accessToken: string,
    path: string,
    entity: 'CAMPAIGN' | 'LINE_ITEM' | 'PROMOTED_TWEET',
    range: AdsDateRange,
    filter: Record<string, string> = {}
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

    const stats = new Map<
      string,
      Map<string, ReturnType<typeof XAdsProvider.emptySum>>
    >();
    if (!active.size) {
      return stats;
    }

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
        ).map((ids) =>
          this.request(
            'GET',
            XAdsProvider.adsUrl(`/stats${path}`),
            {
              entity,
              entity_ids: ids.join(','),
              start_time: window.from,
              end_time: window.to,
              granularity: 'DAY',
              metric_groups: 'ENGAGEMENT,BILLING',
              placement,
            },
            accessToken
          )
        )
      );

      for (const response of await Promise.all(requests)) {
        for (const row of response?.data || []) {
          const days =
            stats.get(row.id) ||
            new Map<string, ReturnType<typeof XAdsProvider.emptySum>>();
          for (const segment of row.id_data || []) {
            const metrics = segment?.metrics || {};
            const length = Math.max(
              metrics.impressions?.length || 0,
              metrics.billed_charge_local_micro?.length || 0,
              metrics.clicks?.length || 0
            );
            // the series has a value per day of the window, null for none
            for (let i = 0; i < length; i++) {
              const date = XAdsProvider.addDays(window.from, i);
              const day = days.get(date) || XAdsProvider.emptySum();
              days.set(
                date,
                XAdsProvider.add(day, {
                  micros: Number(metrics.billed_charge_local_micro?.[i]) || 0,
                  impressions: Number(metrics.impressions?.[i]) || 0,
                  clicks: Number(metrics.clicks?.[i]) || 0,
                })
              );
            }
          }
          stats.set(row.id, days);
        }
      }
    }

    return stats;
  }

  private async paginate(
    path: string,
    params: Record<string, string>,
    accessToken: string
  ) {
    const rows: any[] = [];
    let cursor = '';
    for (let page = 0; page < XAdsProvider.maxPages; page++) {
      const response = await this.request(
        'GET',
        XAdsProvider.adsUrl(path),
        {
          ...params,
          count: XAdsProvider.pageSize,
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
      throw new AdsProviderError('X did not answer, please try again');
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      return body;
    }

    const message = XAdsProvider.errorMessage(body);

    // UNAUTHORIZED_ACCESS: the token was revoked or is invalid
    if (response.status === 401) {
      throw new AdsTokenError(message || 'Invalid token');
    }

    if (response.status === 429) {
      throw new AdsProviderError(
        'X limits how often ads can be read and changed, please try again in a few minutes'
      );
    }

    throw new AdsProviderError(message || 'X refused the request');
  }
}
