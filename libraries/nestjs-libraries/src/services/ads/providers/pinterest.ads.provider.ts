import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import {
  AdsAccountDetails,
  AdsAccountReference,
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

// Pinterest's Ads API (v5). It uses the channels' Pinterest app
// (PINTEREST_CLIENT_ID / PINTEREST_CLIENT_SECRET): the app needs the redirect
// URI <FRONTEND_URL>/ads/connect/pinterest and Ads API access. Trial access
// is capped at 1,000 calls a day, Standard access is needed for real use.
// Pinterest's developer guidelines restrict storing ads data: everything is
// read live, nothing of it is kept.
@AdsProvider({ provider: 'pinterest' })
export class PinterestAdsProvider extends AdsProviderAbstract {
  identifier = 'pinterest';
  name = 'Pinterest';

  static readonly api = 'https://api.pinterest.com/v5';
  static readonly timeout = 30_000;
  // ads:read is enough to show the ad accounts and their results
  static readonly requiredScopes = ['ads:read'];
  // ads:write changes campaigns, user_accounts:read reads the profile the ads
  // run as, pins and boards read the boosted Pin and create the ad-only Pin
  // of a campaign made from new content
  static readonly scopes = [
    'ads:read',
    'ads:write',
    'user_accounts:read',
    'pins:read',
    'pins:write',
    'boards:read',
    'boards:write',
  ];
  // following `bookmark` stops there, a login with more is very unusual
  static readonly maxPages = 20;
  static readonly pageSize = '250';
  // analytics take at most 250 ids per request
  static readonly idsPerRequest = 250;
  // the Pins of a list of ads are read one by one, this many together
  static readonly pinsAtOnce = 10;
  // the live analytics reach 90 days back from today (UTC), 90 days per
  // request; one day less of each, so a day counted in another time zone
  // never crosses the limit
  static readonly analyticsDays = 89;
  // money is in micro units of the ad account's currency
  static readonly micro = 1_000_000;
  // the ad's own (paid) numbers, _2 columns are earned ones
  static readonly metricColumns = [
    'SPEND_IN_MICRO_DOLLAR',
    'IMPRESSION_1',
    'CLICKTHROUGH_1',
  ];

  // summary_status (falling back to status) of campaigns, ad groups and ads
  static readonly entityStatuses: Record<string, AdsEntityStatus> = {
    RUNNING: 'ACTIVE',
    ACTIVE: 'ACTIVE',
    APPROVED: 'ACTIVE',
    NOT_STARTED: 'ACTIVE',
    PAUSED: 'PAUSED',
    // not running anymore, but not deleted either
    COMPLETED: 'PAUSED',
    DRAFT: 'PAUSED',
    PENDING: 'IN_REVIEW',
    REJECTED: 'REJECTED',
    ADVERTISER_DISABLED: 'ISSUES',
    ARCHIVED: 'ARCHIVED',
    DELETED_DRAFT: 'ARCHIVED',
  };

  // the objective and what the ad group is billed on, per goal. Both are
  // campaign budget optimization objectives: the budget and the schedule are
  // on the campaign. Video completion is left out, the docs don't say what
  // its ad groups are billed on.
  static readonly goals: Partial<
    Record<AdsGoal, { objective: string; billableEvent: string }>
  > = {
    AWARENESS: { objective: 'AWARENESS', billableEvent: 'IMPRESSION' },
    TRAFFIC: { objective: 'CONSIDERATION', billableEvent: 'CLICKTHROUGH' },
  };

  // the call to actions of consideration campaigns (CustomizableCTAType)
  static readonly callToActions = [
    'LEARN_MORE',
    'SHOP_NOW',
    'BOOK_NOW',
    'SIGN_UP',
    'VISIT_SITE',
    'BUY_NOW',
    'GET_OFFER',
    'ORDER_NOW',
  ];

  static readonly levelPaths: Record<AdsLevel, string> = {
    CAMPAIGN: 'campaigns',
    ADSET: 'ad_groups',
    AD: 'ads',
  };

  // the ad creative type of a Pin, from its media
  static readonly creativeTypes: Record<string, string> = {
    image: 'REGULAR',
    video: 'VIDEO',
    multiple_images: 'CAROUSEL',
  };

  static clientId() {
    return process.env.PINTEREST_CLIENT_ID || '';
  }

  static clientSecret() {
    return process.env.PINTEREST_CLIENT_SECRET || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/pinterest`;
  }

  static money(
    micros: number | string | null | undefined,
    currency: string
  ): AdsMoney | undefined {
    const amount = Number(micros);
    if (!micros || !Number.isFinite(amount) || amount <= 0) {
      return undefined;
    }
    return { amount: amount / PinterestAdsProvider.micro, currency };
  }

  // in micro units, the opposite of money()
  static micros(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AdsProviderError('The budget must be more than 0');
    }
    return Math.round(amount * PinterestAdsProvider.micro);
  }

  // rows of analytics added up. Spend comes in micro units; ctr, cpc and cpm
  // are worked out from the paid numbers so they read like the other
  // networks' (ctr in percent). A column without a value is left out.
  static metrics(rows: any[]): AdsMetrics {
    const total = (column: string) =>
      rows.reduce((sum, row) => {
        const value = Number(row?.[column]);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);

    const spend = total('SPEND_IN_MICRO_DOLLAR') / PinterestAdsProvider.micro;
    const impressions = total('IMPRESSION_1');
    const clicks = total('CLICKTHROUGH_1');

    return {
      spend,
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
    };
  }

  // CONSIDERATION as a label: Consideration
  static objective(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // summary_status already counts the schedule, the budget, the parents and
  // the review; status is the advertiser's own switch
  static readonly deliveryStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    RUNNING: { state: 'ACTIVE' },
    ACTIVE: { state: 'ACTIVE' },
    APPROVED: { state: 'ACTIVE' },
    NOT_STARTED: { state: 'SCHEDULED' },
    PAUSED: { state: 'OFF' },
    COMPLETED: { state: 'COMPLETED', reason: 'ENDED' },
    DRAFT: { state: 'DRAFT' },
    PENDING: { state: 'IN_REVIEW' },
    REJECTED: { state: 'REJECTED', reason: 'POLICY' },
    ADVERTISER_DISABLED: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ARCHIVED: { state: 'ARCHIVED' },
    DELETED_DRAFT: { state: 'DELETED' },
  };

  static delivery(row: any): AdsDelivery {
    const own = String(row?.status || '');
    const known = PinterestAdsProvider.deliveryStates[
      row?.summary_status || own
    ] || { state: 'NOT_DELIVERING' as const, reason: 'OTHER' as const };
    // paused although its own switch is on: a campaign above it is off
    const state =
      known.state === 'OFF' && own === 'ACTIVE'
        ? { state: 'NOT_DELIVERING' as const, reason: 'PARENT_OFF' as const }
        : known;
    // finished, a draft or archived: it can't be switched anymore
    const switchable =
      ['ACTIVE', 'OFF', 'SCHEDULED', 'IN_REVIEW'].includes(known.state) ||
      state.reason === 'PARENT_OFF';
    return {
      switch: !switchable
        ? null
        : own === 'ACTIVE'
        ? 'ON'
        : own === 'PAUSED'
        ? 'OFF'
        : null,
      ...state,
      ...(state.reason === 'OTHER' && row?.summary_status
        ? { text: String(row.summary_status) }
        : {}),
    };
  }

  static status(row: any): AdsEntityStatus {
    return (
      PinterestAdsProvider.entityStatuses[row?.summary_status] ||
      PinterestAdsProvider.entityStatuses[row?.status] ||
      'ISSUES'
    );
  }

  // Unix seconds as ISO 8601 (-1 is how an end time is cleared)
  static time(value?: number | string | null) {
    const seconds = Number(value);
    return value && Number.isFinite(seconds) && seconds > 0
      ? new Date(seconds * 1000).toISOString()
      : undefined;
  }

  // ISO 8601 as the Unix seconds Pinterest takes
  static unix(value?: string) {
    if (!value) {
      return undefined;
    }
    const time = Date.parse(value);
    if (!Number.isFinite(time)) {
      throw new AdsProviderError('Invalid schedule');
    }
    return Math.floor(time / 1000);
  }

  // an IANA name, the reports are in UTC when the ad account has none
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

  // campaigns keep a daily or a lifetime spend cap, ad groups a budget of
  // their budget_type (none when their campaign holds it), ads none
  static budgets(level: AdsLevel, row: any, currency: string) {
    if (level === 'CAMPAIGN') {
      return {
        dailyBudget: PinterestAdsProvider.money(row.daily_spend_cap, currency),
        lifetimeBudget: PinterestAdsProvider.money(
          row.lifetime_spend_cap,
          currency
        ),
      };
    }
    if (level === 'ADSET') {
      const budget = PinterestAdsProvider.money(
        row.budget_in_micro_currency,
        currency
      );
      return {
        dailyBudget: row.budget_type === 'DAILY' ? budget : undefined,
        lifetimeBudget: row.budget_type === 'LIFETIME' ? budget : undefined,
      };
    }
    return {};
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
      name: row.name || (level === 'AD' ? `Pin ${row.pin_id}` : String(row.id)),
      status: PinterestAdsProvider.status(row),
      platformStatus: row.summary_status || row.status || '',
      delivery: PinterestAdsProvider.delivery(row),
      ...PinterestAdsProvider.budgets(level, row, currency),
      startTime: PinterestAdsProvider.time(row.start_time),
      stopTime: PinterestAdsProvider.time(row.end_time),
      metrics,
    };
  }

  // an ad is a Pin: its picture (the first of a carousel, the cover of a
  // video), its title and description
  static pinCreative(pin: any): AdsCreativePreview {
    const media = pin?.media || {};
    const item = media.items?.[0] || media;
    const images = item.images || {};
    return {
      thumbnail:
        images['400x300']?.url ||
        images['600x']?.url ||
        item.cover_image_url ||
        images['150x150']?.url ||
        undefined,
      image:
        images['1200x']?.url ||
        images['600x']?.url ||
        item.cover_image_url ||
        undefined,
      video: item.item_type === 'video' || media.media_type === 'video',
      text: pin?.description || undefined,
      headline: pin?.title || undefined,
      url: PinterestAdsProvider.pinUrl(pin?.id),
    };
  }

  static pinUrl(id: any) {
    return /^\d+$/.test(String(id || ''))
      ? `https://www.pinterest.com/pin/${id}/`
      : undefined;
  }

  // the days of the range the live analytics can return (older ones come
  // back empty), in windows of at most 90 days
  static windows(range: AdsDateRange, now = new Date()): AdsDateRange[] {
    const day = 86_400_000;
    const parse = (date: string) => Date.parse(`${date}T00:00:00Z`);
    const format = (time: number) => new Date(time).toISOString().slice(0, 10);

    const today = parse(format(now.getTime()));
    let from = Math.max(
      parse(range.from),
      today - PinterestAdsProvider.analyticsDays * day
    );
    // the ad account's day can be one ahead of UTC
    const to = Math.min(parse(range.to), today + day);

    const windows: AdsDateRange[] = [];
    while (Number.isFinite(from) && from <= to) {
      const end = Math.min(to, from + PinterestAdsProvider.analyticsDays * day);
      windows.push({ from: format(from), to: format(end) });
      from = end + day;
    }
    return windows;
  }

  // the analytics query of one window. Reports are in UTC unless the ad
  // account has a time zone (asking for it without one is refused), which
  // is what timezoneName says
  static reportQuery(
    account: AdsAccountReference,
    window: AdsDateRange,
    granularity: 'TOTAL' | 'DAY'
  ) {
    return {
      start_date: window.from,
      end_date: window.to,
      granularity,
      columns: PinterestAdsProvider.metricColumns.join(','),
      ...(account.timezoneName !== 'UTC'
        ? { reporting_timezone: 'AD_ACCOUNT_TIME_ZONE' }
        : {}),
    };
  }

  // locations are found as LOCATION:US (country), LOCATION:807 (metro area)
  // or GEO:US-CA (region), interests as INTEREST:{id}, and sent back in the
  // field they came from
  static targetingSpec(targeting: AdsTargeting) {
    const spec: Record<string, string | string[]> = {};
    const add = (option: AdsTargetingOption, fields: string[]) => {
      const separator = option.id.indexOf(':');
      const field = option.id.slice(0, separator);
      const code = option.id.slice(separator + 1);
      if (separator < 1 || !code || !fields.includes(field)) {
        throw new AdsProviderError(`Pinterest can't target ${option.name}`);
      }
      spec[field] = [...((spec[field] as string[]) || []), code];
    };

    for (const location of targeting.locations || []) {
      add(location, ['LOCATION', 'GEO']);
    }
    if (!spec.LOCATION && !spec.GEO) {
      throw new AdsProviderError('Choose at least one location');
    }
    for (const interest of targeting.interests || []) {
      add(interest, ['INTEREST']);
    }

    if (targeting.genders?.length === 1) {
      spec.GENDER = [targeting.genders[0]];
    }

    // both or neither, from 18 to 65, and 65+ for the oldest
    if (targeting.ageMin || targeting.ageMax) {
      const min = Math.min(65, Math.max(18, targeting.ageMin || 18));
      const max = Math.max(min, targeting.ageMax || 65);
      spec.MINIMUM_AGE = String(min);
      spec.MAXIMUM_AGE = max >= 65 ? '65+' : String(max);
    }

    return spec;
  }

  // the targeting options come as a list holding a map of code to name (the
  // API's own sample); objects with an id and a name are read too
  static targetingEntries(answer: any): Array<[string, string]> {
    const entries: Array<[string, string]> = [];
    for (const item of [answer].flat()) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      if (item.id !== undefined && typeof item.name === 'string') {
        entries.push([String(item.id), item.name]);
        continue;
      }
      for (const [code, name] of Object.entries(item)) {
        if (typeof name === 'string') {
          entries.push([code, name]);
        }
      }
    }
    return entries;
  }

  // LOCATION holds countries (two letters) and metro areas (numbers), GEO
  // regions
  static targetingType(field: string, code: string) {
    if (field === 'INTEREST') {
      return 'interest';
    }
    if (field === 'GEO') {
      return 'region';
    }
    return /^[A-Z]{2}$/.test(code) ? 'country' : 'metro';
  }

  // what Pinterest wrote back for the first item of a write: writes take a
  // list and answer per item, a refused item has exceptions (a list for
  // campaigns and ad groups, a single one for ads) instead of data
  static written(body: any) {
    const item = body?.items?.[0];
    const exception = [item?.exceptions].flat().find((e: any) => e?.message);
    if (exception || !item?.data?.id) {
      throw new AdsProviderError(
        exception?.message || 'Pinterest refused the request'
      );
    }
    return item.data;
  }

  static accountPath(externalId: string) {
    if (!/^\d+$/.test(externalId)) {
      throw new AdsProviderError('Invalid ad account');
    }
    return `/ad_accounts/${externalId}`;
  }

  static checkId(id: string) {
    if (!/^\d+$/.test(id)) {
      throw new AdsProviderError('Invalid id');
    }
  }

  isEnabled() {
    return (
      !!PinterestAdsProvider.clientId() && !!PinterestAdsProvider.clientSecret()
    );
  }

  async generateAuthUrl() {
    const state = makeSecureId(32);
    return {
      url:
        'https://www.pinterest.com/oauth/' +
        `?client_id=${PinterestAdsProvider.clientId()}` +
        `&redirect_uri=${encodeURIComponent(
          PinterestAdsProvider.redirectUri()
        )}` +
        '&response_type=code' +
        `&scope=${encodeURIComponent(PinterestAdsProvider.scopes.join(','))}` +
        `&state=${state}`,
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
      redirect_uri: PinterestAdsProvider.redirectUri(),
      // apps made before September 25, 2025 only get the refresh token that
      // keeps renewing when they ask for it, newer apps ignore it
      continuous_refresh: 'true',
    });

    const details = await this.details(token, '');
    if (
      PinterestAdsProvider.requiredScopes.some(
        (s) => !details.scopes.includes(s)
      )
    ) {
      throw new AdsProviderError(
        'Please allow Postiz to access your ad accounts and try again'
      );
    }
    return details;
  }

  // the access token lasts 30 days, the refresh token 60 days and every
  // refresh returns a new one
  async refreshToken(refreshToken: string): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return this.details(token, refreshToken);
  }

  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    // the ones the login owns and the ones shared with it (Business Access)
    const accounts = await this.paginate('/ad_accounts', accessToken, {
      include_shared_accounts: 'true',
    });

    return accounts
      .filter((account: any) => account?.id)
      .map((account: any) => ({
        id: String(account.id),
        name: account.name || String(account.id),
        currency: String(account.currency || '').toUpperCase(),
        timezoneName: PinterestAdsProvider.timezone(account.time_zone),
        // the API has no status for an ad account, a listed one can be used
        status: 'ACTIVE' as const,
        platformStatus: '',
        business: account.owner?.username,
      }));
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const campaigns = await this.paginate(`${path}/campaigns`, accessToken, {});

    const metrics = await this.metricsOf(
      accessToken,
      account,
      `${path}/campaigns/analytics`,
      { ids: 'campaign_ids', column: 'CAMPAIGN_ID' },
      campaigns.map((campaign: any) => String(campaign.id)),
      range
    );

    return campaigns.map((campaign: any) => ({
      id: String(campaign.id),
      name: campaign.name,
      status: PinterestAdsProvider.status(campaign),
      platformStatus: campaign.summary_status || campaign.status || '',
      delivery: PinterestAdsProvider.delivery(campaign),
      objective: PinterestAdsProvider.objective(campaign.objective_type),
      ...PinterestAdsProvider.budgets('CAMPAIGN', campaign, account.currency),
      startTime: PinterestAdsProvider.time(campaign.start_time),
      stopTime: PinterestAdsProvider.time(campaign.end_time),
      createdAt: PinterestAdsProvider.time(campaign.created_time),
      metrics: metrics.get(String(campaign.id)),
    }));
  }

  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsResults> {
    const path = PinterestAdsProvider.accountPath(account.externalId);

    const rows: any[] = [];
    for (const window of PinterestAdsProvider.windows(range)) {
      const answer = await this.request(`${path}/analytics`, accessToken, {
        query: PinterestAdsProvider.reportQuery(account, window, 'DAY'),
      });
      rows.push(...(Array.isArray(answer) ? answer : []));
    }

    const days = new Map<string, any[]>();
    for (const row of rows) {
      const date = String(row?.DATE || '').slice(0, 10);
      if (date) {
        days.set(date, [...(days.get(date) || []), row]);
      }
    }

    // spend, impressions and clicks add up, the totals are the days summed
    return {
      currency: account.currency,
      totals: PinterestAdsProvider.metrics(rows),
      daily: [...days.keys()].sort().map((date) => ({
        date,
        ...PinterestAdsProvider.metrics(days.get(date)!),
      })),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Ad' },
      budgetLevel: 'CAMPAIGN',
      goals: ['AWARENESS', 'TRAFFIC'],
      boost: { sources: ['pin'], goals: ['AWARENESS', 'TRAFFIC'] },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      // a video becomes a Pin only minutes after Pinterest processed it
      media: { required: true, types: ['image'] },
      budgetPacing: 'even',
      // the budget type of an ad group can't change after it is created
      budgetTypeLocked: true,
      // the Pin's description and title (newPin checks them too)
      textLimits: { text: 800, headline: 100 },
      preview: 'pin',
      // "Once something has been archived, it can't be restored"
      remove: { verb: 'archive', reversible: false },
      callToActions: PinterestAdsProvider.callToActions,
      targeting: {
        locationTypes: ['country', 'region', 'metro'],
        age: true,
        genders: true,
        interests: true,
      },
      declarations: [],
      notes: [
        'Postiz creates everything paused; Pinterest reviews the ad before it runs.',
        'The budget and the schedule are set on the campaign (campaign budget optimization), Pinterest sets the bids.',
        'A boosted Pin stays as it is on its board, Postiz never makes it ad-only.',
        'A new campaign creates an ad-only Pin from an image, kept on the "Ad-only Pins" board; to advertise a video, publish it as a Pin and boost it.',
        'A call to action shows on Traffic ads only.',
        'Archiving on Pinterest deletes for good, it can not be undone.',
        'Results reach 90 days back.',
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
    PinterestAdsProvider.checkId(parentId);
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const list = `${path}/${PinterestAdsProvider.levelPaths[level]}`;

    // listed under the ad account: a parent of another one has nothing
    const rows = await this.paginate(
      list,
      accessToken,
      level === 'ADSET'
        ? { campaign_ids: [parentId] }
        : { ad_group_ids: [parentId] }
    );

    const metrics = await this.metricsOf(
      accessToken,
      account,
      `${list}/analytics`,
      level === 'ADSET'
        ? { ids: 'ad_group_ids', column: 'AD_GROUP_ID' }
        : { ids: 'ad_ids', column: 'AD_ID' },
      rows.map((row: any) => String(row.id)),
      range
    );

    const creatives =
      level === 'AD'
        ? await this.pinCreatives(
            accessToken,
            account,
            rows.map((row: any) => String(row.pin_id || ''))
          )
        : undefined;

    return rows.map((row: any) => ({
      ...PinterestAdsProvider.entityFrom(
        level,
        row,
        account.currency,
        metrics.get(String(row.id))
      ),
      ...(creatives
        ? {
            creative: creatives.get(String(row.pin_id)) || {
              url: PinterestAdsProvider.pinUrl(row.pin_id),
            },
          }
        : {}),
    }));
  }

  // every ad of the ad account (archived ones too: they may have spent in
  // the range), their numbers, and the Pins of the most spent
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const list = `${path}/${PinterestAdsProvider.levelPaths.AD}`;
    const rows = await this.paginate(list, accessToken, {
      entity_statuses: ['ACTIVE', 'PAUSED', 'ARCHIVED'],
    });
    if (!rows.length) {
      return [];
    }

    const metrics = await this.metricsOf(
      accessToken,
      account,
      `${list}/analytics`,
      { ids: 'ad_ids', column: 'AD_ID' },
      rows.map((row: any) => String(row.id)),
      range
    );
    const top = rows
      .map((row: any) => ({ row, metrics: metrics.get(String(row.id)) }))
      .filter(
        (ad) =>
          !!ad.metrics && (ad.metrics.impressions > 0 || ad.metrics.spend > 0)
      )
      .sort((a, b) => b.metrics!.spend - a.metrics!.spend)
      .slice(0, limit);

    const creatives = await this.pinCreatives(
      accessToken,
      account,
      top.map((ad) => String(ad.row.pin_id || ''))
    );

    return top.map((ad) => ({
      ...PinterestAdsProvider.entityFrom(
        'AD',
        ad.row,
        account.currency,
        ad.metrics
      ),
      creative: creatives.get(String(ad.row.pin_id)) || {
        url: PinterestAdsProvider.pinUrl(ad.row.pin_id),
      },
    }));
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    return PinterestAdsProvider.entityFrom(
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
    const path = PinterestAdsProvider.accountPath(account.externalId);

    const update: Record<string, any> = { id: String(row.id) };
    if (change.status) {
      update.status = change.status;
    }

    const daily = change.dailyBudget !== undefined;
    const lifetime = change.lifetimeBudget !== undefined;
    if (daily && lifetime) {
      throw new AdsProviderError('Set a daily or a lifetime budget, not both');
    }
    if (daily || lifetime) {
      const amount = PinterestAdsProvider.micros(
        daily ? change.dailyBudget! : change.lifetimeBudget!
      );
      if (level === 'AD') {
        throw new AdsProviderError(
          'An ad has no budget on Pinterest, change it on its campaign'
        );
      }
      if (level === 'CAMPAIGN') {
        // a campaign has one kind of spend cap, never both
        if (daily ? row.lifetime_spend_cap > 0 : row.daily_spend_cap > 0) {
          throw new AdsProviderError(
            `This campaign has a ${daily ? 'lifetime' : 'daily'} budget`
          );
        }
        update[daily ? 'daily_spend_cap' : 'lifetime_spend_cap'] = amount;
      } else {
        if (row.budget_type === 'CBO_ADGROUP') {
          throw new AdsProviderError(
            'The budget of this ad group is set on its campaign'
          );
        }
        if (row.budget_type !== (daily ? 'DAILY' : 'LIFETIME')) {
          throw new AdsProviderError(
            `This ad group has a ${daily ? 'lifetime' : 'daily'} budget`
          );
        }
        update.budget_in_micro_currency = amount;
      }
    }

    if (Object.keys(update).length === 1) {
      return;
    }

    PinterestAdsProvider.written(
      await this.request(
        `${path}/${PinterestAdsProvider.levelPaths[level]}`,
        accessToken,
        { method: 'PATCH', body: [update] }
      )
    );
  }

  // ads run as the profile that owns the ad account
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    PinterestAdsProvider.accountPath(account.externalId);
    const owner = await this.request('/user_account', accessToken, {
      query: { ad_account_id: account.externalId },
    });
    if (!owner?.id) {
      return [];
    }

    return [
      {
        id: String(owner.id),
        name: owner.business_name || owner.username || String(owner.id),
        picture: owner.profile_image || undefined,
        type: 'pinterest',
      },
    ];
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest',
    query: string
  ): Promise<AdsTargetingOption[]> {
    PinterestAdsProvider.accountPath(account.externalId);
    const search = query.trim().toLowerCase();

    // the API lists every option of a field, they are matched here
    const found: Array<{ at: number; option: AdsTargetingOption }> = [];
    for (const field of type === 'interest'
      ? ['INTEREST']
      : ['LOCATION', 'GEO']) {
      const answer = await this.request(
        `/resources/targeting/${field}`,
        accessToken,
        { query: { ad_account_id: account.externalId } }
      );
      for (const [code, name] of PinterestAdsProvider.targetingEntries(
        answer
      )) {
        const at = name.toLowerCase().indexOf(search);
        if (at === -1) {
          continue;
        }
        found.push({
          at,
          option: {
            id: `${field}:${code}`,
            name,
            type: PinterestAdsProvider.targetingType(field, code),
            ...(field === 'GEO' && code.includes('-')
              ? { description: code.split('-')[0] }
              : {}),
          },
        });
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

  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    if (
      spec.source.network !== 'pinterest' ||
      spec.source.type !== 'pin' ||
      !/^\d+$/.test(spec.source.id)
    ) {
      throw new AdsProviderError('This post can not be boosted on Pinterest');
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError('This goal is not available for a boost');
    }

    // read as the ad account's owner, the profile the ads run as
    const pin = await this.request(`/pins/${spec.source.id}`, accessToken, {
      query: { ad_account_id: account.externalId },
    });

    // the creative type follows the Pin's media; an idea Pin is not standard
    const creativeType =
      pin?.is_standard === false
        ? 'IDEA'
        : PinterestAdsProvider.creativeTypes[pin?.media?.media_type] ||
          pin?.creative_type;
    if (!creativeType) {
      throw new AdsProviderError('This kind of Pin can not be promoted yet');
    }

    if (spec.goal === 'TRAFFIC' && !spec.link && !pin.link) {
      throw new AdsProviderError(
        'A Traffic ad needs a link, add one to the Pin or to the ad'
      );
    }

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      pinId: String(pin.id || spec.source.id),
      creativeType,
      link: spec.link,
      callToAction: spec.callToAction,
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!PinterestAdsProvider.goals[spec.goal]) {
      throw new AdsProviderError('This goal is not available');
    }

    if (spec.goal === 'TRAFFIC' && !spec.creative.link) {
      throw new AdsProviderError('A Traffic ad needs a link');
    }

    const pin = await this.newPin(accessToken, account, spec.creative);

    try {
      return await this.createTree(accessToken, account, {
        name: spec.name,
        goal: spec.goal,
        budget: spec.budget,
        schedule: spec.schedule,
        targeting: spec.targeting,
        pinId: pin,
        creativeType: 'REGULAR',
        callToAction: spec.creative.callToAction,
      });
    } catch (err) {
      await this.deletePin(accessToken, account, pin);
      throw err;
    }
  }

  // a new ad in an ad group that already exists, PAUSED
  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    // only an ad group of this ad account
    const adGroup = await this.entity(
      accessToken,
      account,
      'ADSET',
      spec.adSetId
    );
    if (adGroup.status === 'ARCHIVED') {
      throw new AdsProviderError('This ad group is archived');
    }
    const callToAction = spec.creative.callToAction;
    if (
      callToAction &&
      !PinterestAdsProvider.callToActions.includes(callToAction)
    ) {
      throw new AdsProviderError('This call to action is not available');
    }

    // a call to action shows on Traffic (consideration) campaigns only
    const campaign = await this.row(
      accessToken,
      account,
      'CAMPAIGN',
      String(adGroup.parentId)
    );
    const traffic =
      campaign?.objective_type === PinterestAdsProvider.goals.TRAFFIC.objective;

    const pin = await this.newPin(accessToken, account, spec.creative);
    try {
      const id = await this.createAdRow(
        accessToken,
        PinterestAdsProvider.accountPath(account.externalId),
        {
          name: spec.name,
          adGroupId: adGroup.id,
          pinId: pin,
          creativeType: 'REGULAR',
          callToAction: traffic ? callToAction : undefined,
        }
      );
      return { entities: [{ level: 'AD', id }] };
    } catch (err) {
      await this.deletePin(accessToken, account, pin);
      throw err;
    }
  }

  // a PAUSED ad of a Pin in an ad group
  private async createAdRow(
    accessToken: string,
    path: string,
    ad: {
      name: string;
      adGroupId: string;
      pinId: string;
      creativeType: string;
      link?: string;
      callToAction?: string;
    }
  ): Promise<string> {
    // is_removable is never sent: true makes the promoted Pin ad-only
    const row = PinterestAdsProvider.written(
      await this.request(`${path}/ads`, accessToken, {
        method: 'POST',
        body: [
          {
            name: ad.name,
            ad_group_id: ad.adGroupId,
            pin_id: ad.pinId,
            creative_type: ad.creativeType,
            status: 'PAUSED',
            ...(ad.link ? { destination_url: ad.link } : {}),
            ...(ad.callToAction
              ? { customizable_cta_type: ad.callToAction }
              : {}),
          },
        ],
      })
    );
    return String(row.id);
  }

  // a Pin made for an ad that could not be created: nothing else uses it
  private async deletePin(
    accessToken: string,
    account: AdsAccountReference,
    pin: string
  ) {
    await this.request(`/pins/${pin}`, accessToken, {
      method: 'DELETE',
      query: { ad_account_id: account.externalId },
    }).catch(() => undefined);
  }

  // a Pin made only for an ad, from one image of the media library: an
  // ad-only Pin goes to the "Ad-only Pins" board, so it needs no board of the
  // profile, and can't be saved by others. Only ever for a Pin created here,
  // never for a boosted one.
  private async newPin(
    accessToken: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec
  ) {
    const media = creative.media[0];
    if (!media) {
      throw new AdsProviderError('Add an image to the ad');
    }
    // a video becomes a Pin only after Pinterest processed it, minutes later
    if (media.type !== 'image') {
      throw new AdsProviderError(
        'A new Pinterest ad takes an image. To advertise a video, publish it as a Pin and boost it'
      );
    }

    const [owner] = await this.identities(accessToken, account);
    if (!owner || owner.id !== creative.identityId) {
      throw new AdsProviderError(
        'Choose the Pinterest profile of this ad account'
      );
    }

    const title = creative.headline || '';
    const description = creative.text || creative.description || '';
    if (title.length > 100) {
      throw new AdsProviderError('A Pinterest title is up to 100 characters');
    }
    if (description.length > 800) {
      throw new AdsProviderError(
        'A Pinterest description is up to 800 characters'
      );
    }

    const pin = await this.request('/pins', accessToken, {
      method: 'POST',
      query: { ad_account_id: account.externalId },
      body: {
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(creative.link ? { link: creative.link } : {}),
        is_removable: true,
        media_source: { source_type: 'image_url', url: media.url },
      },
    });
    if (!pin?.id) {
      throw new AdsProviderError('Pinterest did not create the Pin');
    }
    return String(pin.id);
  }

  // campaign (budget and schedule) > ad group (who) > ad (the Pin), all
  // PAUSED: Pinterest starts what it creates right away unless told. What
  // was created is archived again when a later step fails.
  private async createTree(
    accessToken: string,
    account: AdsAccountReference,
    tree: {
      name: string;
      goal: AdsGoal;
      budget: AdsBudget;
      schedule: AdsSchedule;
      targeting: AdsTargeting;
      pinId: string;
      creativeType: string;
      link?: string;
      callToAction?: string;
    }
  ): Promise<AdsCreated> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const goal = PinterestAdsProvider.goals[tree.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available');
    }
    if (tree.budget.type === 'LIFETIME' && !tree.schedule.endTime) {
      throw new AdsProviderError('A lifetime budget needs an end date');
    }
    if (
      tree.callToAction &&
      !PinterestAdsProvider.callToActions.includes(tree.callToAction)
    ) {
      throw new AdsProviderError('This call to action is not available');
    }

    const budget = PinterestAdsProvider.micros(tree.budget.amount);
    const targeting = PinterestAdsProvider.targetingSpec(tree.targeting);
    const start = PinterestAdsProvider.unix(tree.schedule.startTime);
    const end = PinterestAdsProvider.unix(tree.schedule.endTime);
    const created: AdsCreated['entities'] = [];

    try {
      const campaign = PinterestAdsProvider.written(
        await this.request(`${path}/campaigns`, accessToken, {
          method: 'POST',
          body: [
            {
              name: tree.name,
              status: 'PAUSED',
              objective_type: goal.objective,
              // the campaign holds the budget and spreads it on its ad groups
              is_campaign_budget_optimization: true,
              ...(tree.budget.type === 'DAILY'
                ? { daily_spend_cap: budget }
                : { lifetime_spend_cap: budget }),
              // with the budget on the campaign, so is the schedule
              ...(start ? { start_time: start } : {}),
              ...(end ? { end_time: end } : {}),
            },
          ],
        })
      );
      created.push({ level: 'CAMPAIGN', id: String(campaign.id) });

      const adGroup = PinterestAdsProvider.written(
        await this.request(`${path}/ad_groups`, accessToken, {
          method: 'POST',
          body: [
            {
              name: tree.name,
              campaign_id: String(campaign.id),
              status: 'PAUSED',
              budget_type: 'CBO_ADGROUP',
              billable_event: goal.billableEvent,
              bid_strategy_type: 'AUTOMATIC_BID',
              targeting_spec: targeting,
              // the audience chosen is the audience, Pinterest doesn't widen
              // it (Performance+ targeting is on unless turned off)
              auto_targeting_enabled: false,
            },
          ],
        })
      );
      created.push({ level: 'ADSET', id: String(adGroup.id) });

      created.push({
        level: 'AD',
        id: await this.createAdRow(accessToken, path, {
          name: tree.name,
          adGroupId: String(adGroup.id),
          pinId: tree.pinId,
          creativeType: tree.creativeType,
          link: tree.link,
          // a call to action shows on Traffic campaigns only
          callToAction: tree.goal === 'TRAFFIC' ? tree.callToAction : undefined,
        }),
      });

      return { entities: created };
    } catch (err) {
      // Pinterest has no delete, an archived campaign stops with everything
      // in it
      const campaign = created.find((c) => c.level === 'CAMPAIGN');
      if (campaign) {
        await this.request(`${path}/campaigns`, accessToken, {
          method: 'PATCH',
          body: [{ id: campaign.id, status: 'ARCHIVED' }],
        }).catch(() => undefined);
      }
      throw err;
    }
  }

  // a campaign, ad group or ad of the ad account as Pinterest returns it
  private async row(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    PinterestAdsProvider.checkId(id);
    const path = PinterestAdsProvider.accountPath(account.externalId);
    return this.request(
      `${path}/${PinterestAdsProvider.levelPaths[level]}/${id}`,
      accessToken
    );
  }

  // the Pins of ads, read as the ad account's owner; a Pin removed since
  // leaves its ad without a picture
  private async pinCreatives(
    accessToken: string,
    account: AdsAccountReference,
    pinIds: string[]
  ) {
    const creatives = new Map<string, AdsCreativePreview>();
    const ids = [...new Set(pinIds.filter((id) => /^\d+$/.test(id)))];
    for (let i = 0; i < ids.length; i += PinterestAdsProvider.pinsAtOnce) {
      await Promise.all(
        ids.slice(i, i + PinterestAdsProvider.pinsAtOnce).map(async (id) => {
          try {
            const pin = await this.request(`/pins/${id}`, accessToken, {
              query: { ad_account_id: account.externalId },
            });
            creatives.set(id, PinterestAdsProvider.pinCreative(pin));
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

  // the numbers of each id for the range, 250 ids and 90 days per request
  private async metricsOf(
    accessToken: string,
    account: AdsAccountReference,
    path: string,
    key: { ids: string; column: string },
    ids: string[],
    range: AdsDateRange
  ) {
    const rows: any[] = [];
    for (const window of PinterestAdsProvider.windows(range)) {
      for (let i = 0; i < ids.length; i += PinterestAdsProvider.idsPerRequest) {
        const answer = await this.request(path, accessToken, {
          query: {
            ...PinterestAdsProvider.reportQuery(account, window, 'TOTAL'),
            [key.ids]: ids.slice(i, i + PinterestAdsProvider.idsPerRequest),
          },
        });
        rows.push(...(Array.isArray(answer) ? answer : []));
      }
    }

    const byId = new Map<string, any[]>();
    for (const row of rows) {
      const id = String(row?.[key.column] ?? '');
      if (id) {
        byId.set(id, [...(byId.get(id) || []), row]);
      }
    }

    return new Map(
      [...byId].map(([id, list]) => [id, PinterestAdsProvider.metrics(list)])
    );
  }

  // the login behind a token
  private async details(
    token: any,
    refreshToken: string
  ): Promise<AdsAuthDetails> {
    const me = await this.request('/user_account', token.access_token);
    return {
      id: String(me.id),
      name: me.business_name || me.username || String(me.id),
      picture: me.profile_image || '',
      accessToken: token.access_token,
      // a refresh returns a new refresh token, the old one is kept otherwise
      refreshToken: token.refresh_token || refreshToken,
      expiresIn: Number(token.expires_in) || 30 * 24 * 60 * 60,
      // space separated
      scopes: String(token.scope || '')
        .split(/[\s,]+/)
        .filter(Boolean),
    };
  }

  private async token(params: Record<string, string>) {
    let response: Response;
    try {
      response = await fetch(`${PinterestAdsProvider.api}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(
            `${PinterestAdsProvider.clientId()}:${PinterestAdsProvider.clientSecret()}`
          ).toString('base64')}`,
        },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(PinterestAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError('Pinterest did not answer, please try again');
    }

    // a refresh token that is refused (expired after 60 days unused, or
    // revoked) means connecting again
    if (
      params.grant_type === 'refresh_token' &&
      [400, 401].includes(response.status)
    ) {
      const body = await response.json().catch(() => ({}));
      throw new AdsTokenError(
        PinterestAdsProvider.message(body) || 'Invalid refresh token'
      );
    }

    return PinterestAdsProvider.answer(response);
  }

  private async paginate(
    path: string,
    accessToken: string,
    query: Record<string, string | string[]>
  ) {
    const rows: any[] = [];
    let bookmark = '';
    for (let page = 0; page < PinterestAdsProvider.maxPages; page++) {
      const response = await this.request(path, accessToken, {
        query: {
          ...query,
          page_size: PinterestAdsProvider.pageSize,
          ...(bookmark ? { bookmark } : {}),
        },
      });
      rows.push(...(response?.items || []));
      bookmark = response?.bookmark || '';
      if (!bookmark) {
        break;
      }
    }
    return rows;
  }

  private async request(
    path: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      // a list is sent as the same key repeated
      query?: Record<string, string | string[]>;
      body?: any;
    } = {}
  ) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query || {})) {
      for (const item of [value].flat()) {
        query.append(key, item);
      }
    }
    const search = query.toString();

    let response: Response;
    try {
      response = await fetch(
        `${PinterestAdsProvider.api}${path}${search ? `?${search}` : ''}`,
        {
          method: options.method || 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          signal: AbortSignal.timeout(PinterestAdsProvider.timeout),
        }
      );
    } catch (err) {
      throw new AdsProviderError('Pinterest did not answer, please try again');
    }

    return PinterestAdsProvider.answer(response);
  }

  static message(body: any) {
    return (
      body?.message ||
      body?.error_description ||
      (typeof body?.error === 'string' ? body.error : '')
    );
  }

  // errors come as { code, message }; 401 is a token that is not valid
  // anymore (expired or revoked)
  static async answer(response: Response) {
    // a delete answers 204 without a body
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      return body;
    }

    const message = PinterestAdsProvider.message(body);
    if (response.status === 401) {
      throw new AdsTokenError(message || 'Invalid token');
    }
    throw new AdsProviderError(message || 'Pinterest refused the request');
  }
}
