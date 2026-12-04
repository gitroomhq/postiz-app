import { createHmac } from 'crypto';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsAccountStatus,
  AdsAuthDetails,
  AdsBoostSpec,
  AdsBudget,
  AdsCampaign,
  AdsAdSpec,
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

// Meta's Marketing API (Facebook and Instagram ads). It uses the channels'
// Meta app unless FACEBOOK_ADS_APP_ID / FACEBOOK_ADS_APP_SECRET name another
// one, the app needs the "Create & manage ads with Marketing API" use case.
@AdsProvider({ provider: 'meta' })
export class MetaAdsProvider extends AdsProviderAbstract {
  identifier = 'meta';
  name = 'Meta';

  static readonly version = 'v27.0';
  static readonly timeout = 30_000;
  // ads_read is enough to show the ad accounts and their results; changing
  // them needs ads_management, and ads that show a Page (or its Instagram
  // account) need the Page permissions (promote_pages)
  static readonly requiredScopes = ['ads_read'];
  static readonly scopes = [
    'ads_read',
    'ads_management',
    'business_management',
    'pages_show_list',
    'pages_manage_ads',
    'pages_read_engagement',
    'instagram_basic',
  ];
  // following `paging.next` stops there, a login with more is very unusual
  static readonly maxPages = 20;

  // Budgets are in the currency's smallest unit with an offset: 100 for most
  // currencies, 1 for these (Marketing API "Currency codes")
  static readonly offsetOne = [
    'CLP',
    'COP',
    'CRC',
    'HUF',
    'ISK',
    'IDR',
    'JPY',
    'KRW',
    'PYG',
    'TWD',
    'VND',
  ];

  // Ad account reference, account_status
  static readonly accountStatuses: Record<string, AdsAccountStatus> = {
    '1': 'ACTIVE',
    '2': 'DISABLED',
    '3': 'UNSETTLED',
    '7': 'IN_REVIEW',
    '8': 'UNSETTLED',
    '9': 'ACTIVE',
    '100': 'CLOSED',
    '101': 'CLOSED',
    '201': 'ACTIVE',
    '202': 'CLOSED',
  };

  // effective_status of campaigns, ad sets and ads
  static readonly entityStatuses: Record<string, AdsEntityStatus> = {
    ACTIVE: 'ACTIVE',
    PAUSED: 'PAUSED',
    CAMPAIGN_PAUSED: 'PAUSED',
    ADSET_PAUSED: 'PAUSED',
    IN_PROCESS: 'IN_REVIEW',
    PENDING_REVIEW: 'IN_REVIEW',
    PREAPPROVED: 'IN_REVIEW',
    DISAPPROVED: 'REJECTED',
    WITH_ISSUES: 'ISSUES',
    PENDING_BILLING_INFO: 'ISSUES',
    DELETED: 'ARCHIVED',
    ARCHIVED: 'ARCHIVED',
  };

  // the objective and what the ad set optimizes for, per goal (outcome-driven
  // objectives; the destination is required for engagement ad sets)
  static readonly goals: Partial<
    Record<
      AdsGoal,
      { objective: string; optimization: string; destination?: string }
    >
  > = {
    AWARENESS: { objective: 'OUTCOME_AWARENESS', optimization: 'REACH' },
    TRAFFIC: {
      objective: 'OUTCOME_TRAFFIC',
      optimization: 'LINK_CLICKS',
      destination: 'WEBSITE',
    },
    ENGAGEMENT: {
      objective: 'OUTCOME_ENGAGEMENT',
      optimization: 'POST_ENGAGEMENT',
      destination: 'ON_POST',
    },
    VIDEO_VIEWS: {
      objective: 'OUTCOME_ENGAGEMENT',
      optimization: 'THRUPLAY',
      destination: 'ON_VIDEO',
    },
  };

  // the platform each kind of post (and identity) runs on
  static readonly placements: Record<string, string> = {
    facebook_post: 'facebook',
    instagram_media: 'instagram',
    page: 'facebook',
    instagram: 'instagram',
  };

  static readonly levelFields: Record<AdsLevel, string> = {
    CAMPAIGN:
      'id,name,account_id,status,effective_status,issues_info,daily_budget,lifetime_budget,start_time,stop_time',
    ADSET:
      'id,name,account_id,campaign_id,status,effective_status,issues_info,daily_budget,lifetime_budget,start_time,end_time',
    AD: 'id,name,account_id,adset_id,status,effective_status,issues_info',
  };

  // what an ad shows, read with the lists of ads: the thumbnail in a size the
  // cards can use (64px without one)
  static readonly creativeFields =
    'preview_shareable_link,creative.thumbnail_width(400).thumbnail_height(400){thumbnail_url,image_url,body,title,video_id,object_type,effective_object_story_id,instagram_permalink_url,object_story_spec}';

  // the most ads one read by ids returns
  static readonly idsPerRequest = 50;

  // where a video waits for Meta to process it before an ad can use it
  static readonly videoChecks = 36;
  static readonly videoInterval = 5_000;

  static readonly metricFields = [
    'spend',
    'impressions',
    'reach',
    'clicks',
    'ctr',
    'cpc',
    'cpm',
    'frequency',
  ];

  static appId() {
    return process.env.FACEBOOK_ADS_APP_ID || process.env.FACEBOOK_APP_ID || '';
  }

  static appSecret() {
    return (
      process.env.FACEBOOK_ADS_APP_SECRET ||
      process.env.FACEBOOK_APP_SECRET ||
      ''
    );
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/meta`;
  }

  // budgets come as a string in the smallest unit
  static money(
    value: string | undefined,
    currency: string
  ): AdsMoney | undefined {
    const amount = Number(value);
    if (!value || !Number.isFinite(amount) || amount <= 0) {
      return undefined;
    }

    const offset = MetaAdsProvider.offsetOne.includes(currency) ? 1 : 100;
    return { amount: amount / offset, currency };
  }

  // insights return every number as a string, and leave out the ones that
  // have no value for the range
  static metrics(row: any): AdsMetrics {
    const number = (value: any) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };

    return {
      spend: number(row?.spend) || 0,
      impressions: number(row?.impressions) || 0,
      clicks: number(row?.clicks) || 0,
      reach: number(row?.reach),
      ctr: number(row?.ctr),
      cpc: number(row?.cpc),
      cpm: number(row?.cpm),
      frequency: number(row?.frequency),
    };
  }

  // OUTCOME_APP_PROMOTION (and the older LINK_CLICKS) as a label: App promotion
  static objective(value?: string) {
    if (!value) {
      return undefined;
    }
    const words = value
      .replace(/^OUTCOME_/, '')
      .toLowerCase()
      .split('_');
    const label = words.join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // in the smallest unit, the opposite of money()
  static minor(amount: number, currency: string) {
    const offset = MetaAdsProvider.offsetOne.includes(currency) ? 1 : 100;
    return String(Math.round(amount * offset));
  }

  // effective_status that stops it although its own switch may be on
  static readonly deliveryStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    PAUSED: { state: 'OFF' },
    CAMPAIGN_PAUSED: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    ADSET_PAUSED: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    IN_PROCESS: { state: 'IN_REVIEW' },
    PENDING_REVIEW: { state: 'IN_REVIEW' },
    PREAPPROVED: { state: 'IN_REVIEW' },
    DISAPPROVED: { state: 'REJECTED', reason: 'POLICY' },
    WITH_ISSUES: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    PENDING_BILLING_INFO: { state: 'NOT_DELIVERING', reason: 'BILLING' },
    ARCHIVED: { state: 'ARCHIVED' },
    DELETED: { state: 'DELETED' },
  };

  // status is the advertiser's switch, effective_status what Ads Manager
  // calls Delivery; an active one is also scheduled or over by its dates
  static delivery(row: any): AdsDelivery {
    const own = String(row?.status || '');
    const effective = String(row?.effective_status || own);
    const issue = (row?.issues_info || [])[0];
    const text: string | undefined =
      issue?.error_summary || issue?.error_message || undefined;
    const end = Date.parse(row?.stop_time || row?.end_time || '');
    const start = Date.parse(row?.start_time || '');
    const known =
      effective === 'ACTIVE'
        ? end && end < Date.now()
          ? { state: 'COMPLETED' as const, reason: 'ENDED' as const }
          : start && start > Date.now()
          ? { state: 'SCHEDULED' as const }
          : { state: 'ACTIVE' as const }
        : MetaAdsProvider.deliveryStates[effective] || {
            state: 'NOT_DELIVERING' as const,
            reason: 'OTHER' as const,
          };
    return {
      switch: own === 'ACTIVE' ? 'ON' : own === 'PAUSED' ? 'OFF' : null,
      ...known,
      ...(text ? { text } : {}),
    };
  }

  static status(row: any): AdsEntityStatus {
    return (
      MetaAdsProvider.entityStatuses[row?.effective_status] ||
      MetaAdsProvider.entityStatuses[row?.status] ||
      'ISSUES'
    );
  }

  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics
  ): AdsEntity {
    return {
      id: row.id,
      level,
      parentId:
        level === 'ADSET'
          ? row.campaign_id
          : level === 'AD'
          ? row.adset_id
          : undefined,
      name: row.name,
      status: MetaAdsProvider.status(row),
      platformStatus: row.effective_status || row.status,
      delivery: MetaAdsProvider.delivery(row),
      dailyBudget: MetaAdsProvider.money(row.daily_budget, currency),
      lifetimeBudget: MetaAdsProvider.money(row.lifetime_budget, currency),
      startTime: row.start_time,
      stopTime: row.stop_time || row.end_time,
      metrics,
      creative: level === 'AD' ? MetaAdsProvider.creative(row) : undefined,
    };
  }

  // a new ad keeps its words in object_story_spec, a boosted post has none
  // (they're the post's)
  static creative(row: any): AdsCreativePreview | undefined {
    const creative = row?.creative;
    if (!creative) {
      return undefined;
    }
    const spec = creative.object_story_spec || {};
    const story = spec.link_data || spec.video_data || spec.photo_data || {};
    const post = String(creative.effective_object_story_id || '');
    return {
      thumbnail:
        creative.thumbnail_url ||
        creative.image_url ||
        spec.video_data?.image_url ||
        spec.link_data?.picture ||
        undefined,
      image:
        creative.image_url ||
        spec.link_data?.picture ||
        spec.video_data?.image_url ||
        creative.thumbnail_url ||
        undefined,
      video:
        !!creative.video_id ||
        !!spec.video_data ||
        creative.object_type === 'VIDEO',
      text: creative.body || story.message || story.caption || undefined,
      headline: creative.title || story.name || story.title || undefined,
      url:
        row.preview_shareable_link ||
        creative.instagram_permalink_url ||
        (/^\d+_\d+$/.test(post)
          ? `https://www.facebook.com/${post}`
          : undefined),
    };
  }

  // locations are found as country:US, region:3847, city:2420379 and sent
  // back in their own lists
  static targetingSpec(targeting: AdsTargeting, placement?: string) {
    const geo: Record<string, any> = {};
    for (const location of targeting.locations) {
      const [type, key] = location.id.split(':');
      if (!key) {
        continue;
      }
      if (type === 'country') {
        geo.countries = [...(geo.countries || []), key];
      } else if (['region', 'city', 'zip'].includes(type)) {
        const list =
          type === 'zip' ? 'zips' : `${type === 'city' ? 'cities' : 'regions'}`;
        geo[list] = [...(geo[list] || []), { key }];
      }
    }

    if (!Object.keys(geo).length) {
      throw new AdsProviderError('Choose at least one location');
    }

    const interests = (targeting.interests || [])
      .map((interest) => interest.id.split(':')[1])
      .filter(Boolean)
      .map((id) => ({ id }));

    const genders = (targeting.genders || []).map((g) =>
      g === 'male' ? 1 : 2
    );

    return JSON.stringify({
      geo_locations: geo,
      age_min: Math.max(18, targeting.ageMin || 18),
      age_max: Math.min(65, targeting.ageMax || 65),
      ...(genders.length === 1 ? { genders } : {}),
      ...(interests.length ? { flexible_spec: [{ interests }] } : {}),
      ...(placement ? { publisher_platforms: [placement] } : {}),
      // the audience chosen is the audience, Meta doesn't widen it (has to be
      // set explicitly on new ad sets since v23.0)
      targeting_automation: { advantage_audience: 0 },
    });
  }

  // special_ad_categories is required on every campaign, an empty list is
  // the explicit "none of them"
  static categories(declarations?: Record<string, string[]>) {
    return (declarations?.special_ad_categories || []).filter(
      (c) => c && c !== 'NONE'
    );
  }

  // the ad account's id with the act_ prefix Graph uses in paths
  static accountPath(externalId: string) {
    if (!/^\d+$/.test(externalId)) {
      throw new AdsProviderError('Invalid ad account');
    }
    return `act_${externalId}`;
  }

  // an identity of identities(): page:<pageId> or instagram:<pageId>:<igId>
  static identity(identityId: string) {
    const [type, pageId, instagramId] = identityId.split(':');
    if (!pageId || !['page', 'instagram'].includes(type)) {
      throw new AdsProviderError('Choose who the ad is shown as');
    }
    return { type, pageId, instagramId };
  }

  static timeRange(range: AdsDateRange) {
    return JSON.stringify({ since: range.from, until: range.to });
  }

  isEnabled() {
    return !!MetaAdsProvider.appId() && !!MetaAdsProvider.appSecret();
  }

  async generateAuthUrl() {
    const state = makeSecureId(32);
    return {
      url:
        `https://www.facebook.com/${MetaAdsProvider.version}/dialog/oauth` +
        `?client_id=${MetaAdsProvider.appId()}` +
        `&redirect_uri=${encodeURIComponent(MetaAdsProvider.redirectUri())}` +
        `&state=${state}` +
        `&scope=${MetaAdsProvider.scopes.join(',')}` +
        // a permission declined once is only asked again with rerequest
        `&auth_type=rerequest`,
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
  }): Promise<AdsAuthDetails> {
    const short = await this.request(
      `/oauth/access_token`,
      {
        client_id: MetaAdsProvider.appId(),
        client_secret: MetaAdsProvider.appSecret(),
        redirect_uri: MetaAdsProvider.redirectUri(),
        code: params.code,
      },
      ''
    );

    // a long lived token lasts about 60 days
    const long = await this.request(
      `/oauth/access_token`,
      {
        grant_type: 'fb_exchange_token',
        client_id: MetaAdsProvider.appId(),
        client_secret: MetaAdsProvider.appSecret(),
        fb_exchange_token: short.access_token,
      },
      ''
    );

    const accessToken = long.access_token;
    const permissions = await this.request('/me/permissions', {}, accessToken);
    const scopes: string[] = (permissions.data || [])
      .filter((p: any) => p.status === 'granted')
      .map((p: any) => p.permission);

    if (MetaAdsProvider.requiredScopes.some((s) => !scopes.includes(s))) {
      throw new AdsProviderError(
        'Please allow Postiz to access your ad accounts and try again'
      );
    }

    const me = await this.request(
      '/me',
      { fields: 'id,name,picture' },
      accessToken
    );

    return {
      id: me.id,
      name: me.name,
      picture: me.picture?.data?.url || '',
      accessToken,
      refreshToken: '',
      expiresIn: Number(long.expires_in) || 60 * 24 * 60 * 60,
      scopes,
    };
  }

  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    const fields =
      'account_id,name,currency,timezone_name,account_status,business{name}';

    const accounts = await this.paginate(
      '/me/adaccounts',
      { fields, limit: '200' },
      accessToken
    );

    // ad accounts of the login's businesses where the person has no role of
    // their own on the ad account are only listed on the business
    try {
      const businesses = await this.paginate(
        '/me/businesses',
        { fields: 'id', limit: '100' },
        accessToken
      );
      for (const business of businesses) {
        for (const edge of ['owned_ad_accounts', 'client_ad_accounts']) {
          accounts.push(
            ...(await this.paginate(
              `/${business.id}/${edge}`,
              { fields, limit: '200' },
              accessToken
            ))
          );
        }
      }
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
      // without business_management only the person's own ad accounts show
    }

    const unique = new Map<string, AdsAccountDetails>();
    for (const account of accounts) {
      if (!account?.account_id || unique.has(account.account_id)) {
        continue;
      }
      const status = String(account.account_status ?? '');
      unique.set(account.account_id, {
        id: account.account_id,
        name: account.name || account.account_id,
        currency: String(account.currency || '').toUpperCase(),
        timezoneName: account.timezone_name || 'UTC',
        status: MetaAdsProvider.accountStatuses[status] || 'DISABLED',
        platformStatus: status,
        business: account.business?.name,
      });
    }

    return [...unique.values()];
  }

  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const path = MetaAdsProvider.accountPath(account.externalId);

    const [campaigns, insights] = await Promise.all([
      this.paginate(
        `/${path}/campaigns`,
        {
          fields:
            'id,name,status,effective_status,issues_info,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time',
          limit: '200',
        },
        accessToken
      ),
      this.paginate(
        `/${path}/insights`,
        {
          level: 'campaign',
          fields: ['campaign_id', ...MetaAdsProvider.metricFields].join(','),
          time_range: MetaAdsProvider.timeRange(range),
          limit: '500',
        },
        accessToken
      ),
    ]);

    const metrics = new Map(
      insights.map((row: any) => [
        row.campaign_id,
        MetaAdsProvider.metrics(row),
      ])
    );

    return campaigns.map((campaign: any) => ({
      id: campaign.id,
      name: campaign.name,
      status:
        MetaAdsProvider.entityStatuses[campaign.effective_status] ||
        MetaAdsProvider.entityStatuses[campaign.status] ||
        'ISSUES',
      platformStatus: campaign.effective_status || campaign.status,
      delivery: MetaAdsProvider.delivery(campaign),
      objective: MetaAdsProvider.objective(campaign.objective),
      dailyBudget: MetaAdsProvider.money(
        campaign.daily_budget,
        account.currency
      ),
      lifetimeBudget: MetaAdsProvider.money(
        campaign.lifetime_budget,
        account.currency
      ),
      startTime: campaign.start_time,
      stopTime: campaign.stop_time,
      createdAt: campaign.created_time,
      metrics: metrics.get(campaign.id),
    }));
  }

  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsResults> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const params = {
      fields: MetaAdsProvider.metricFields.join(','),
      time_range: MetaAdsProvider.timeRange(range),
    };

    // reach can't be added up per day, the totals are their own request
    const [totals, daily] = await Promise.all([
      this.paginate(`/${path}/insights`, params, accessToken),
      this.paginate(
        `/${path}/insights`,
        { ...params, time_increment: '1', limit: '500' },
        accessToken
      ),
    ]);

    return {
      currency: account.currency,
      totals: MetaAdsProvider.metrics(totals[0]),
      daily: daily.map((row: any) => ({
        date: row.date_start,
        ...MetaAdsProvider.metrics(row),
      })),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad set', AD: 'Ad' },
      budgetLevel: 'CAMPAIGN',
      goals: ['AWARENESS', 'TRAFFIC', 'ENGAGEMENT', 'VIDEO_VIEWS'],
      boost: {
        sources: ['facebook_post', 'instagram_media'],
        goals: ['ENGAGEMENT', 'AWARENESS'],
      },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      media: { required: true, types: ['image', 'video'] },
      // Meta spends a daily budget on average, more on some days
      budgetPacing: 'average',
      budgetTypeLocked: false,
      textLimits: {},
      preview: 'feed',
      // archived objects can only be deleted afterwards, never turned on
      remove: { verb: 'archive', reversible: false },
      callToActions: [
        'LEARN_MORE',
        'SHOP_NOW',
        'SIGN_UP',
        'BOOK_TRAVEL',
        'CONTACT_US',
        'DOWNLOAD',
        'GET_OFFER',
        'GET_QUOTE',
        'SUBSCRIBE',
        'WATCH_MORE',
        'APPLY_NOW',
        'ORDER_NOW',
      ],
      targeting: {
        locationTypes: ['country', 'region', 'city', 'zip'],
        age: true,
        genders: true,
        interests: true,
      },
      declarations: [
        {
          id: 'special_ad_categories',
          label:
            'Is this ad about credit or financial services, employment, housing, or social issues, elections or politics?',
          options: [
            { id: 'NONE', label: 'None of these' },
            {
              id: 'FINANCIAL_PRODUCTS_SERVICES',
              label: 'Financial products and services',
            },
            { id: 'EMPLOYMENT', label: 'Employment' },
            { id: 'HOUSING', label: 'Housing' },
            {
              id: 'ISSUES_ELECTIONS_POLITICS',
              label: 'Social issues, elections or politics',
            },
          ],
        },
      ],
      minimumDailyBudgetUsd: 1,
      notes: [
        'Postiz creates everything paused; Meta reviews the ad before it runs.',
        'The budget is set on the campaign (Advantage campaign budget).',
        'A boosted Facebook post runs on Facebook, a boosted Instagram post on Instagram.',
        'Ads about social issues, elections or politics need an authorized ad account and a "Paid for by" disclaimer set up in Meta.',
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
    // the parent has to be one of this ad account's
    await this.entity(
      accessToken,
      account,
      level === 'ADSET' ? 'CAMPAIGN' : 'ADSET',
      parentId
    );

    const edge = level === 'ADSET' ? 'adsets' : 'ads';
    const [rows, insights] = await Promise.all([
      this.paginate(
        `/${parentId}/${edge}`,
        {
          fields:
            level === 'AD'
              ? `${MetaAdsProvider.levelFields.AD},${MetaAdsProvider.creativeFields}`
              : MetaAdsProvider.levelFields.ADSET,
          limit: '200',
        },
        accessToken
      ),
      this.paginate(
        `/${parentId}/insights`,
        {
          level: level === 'ADSET' ? 'adset' : 'ad',
          fields: [
            level === 'ADSET' ? 'adset_id' : 'ad_id',
            ...MetaAdsProvider.metricFields,
          ].join(','),
          time_range: MetaAdsProvider.timeRange(range),
          limit: '500',
        },
        accessToken
      ),
    ]);

    const metrics = new Map(
      insights.map((row: any) => [
        level === 'ADSET' ? row.adset_id : row.ad_id,
        MetaAdsProvider.metrics(row),
      ])
    );

    return rows.map((row: any) =>
      MetaAdsProvider.entityFrom(
        level,
        row,
        account.currency,
        metrics.get(row.id)
      )
    );
  }

  // the insights sorted by spend (one page), then the ads themselves
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const insights = await this.request(
      `/${path}/insights`,
      {
        level: 'ad',
        fields: ['ad_id', ...MetaAdsProvider.metricFields].join(','),
        time_range: MetaAdsProvider.timeRange(range),
        sort: JSON.stringify(['spend_descending']),
        limit: String(Math.min(limit, MetaAdsProvider.idsPerRequest)),
      },
      accessToken
    );
    const rows: any[] = (insights?.data || []).filter((row: any) =>
      /^\d+$/.test(String(row?.ad_id || ''))
    );
    if (!rows.length) {
      return [];
    }

    const fields = `${MetaAdsProvider.levelFields.AD},${MetaAdsProvider.creativeFields}`;
    let ads: Record<string, any>;
    try {
      ads = await this.request(
        '/',
        { ids: rows.map((row) => row.ad_id).join(','), fields },
        accessToken
      );
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
      // one id Meta can't read anymore fails the whole read, the others are
      // read one by one
      ads = Object.fromEntries(
        await Promise.all(
          rows.map(async (row) => [
            row.ad_id,
            await this.request(`/${row.ad_id}`, { fields }, accessToken).catch(
              (error) => {
                if (error instanceof AdsTokenError) {
                  throw error;
                }
                return undefined;
              }
            ),
          ])
        )
      );
    }

    return rows
      .filter(
        (row) => String(ads?.[row.ad_id]?.account_id) === account.externalId
      )
      .map((row) =>
        MetaAdsProvider.entityFrom(
          'AD',
          ads[row.ad_id],
          account.currency,
          MetaAdsProvider.metrics(row)
        )
      );
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    if (!/^\d+$/.test(id)) {
      throw new AdsProviderError('Invalid id');
    }

    const row = await this.request(
      `/${id}`,
      { fields: MetaAdsProvider.levelFields[level] },
      accessToken
    );

    // the login may reach other ad accounts, a change only ever touches the
    // one it was made for
    if (String(row.account_id) !== account.externalId) {
      throw new AdsProviderError('This is not part of the ad account');
    }

    return MetaAdsProvider.entityFrom(level, row, account.currency);
  }

  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ) {
    await this.entity(accessToken, account, level, id);

    const params: Record<string, string> = {};
    if (change.status) {
      params.status = change.status;
    }
    if (change.dailyBudget !== undefined) {
      params.daily_budget = MetaAdsProvider.minor(
        change.dailyBudget,
        account.currency
      );
    }
    if (change.lifetimeBudget !== undefined) {
      params.lifetime_budget = MetaAdsProvider.minor(
        change.lifetimeBudget,
        account.currency
      );
    }

    if (!Object.keys(params).length) {
      return;
    }

    await this.request(`/${id}`, params, accessToken, 'POST');
  }

  // the Pages the ad account can promote, and the Instagram account of each
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    let pages: any[];
    try {
      pages = await this.paginate(
        `/${path}/promote_pages`,
        {
          fields:
            'id,name,picture.type(large){url},instagram_business_account{id,username,profile_picture_url}',
          limit: '100',
        },
        accessToken
      );
    } catch (err) {
      if (err instanceof AdsTokenError) {
        throw err;
      }
      // without the Instagram permission the Pages are still listed
      pages = await this.paginate(
        `/${path}/promote_pages`,
        { fields: 'id,name,picture.type(large){url}', limit: '100' },
        accessToken
      );
    }

    return pages.flatMap((page: any) => [
      {
        id: `page:${page.id}`,
        // the network in the name: a page and its Instagram account are
        // offered side by side
        name: `${page.name} (Facebook)`,
        picture: page.picture?.data?.url,
        type: 'page',
      },
      ...(page.instagram_business_account?.id
        ? [
            {
              id: `instagram:${page.id}:${page.instagram_business_account.id}`,
              name: page.instagram_business_account.username
                ? `@${page.instagram_business_account.username} (Instagram)`
                : `${page.name} (Instagram)`,
              picture: page.instagram_business_account.profile_picture_url,
              type: 'instagram',
            },
          ]
        : []),
    ]);
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest',
    query: string
  ): Promise<AdsTargetingOption[]> {
    if (type === 'interest') {
      const rows = await this.paginate(
        '/search',
        { type: 'adinterest', q: query, limit: '25' },
        accessToken
      );
      return rows.slice(0, 25).map((row: any) => ({
        id: `interest:${row.id}`,
        name: row.name,
        type: 'interest',
        description: (row.path || []).join(' > ') || undefined,
      }));
    }

    const rows = await this.paginate(
      '/search',
      {
        type: 'adgeolocation',
        q: query,
        location_types: JSON.stringify(['country', 'region', 'city', 'zip']),
        limit: '25',
      },
      accessToken
    );
    return rows.slice(0, 25).map((row: any) => ({
      id: `${row.type}:${row.key}`,
      name: [row.name, row.region, row.country_name]
        .filter((p, i, all) => p && all.indexOf(p) === i)
        .join(', '),
      type: row.type,
    }));
  }

  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    const goal = MetaAdsProvider.goals[spec.goal];
    if (!goal || !this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError('This goal is not available for a boost');
    }

    let creative: Record<string, string>;
    if (spec.source.type === 'facebook_post') {
      // a Page post id is {pageId}_{postId}
      creative = {
        object_story_id: spec.source.id.includes('_')
          ? spec.source.id
          : `${spec.source.accountId}_${spec.source.id}`,
      };
    } else if (spec.source.type === 'instagram_media') {
      // the Instagram account runs ads through the Page it is connected to
      const identity = (await this.identities(accessToken, account)).find(
        (i) =>
          i.type === 'instagram' && i.id.split(':')[2] === spec.source.accountId
      );
      if (!identity) {
        throw new AdsProviderError(
          'This Instagram account is not connected to a Facebook Page the ad account can promote'
        );
      }
      creative = {
        object_id: identity.id.split(':')[1],
        instagram_user_id: spec.source.accountId,
        source_instagram_media_id: spec.source.id,
      };
    } else {
      throw new AdsProviderError('This post can not be boosted on Meta');
    }

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      declarations: spec.declarations,
      placement: MetaAdsProvider.placements[spec.source.type],
      creative: async () => creative,
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!MetaAdsProvider.goals[spec.goal]) {
      throw new AdsProviderError('This goal is not available');
    }

    const { type, pageId, instagramId } = MetaAdsProvider.identity(
      spec.creative.identityId
    );

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      declarations: spec.declarations,
      placement: MetaAdsProvider.placements[type],
      creative: () =>
        this.storySpec(
          accessToken,
          account,
          spec.creative,
          pageId,
          instagramId
        ),
    });
  }

  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    const { pageId, instagramId } = MetaAdsProvider.identity(
      spec.creative.identityId
    );

    // only an ad set of this ad account (entity checks it)
    const adSet = await this.entity(
      accessToken,
      account,
      'ADSET',
      spec.adSetId
    );
    if (adSet.status === 'ARCHIVED') {
      throw new AdsProviderError('This ad set is archived');
    }

    const id = await this.createAdRow(
      accessToken,
      MetaAdsProvider.accountPath(account.externalId),
      spec.name,
      adSet.id,
      await this.storySpec(
        accessToken,
        account,
        spec.creative,
        pageId,
        instagramId
      )
    );
    return { entities: [{ level: 'AD', id }] };
  }

  // a PAUSED ad in an ad set, with its creative
  private async createAdRow(
    accessToken: string,
    path: string,
    name: string,
    adSetId: string,
    creative: object
  ): Promise<string> {
    const ad = await this.request(
      `/${path}/ads`,
      {
        name,
        adset_id: adSetId,
        status: 'PAUSED',
        creative: JSON.stringify(creative),
      },
      accessToken,
      'POST'
    );
    return ad.id;
  }

  // campaign (with the budget) > ad set (who and when) > ad, all PAUSED. What
  // was created is removed again when a later step fails, nothing is left
  // half made in the ad account.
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
      placement?: string;
      creative: () => Promise<Record<string, any>>;
    }
  ): Promise<AdsCreated> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const goal = MetaAdsProvider.goals[tree.goal]!;
    const created: AdsCreated['entities'] = [];

    if (tree.budget.type === 'LIFETIME' && !tree.schedule.endTime) {
      throw new AdsProviderError('A lifetime budget needs an end date');
    }

    const targeting = MetaAdsProvider.targetingSpec(
      tree.targeting,
      tree.placement
    );
    const categories = MetaAdsProvider.categories(tree.declarations);
    const budget = MetaAdsProvider.minor(tree.budget.amount, account.currency);

    try {
      const campaign = await this.request(
        `/${path}/campaigns`,
        {
          name: tree.name,
          objective: goal.objective,
          status: 'PAUSED',
          buying_type: 'AUCTION',
          special_ad_categories: JSON.stringify(categories),
          ...(categories.length
            ? {
                special_ad_category_country: JSON.stringify(
                  tree.targeting.locations
                    .filter((l) => l.id.startsWith('country:'))
                    .map((l) => l.id.split(':')[1])
                ),
              }
            : {}),
          bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
          ...(tree.budget.type === 'DAILY'
            ? { daily_budget: budget }
            : { lifetime_budget: budget }),
        },
        accessToken,
        'POST'
      );
      created.push({ level: 'CAMPAIGN', id: campaign.id });

      const adSet = await this.request(
        `/${path}/adsets`,
        {
          name: tree.name,
          campaign_id: campaign.id,
          status: 'PAUSED',
          optimization_goal: goal.optimization,
          billing_event: 'IMPRESSIONS',
          ...(goal.destination ? { destination_type: goal.destination } : {}),
          targeting,
          ...(tree.schedule.startTime
            ? { start_time: tree.schedule.startTime }
            : {}),
          ...(tree.schedule.endTime ? { end_time: tree.schedule.endTime } : {}),
        },
        accessToken,
        'POST'
      );
      created.push({ level: 'ADSET', id: adSet.id });

      created.push({
        level: 'AD',
        id: await this.createAdRow(
          accessToken,
          path,
          tree.name,
          adSet.id,
          await tree.creative()
        ),
      });

      return { entities: created };
    } catch (err) {
      // deleting the campaign deletes its ad set and ads
      const campaign = created.find((c) => c.level === 'CAMPAIGN');
      if (campaign) {
        await this.request(
          `/${campaign.id}`,
          { status: 'DELETED' },
          accessToken,
          'POST'
        ).catch(() => undefined);
      }
      throw err;
    }
  }

  // the creative of an ad made from new content: an image or a video posted
  // only as an ad (it never appears on the Page)
  private async storySpec(
    accessToken: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec,
    pageId: string,
    instagramId?: string
  ) {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const media = creative.media[0];
    // a link ad needs a link, without one it opens the Page
    const link = creative.link || `https://www.facebook.com/${pageId}`;
    const callToAction = creative.callToAction
      ? { type: creative.callToAction, value: { link } }
      : undefined;

    const base = {
      page_id: pageId,
      ...(instagramId ? { instagram_user_id: instagramId } : {}),
    };

    if (media?.type === 'video') {
      const video = await this.request(
        `/${path}/advideos`,
        { file_url: media.url, name: creative.headline || 'Postiz' },
        accessToken,
        'POST'
      );
      await this.waitForVideo(video.id, accessToken);

      return {
        object_story_spec: {
          ...base,
          video_data: {
            video_id: video.id,
            message: creative.text,
            ...(creative.headline ? { title: creative.headline } : {}),
            ...(media.thumbnail
              ? { image_url: media.thumbnail }
              : {
                  image_url: await this.videoThumbnail(video.id, accessToken),
                }),
            ...(callToAction ? { call_to_action: callToAction } : {}),
          },
        },
      };
    }

    if (!media) {
      throw new AdsProviderError('Add an image or a video to the ad');
    }

    const hash = await this.uploadImage(path, media.url, accessToken);
    return {
      object_story_spec: {
        ...base,
        link_data: {
          link,
          message: creative.text,
          image_hash: hash,
          ...(creative.headline ? { name: creative.headline } : {}),
          ...(creative.description
            ? { description: creative.description }
            : {}),
          ...(callToAction ? { call_to_action: callToAction } : {}),
        },
      },
    };
  }

  private async uploadImage(path: string, url: string, accessToken: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid image');
    }

    let bytes: string;
    try {
      // the url is user-influenced, it goes through the SSRF-safe dispatcher
      const response = await fetch(url, {
        signal: AbortSignal.timeout(MetaAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      if (!response.ok) {
        throw new Error();
      }
      bytes = Buffer.from(await response.arrayBuffer()).toString('base64');
    } catch (err) {
      throw new AdsProviderError('The image of the ad could not be loaded');
    }

    const upload = await this.request(
      `/${path}/adimages`,
      { bytes },
      accessToken,
      'POST'
    );
    const image: any = Object.values(upload.images || {})[0];
    if (!image?.hash) {
      throw new AdsProviderError('Meta did not accept the image');
    }
    return image.hash as string;
  }

  // an ad can use a video only once Meta finished processing it
  private async waitForVideo(id: string, accessToken: string) {
    for (let check = 0; check < MetaAdsProvider.videoChecks; check++) {
      const video = await this.request(
        `/${id}`,
        { fields: 'status' },
        accessToken
      );
      const status = video?.status?.video_status;
      if (status === 'ready') {
        return;
      }
      if (status === 'error') {
        throw new AdsProviderError('Meta could not process the video');
      }
      await new Promise((resolve) =>
        setTimeout(resolve, MetaAdsProvider.videoInterval)
      );
    }
    throw new AdsProviderError(
      'Meta is still processing the video, please try again in a few minutes'
    );
  }

  private async videoThumbnail(id: string, accessToken: string) {
    const thumbnails = await this.request(`/${id}/thumbnails`, {}, accessToken);
    const list: any[] = thumbnails.data || [];
    const thumbnail = list.find((t) => t.is_preferred) || list[0];
    if (!thumbnail?.uri) {
      throw new AdsProviderError('Add a thumbnail to the video');
    }
    return thumbnail.uri as string;
  }

  private async paginate(
    path: string,
    params: Record<string, string>,
    accessToken: string
  ) {
    const rows: any[] = [];
    let response = await this.request(path, params, accessToken);
    rows.push(...(response.data || []));

    for (
      let page = 1;
      response.paging?.next && page < MetaAdsProvider.maxPages;
      page++
    ) {
      response = await this.request(
        path,
        { ...params, after: response.paging?.cursors?.after || '' },
        accessToken
      );
      rows.push(...(response.data || []));
      if (!response.paging?.cursors?.after) {
        break;
      }
    }

    return rows;
  }

  private async request(
    path: string,
    params: Record<string, string>,
    accessToken: string,
    method: 'GET' | 'POST' = 'GET'
  ) {
    const query = new URLSearchParams(params);
    if (accessToken) {
      query.set('access_token', accessToken);
      // proves the call comes from the app's server, required when the app
      // has "Require app secret" on
      query.set(
        'appsecret_proof',
        createHmac('sha256', MetaAdsProvider.appSecret())
          .update(accessToken)
          .digest('hex')
      );
    }

    const url = `https://graph.facebook.com/${MetaAdsProvider.version}${path}`;
    let response: Response;
    try {
      // a write sends its fields in the body, they can be long (base64
      // images, targeting) and must not end up in a logged URL
      response =
        method === 'POST'
          ? await fetch(url, {
              method: 'POST',
              body: query,
              signal: AbortSignal.timeout(MetaAdsProvider.timeout),
            })
          : await fetch(`${url}?${query}`, {
              signal: AbortSignal.timeout(MetaAdsProvider.timeout),
            });
    } catch (err) {
      throw new AdsProviderError('Meta did not answer, please try again');
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok && !body?.error) {
      return body;
    }

    // 190: invalid or expired token, 102: session expired
    const code = Number(body?.error?.code);
    if (code === 190 || code === 102) {
      throw new AdsTokenError(body?.error?.message || 'Invalid token');
    }

    throw new AdsProviderError(
      body?.error?.error_user_msg ||
        body?.error?.message ||
        'Meta refused the request'
    );
  }
}
