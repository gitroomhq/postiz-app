import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import {
  AdsAccountDetails,
  AdsAccountReference,
  AdsActionType,
  AdsAttribution,
  AdsAudience,
  AdsAuthDetails,
  AdsBoostSpec,
  AdsBreakdown,
  AdsBudget,
  AdsAdSpec,
  AdsCampaign,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsConversionEvent,
  AdsConversionSpec,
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
  AdsLookalikeSpec,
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

// Pinterest's Ads API (v5). It uses the channels' Pinterest app
// (PINTEREST_CLIENT_ID / PINTEREST_CLIENT_SECRET): the app needs the redirect
// URI <FRONTEND_URL>/ads/connect/pinterest and Ads API access. Trial access
// is capped at 1,000 calls a day, Standard access is needed for real use.
// Pinterest's developer guidelines restrict storing ads data: everything is
// read live, nothing of it is kept.
// The API's own description: https://github.com/pinterest/api-description
// (v5/openapi.yaml, release 5.32.0 when this was written)
@AdsProvider({ provider: 'pinterest', maxConcurrentJob: 3, perSecond: 2 })
export class PinterestAdsProvider extends AdsProviderAbstract {
  identifier = 'pinterest';
  name = 'Pinterest';

  static readonly api = 'https://api.pinterest.com/v5';
  static readonly timeout = 30_000;
  // a video is streamed from the media library to Pinterest's upload bucket,
  // that takes longer than a call
  static readonly uploadTimeout = 300_000;
  // where a video waits for Pinterest to process it before a Pin can use it
  static readonly videoChecks = 36;
  static readonly videoInterval = 5_000;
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
  static readonly maxPages = 100;
  static readonly pageSize = '250';
  // analytics and lists take at most 250 ids per request
  static readonly idsPerRequest = 250;
  // the Pins of a list of ads are read one by one, this many together
  static readonly pinsAtOnce = 10;
  // the live analytics reach 90 days back from today (UTC), 90 days per
  // request; one day less of each, so a day counted in another time zone
  // never crosses the limit. Older days only come from the asynchronous
  // reports, which Postiz doesn't use.
  // https://developers.pinterest.com/docs/api/v5/ad_account-analytics
  static readonly analyticsDays = 89;
  // money is in micro units of the ad account's currency: every
  // MICRO_DOLLAR column is in the advertiser's own currency, USD only for a
  // USD account (the `columns` parameter of the analytics endpoints)
  static readonly micro = 1_000_000;
  // the ad's own (paid, _1) numbers; TOTAL_ columns are the Pinterest tag's
  // conversions after a click, an engagement or a view of the ad
  static readonly metricColumns = [
    'SPEND_IN_MICRO_DOLLAR',
    'IMPRESSION_1',
    'CLICKTHROUGH_1',
    'OUTBOUND_CLICK_1',
    'ENGAGEMENT_1',
    'VIDEO_MRC_VIEWS_1',
    'TOTAL_CHECKOUT',
    'TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR',
    'TOTAL_ADD_TO_CART',
    'TOTAL_INITIATE_CHECKOUT',
    'TOTAL_SIGNUP',
    'TOTAL_LEAD',
  ];
  // a breakdown reads the delivery only: Pinterest doesn't document
  // conversions split by age, gender or place
  static readonly breakdownColumns = [
    'SPEND_IN_MICRO_DOLLAR',
    'IMPRESSION_1',
    'CLICKTHROUGH_1',
    'OUTBOUND_CLICK_1',
    'ENGAGEMENT_1',
    'VIDEO_MRC_VIEWS_1',
  ];

  // what people did, by type, from the columns above
  static readonly actionColumns: Array<{
    type: AdsActionType;
    column: string;
    value?: string;
  }> = [
    { type: 'LINK_CLICK', column: 'OUTBOUND_CLICK_1' },
    { type: 'ENGAGEMENT', column: 'ENGAGEMENT_1' },
    { type: 'VIDEO_VIEW', column: 'VIDEO_MRC_VIEWS_1' },
    {
      type: 'PURCHASE',
      column: 'TOTAL_CHECKOUT',
      value: 'TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR',
    },
    { type: 'ADD_TO_CART', column: 'TOTAL_ADD_TO_CART' },
    { type: 'CHECKOUT', column: 'TOTAL_INITIATE_CHECKOUT' },
    { type: 'REGISTRATION', column: 'TOTAL_SIGNUP' },
    { type: 'LEAD', column: 'TOTAL_LEAD' },
  ];

  // the conversion windows the analytics are asked with, Pinterest's own
  // defaults (click_window_days 30, view_window_days 1). The engagement
  // window no longer counts new conversions, it is left out.
  // https://developers.pinterest.com/docs/api/v5/ad_account-analytics
  static readonly attribution: AdsAttribution = {
    clickDays: 30,
    viewDays: 1,
    label: '30-day click, 1-day view',
  };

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

  // the objective and what the ad group is billed on, per goal. All are
  // campaign budget optimization objectives: the budget and the schedule are
  // on the campaign. AWARENESS, CONSIDERATION, SALES and LEADS are the
  // current objectives; WEB_CONVERSION and CATALOG_SALES are the legacy ones
  // that can't be created after February 1, 2027 and are archived on April
  // 30, 2027, Postiz never creates them.
  // https://developers.pinterest.com/docs/work-with-ads/try-out-campaign-objective-type-simplification/
  // Conversion campaigns are bought by the impression (CPM) and optimize for
  // one event of a Pinterest tag: SALES a transactional one, LEADS a
  // non-transactional one.
  // https://help.pinterest.com/en/business/article/simplified-objectives
  // Video completion is left out, the docs don't say what its ad groups are
  // billed on.
  static readonly goals: Partial<
    Record<
      AdsGoal,
      { objective: string; billableEvent: string; events?: string[] }
    >
  > = {
    AWARENESS: { objective: 'AWARENESS', billableEvent: 'IMPRESSION' },
    TRAFFIC: { objective: 'CONSIDERATION', billableEvent: 'CLICKTHROUGH' },
    SALES: {
      objective: 'SALES',
      billableEvent: 'IMPRESSION',
      events: ['CHECKOUT', 'ADD_TO_CART'],
    },
    LEADS: {
      objective: 'LEADS',
      billableEvent: 'IMPRESSION',
      events: ['LEAD', 'SIGNUP'],
    },
  };

  // the goals whose ad sends people to a website: the Pin needs a link
  static readonly linkGoals: AdsGoal[] = ['TRAFFIC', 'SALES', 'LEADS'];

  // the objectives whose ad groups say what counts as a result (an event of
  // a Pinterest tag)
  static readonly conversionObjectives = [
    'SALES',
    'LEADS',
    'WEB_CONVERSION',
    'CATALOG_SALES',
  ];

  // the goal of a campaign read from Pinterest, by its objective
  static readonly objectiveGoals: Record<string, AdsGoal> = {
    AWARENESS: 'AWARENESS',
    CONSIDERATION: 'TRAFFIC',
    VIDEO_COMPLETION: 'VIDEO_VIEWS',
    VIDEO_VIEW: 'VIDEO_VIEWS',
    SALES: 'SALES',
    CATALOG_SALES: 'SALES',
    LEADS: 'LEADS',
  };

  // a legacy WEB_CONVERSION campaign is either, by the event it counts
  static readonly eventGoals: Record<string, AdsGoal> = {
    CHECKOUT: 'SALES',
    ADD_TO_CART: 'SALES',
    INITIATE_CHECKOUT: 'SALES',
    SIGNUP: 'LEADS',
    LEAD: 'LEADS',
  };

  // what a campaign counts as its result, by objective. Consideration is
  // billed on Pin clicks, its result is the visit to the website (outbound
  // clicks). Video completion has no paid completed-views column in the
  // live analytics, it gets no result.
  static readonly objectiveResults: Record<
    string,
    { type: AdsMetrics['resultType']; column: string }
  > = {
    AWARENESS: { type: 'IMPRESSION', column: 'IMPRESSION_1' },
    CONSIDERATION: { type: 'LINK_CLICK', column: 'OUTBOUND_CLICK_1' },
    VIDEO_VIEW: { type: 'VIDEO_VIEW', column: 'VIDEO_MRC_VIEWS_1' },
  };

  // what a conversion campaign counts as its result: the event its ad
  // groups report
  static readonly eventResults: Record<
    string,
    { type: AdsActionType; column: string }
  > = {
    CHECKOUT: { type: 'PURCHASE', column: 'TOTAL_CHECKOUT' },
    ADD_TO_CART: { type: 'ADD_TO_CART', column: 'TOTAL_ADD_TO_CART' },
    INITIATE_CHECKOUT: { type: 'CHECKOUT', column: 'TOTAL_INITIATE_CHECKOUT' },
    SIGNUP: { type: 'REGISTRATION', column: 'TOTAL_SIGNUP' },
    LEAD: { type: 'LEAD', column: 'TOTAL_LEAD' },
  };

  // the targeting analytics type of each breakdown, the same at every level
  static readonly breakdowns: Partial<Record<AdsBreakdown, string>> = {
    AGE: 'AGE_BUCKET',
    GENDER: 'GENDER',
    COUNTRY: 'COUNTRY',
    REGION: 'REGION',
    PLACEMENT: 'PLACEMENT',
    DEVICE: 'APPTYPE',
  };

  // APPTYPE values of the targeting analytics
  static readonly deviceLabels: Record<string, string> = {
    iphone: 'iPhone',
    ipad: 'iPad',
    web: 'Web',
    web_mobile: 'Mobile web',
    android_mobile: 'Android phone',
    android_tablet: 'Android tablet',
  };

  // audience_type of saved audiences, ACTALIKE is Pinterest's lookalike
  static readonly audienceTypes: Record<string, string> = {
    CUSTOMER_LIST: 'customer_list',
    VISITOR: 'website',
    ENGAGEMENT: 'engagement',
    ACTALIKE: 'lookalike',
    LOOKALIKE: 'lookalike',
    PERSONA: 'persona',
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

  // the analytics of a level: the ids they are asked for with, and the
  // column that says whose numbers a row are
  static readonly analyticsIds: Record<
    AdsLevel,
    { ids: string; column: string }
  > = {
    CAMPAIGN: { ids: 'campaign_ids', column: 'CAMPAIGN_ID' },
    ADSET: { ids: 'ad_group_ids', column: 'AD_GROUP_ID' },
    AD: { ids: 'ad_ids', column: 'AD_ID' },
  };

  // the ad creative type of a Pin, from its media
  static readonly creativeTypes: Record<string, string> = {
    image: 'REGULAR',
    video: 'VIDEO',
    multiple_images: 'CAROUSEL',
  };

  // Pinterest documents no error code for a refusal by its advertising
  // guidelines, its message names them
  static readonly policyWords =
    /polic|guideline|disapprov|prohibited|not allowed to advertise/i;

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
      throw new AdsProviderError('The budget must be more than 0', 'INVALID');
    }
    return Math.round(amount * PinterestAdsProvider.micro);
  }

  // rows of analytics added up. Money comes in micro units; ctr, cpc and cpm
  // are worked out from the paid numbers so they read like the other
  // networks' (ctr in percent). A column without a value counts as 0. The
  // result is the column the row's campaign counts as one.
  static metrics(
    rows: any[],
    result?: { type: AdsMetrics['resultType']; column: string }
  ): AdsMetrics {
    const total = (column: string) =>
      rows.reduce((sum, row) => {
        const value = Number(row?.[column]);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);
    const micro = PinterestAdsProvider.micro;

    const spend = total('SPEND_IN_MICRO_DOLLAR') / micro;
    const impressions = total('IMPRESSION_1');
    const clicks = total('CLICKTHROUGH_1');

    const actions = PinterestAdsProvider.actionColumns
      .map((action) => {
        const value = action.value ? total(action.value) / micro : 0;
        return {
          type: action.type,
          count: total(action.column),
          ...(value > 0 ? { value } : {}),
        };
      })
      .filter((action) => action.count > 0);
    const conversionValue =
      total('TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR') / micro;
    const results = result ? total(result.column) : undefined;

    return {
      spend,
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
      linkClicks: total('OUTBOUND_CLICK_1'),
      videoViews: total('VIDEO_MRC_VIEWS_1'),
      ...(actions.length ? { actions } : {}),
      ...(result
        ? {
            results,
            resultType: result.type,
            costPerResult: results ? spend / results : undefined,
          }
        : {}),
      ...(conversionValue > 0
        ? {
            conversionValue,
            roas: spend ? conversionValue / spend : undefined,
          }
        : {}),
      ...(actions.length || result || conversionValue > 0
        ? { attribution: PinterestAdsProvider.attribution }
        : {}),
    };
  }

  // CONSIDERATION as a label: Consideration
  static label(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // what a conversion ad group optimizes for, as it set it
  static conversionGoal(adGroup: any) {
    return (
      adGroup?.optimization_goal_metadata?.conversion_tag_v3_goal_metadata ||
      undefined
    );
  }

  // the event the results of a conversion ad group are counted in: its
  // reporting event, the one it optimizes for otherwise
  static reportedEvent(adGroup: any): string | undefined {
    const goal = PinterestAdsProvider.conversionGoal(adGroup);
    return goal?.reporting_event || goal?.conversion_event || undefined;
  }

  // the event every ad group of a campaign reports, none when they differ
  static campaignEvent(campaignId: string, adGroups: any[]) {
    const events = new Set(
      adGroups
        .filter((adGroup) => String(adGroup?.campaign_id) === campaignId)
        .map((adGroup) => PinterestAdsProvider.reportedEvent(adGroup))
    );
    return events.size === 1 ? [...events][0] : undefined;
  }

  // what a campaign of this objective (and event) counts as its result
  static resultOf(objective?: string, event?: string) {
    if (!objective) {
      return undefined;
    }
    if (PinterestAdsProvider.objectiveResults[objective]) {
      return PinterestAdsProvider.objectiveResults[objective];
    }
    return PinterestAdsProvider.conversionObjectives.includes(objective) &&
      event
      ? PinterestAdsProvider.eventResults[event]
      : undefined;
  }

  static goalOf(objective?: string, event?: string): AdsGoal | undefined {
    return (
      PinterestAdsProvider.objectiveGoals[objective || ''] ||
      (objective === 'WEB_CONVERSION'
        ? PinterestAdsProvider.eventGoals[event || '']
        : undefined)
    );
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
    // finished, a draft or archived: it can't be switched anymore. One
    // that doesn't deliver for now (an ad account disabled for billing, a
    // refusal) keeps its switch: it serves again once that is fixed, so
    // pause everything pauses it and the spend limits count it
    const switchable = !['COMPLETED', 'DRAFT', 'ARCHIVED', 'DELETED'].includes(
      known.state
    );
    // a refused ad says why (rejection_labels)
    const rejected = [row?.rejection_labels]
      .flat()
      .filter((text: any) => typeof text === 'string' && text);
    return {
      switch: !switchable
        ? null
        : own === 'ACTIVE'
        ? 'ON'
        : own === 'PAUSED'
        ? 'OFF'
        : null,
      ...state,
      ...(state.state === 'REJECTED' && rejected.length
        ? { text: rejected.join(', ') }
        : state.reason === 'OTHER' && row?.summary_status
        ? { text: String(row.summary_status) }
        : {}),
    };
  }

  // a conversion ad group first learns who converts (oCPM learn mode);
  // NOT_ACTIVE isn't documented as done learning, it says nothing
  static learning(row: any): Pick<AdsDelivery, 'learning'> {
    return PinterestAdsProvider.conversionGoal(row) &&
      row?.conversion_learning_mode_type === 'ACTIVE'
      ? { learning: 'LEARNING' }
      : {};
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
      throw new AdsProviderError('Invalid schedule', 'INVALID');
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

  // campaigns say their objective and goal, ad groups what they optimize
  // for: a conversion event, or what they are billed on
  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics,
    event?: string
  ): AdsEntity {
    const delivery = PinterestAdsProvider.delivery(row);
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
      delivery:
        level === 'ADSET'
          ? { ...delivery, ...PinterestAdsProvider.learning(row) }
          : delivery,
      ...PinterestAdsProvider.budgets(level, row, currency),
      startTime: PinterestAdsProvider.time(row.start_time),
      stopTime: PinterestAdsProvider.time(row.end_time),
      ...(level === 'CAMPAIGN'
        ? {
            objective: PinterestAdsProvider.label(row.objective_type),
            goal: PinterestAdsProvider.goalOf(row.objective_type, event),
          }
        : {}),
      ...(level === 'ADSET'
        ? {
            optimization: PinterestAdsProvider.label(
              PinterestAdsProvider.conversionGoal(row)?.conversion_event ||
                row.billable_event
            ),
          }
        : {}),
      metrics,
    };
  }

  // an ad is a Pin: its picture (the first of a carousel, the cover of a
  // video), its title, description and link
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
      ...(pin?.link ? { link: pin.link } : {}),
      ...(media.items?.length > 1 ? { cards: media.items.length } : {}),
    };
  }

  // what an ad shows: its Pin, with the ad's own destination and button
  static adCreative(row: any, pin?: AdsCreativePreview): AdsCreativePreview {
    return {
      ...(pin || { url: PinterestAdsProvider.pinUrl(row.pin_id) }),
      ...(row.destination_url ? { link: row.destination_url } : {}),
      ...(row.customizable_cta_type
        ? { callToAction: row.customizable_cta_type }
        : {}),
    };
  }

  static pinUrl(id: any) {
    return /^\d+$/.test(String(id || ''))
      ? `https://www.pinterest.com/pin/${id}/`
      : undefined;
  }

  // the first day the live analytics still return (UTC)
  static firstDay(now = new Date()) {
    const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    return new Date(today - PinterestAdsProvider.analyticsDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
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
      parse(PinterestAdsProvider.firstDay(now))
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
  // is what timezoneName says. The conversion windows are sent, so the
  // attribution the numbers come with stays true.
  static reportQuery(
    account: AdsAccountReference,
    window: AdsDateRange,
    granularity: 'TOTAL' | 'DAY',
    columns: string[] = PinterestAdsProvider.metricColumns
  ) {
    return {
      start_date: window.from,
      end_date: window.to,
      granularity,
      columns: columns.join(','),
      click_window_days: String(PinterestAdsProvider.attribution.clickDays),
      view_window_days: String(PinterestAdsProvider.attribution.viewDays),
      ...(account.timezoneName !== 'UTC'
        ? { reporting_timezone: 'AD_ACCOUNT_TIME_ZONE' }
        : {}),
    };
  }

  // a breakdown value as a person reads it
  static breakdownLabel(by: AdsBreakdown, value: string) {
    if (by === 'COUNTRY' && /^[A-Z]{2}$/.test(value)) {
      try {
        return (
          new Intl.DisplayNames(['en'], { type: 'region' }).of(value) || value
        );
      } catch (err) {
        return value;
      }
    }
    if (by === 'DEVICE') {
      return (
        PinterestAdsProvider.deviceLabels[value] ||
        PinterestAdsProvider.label(value)
      );
    }
    if (by === 'AGE' || by === 'REGION') {
      return value === 'unknown' ? 'Unknown' : value;
    }
    return PinterestAdsProvider.label(value) || value;
  }

  // locations are found as LOCATION:US (country), LOCATION:807 (metro area)
  // or GEO:US-CA (region), interests as INTEREST:{id}, and sent back in the
  // field they came from
  static targetingField(option: AdsTargetingOption, fields: string[]) {
    const separator = option.id.indexOf(':');
    const field = option.id.slice(0, separator);
    const code = option.id.slice(separator + 1);
    if (separator < 1 || !code || !fields.includes(field)) {
      throw new AdsProviderError(
        `Pinterest can't target ${option.name}`,
        'INVALID'
      );
    }
    return { field, code };
  }

  // locations left out: LOCATION_EXCLUDE and GEO_EXCLUDE, the fields of the
  // locations they came from
  static exclusions(locations: AdsTargetingOption[]) {
    const spec: Record<string, string[]> = {};
    for (const location of locations) {
      const { field, code } = PinterestAdsProvider.targetingField(location, [
        'LOCATION',
        'GEO',
      ]);
      spec[`${field}_EXCLUDE`] = [...(spec[`${field}_EXCLUDE`] || []), code];
    }
    return spec;
  }

  static targetingSpec(targeting: AdsTargeting) {
    const spec: Record<string, string | string[]> = {};
    const add = (option: AdsTargetingOption, fields: string[]) => {
      const { field, code } = PinterestAdsProvider.targetingField(
        option,
        fields
      );
      spec[field] = [...((spec[field] as string[]) || []), code];
    };

    for (const location of targeting.locations || []) {
      add(location, ['LOCATION', 'GEO']);
    }
    if (!spec.LOCATION && !spec.GEO) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    Object.assign(
      spec,
      PinterestAdsProvider.exclusions(targeting.excludedLocations || [])
    );
    for (const interest of targeting.interests || []) {
      add(interest, ['INTEREST']);
    }

    // saved audiences by their id, at least 100 people each
    for (const [field, audiences] of [
      ['AUDIENCE_INCLUDE', targeting.audiences],
      ['AUDIENCE_EXCLUDE', targeting.excludedAudiences],
    ] as const) {
      for (const audience of audiences || []) {
        if (!/^\d+$/.test(audience.id)) {
          throw new AdsProviderError(
            `Pinterest can't target ${audience.name}`,
            'INVALID'
          );
        }
        spec[field] = [...((spec[field] as string[]) || []), audience.id];
      }
    }

    if (targeting.genders?.length === 1) {
      spec.GENDER = [targeting.genders[0]];
    }

    // both or neither, from 18 to 65, and 65+ for the oldest
    if (targeting.ageMin || targeting.ageMax) {
      const min = targeting.ageMin || 18;
      const max = targeting.ageMax || 65;
      if (
        ![min, max].every(
          (age) => Number.isInteger(age) && age >= 18 && age <= 65
        ) ||
        min > max
      ) {
        throw new AdsProviderError(
          'Pinterest targets ages from 18 to 65 and over',
          'INVALID'
        );
      }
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

  // what the ad group of a goal optimizes for: SALES and LEADS one event of
  // a Pinterest tag (conversion_tag_id is required for these events), chosen
  // from conversionEvents() as tag:event
  // https://developers.pinterest.com/docs/work-with-ads/try-out-campaign-objective-type-simplification/
  static optimization(goal: AdsGoal, conversion?: AdsConversionSpec) {
    if (conversion?.leadFormId) {
      throw new AdsProviderError(
        'Pinterest lead forms are not available, a Leads campaign optimizes for an event of your Pinterest tag',
        'INVALID'
      );
    }
    const events = PinterestAdsProvider.goals[goal]?.events;
    if (!events) {
      if (conversion?.eventId) {
        throw new AdsProviderError(
          'This goal does not optimize for a conversion event',
          'INVALID'
        );
      }
      return undefined;
    }
    const [tag, event] = String(conversion?.eventId || '').split(':');
    if (!/^\d+$/.test(tag || '') || !events.includes(event)) {
      throw new AdsProviderError(
        `Choose the event of your Pinterest tag to optimize for (${events
          .map((e) => PinterestAdsProvider.label(e).toLowerCase())
          .join(' or ')})`,
        'INVALID'
      );
    }
    return {
      conversion_tag_v3_goal_metadata: {
        conversion_tag_id: tag,
        conversion_event: event,
        reporting_event: event,
      },
    };
  }

  // a call to action is one of Pinterest's, and shows on Traffic ads only
  static checkCallToAction(traffic: boolean, callToAction?: string) {
    if (!callToAction) {
      return;
    }
    if (!PinterestAdsProvider.callToActions.includes(callToAction)) {
      throw new AdsProviderError(
        'This call to action is not available',
        'INVALID'
      );
    }
    if (!traffic) {
      throw new AdsProviderError(
        'A call to action shows on Traffic ads only on Pinterest',
        'INVALID'
      );
    }
  }

  // a new Pin sends people somewhere: its link, or one on every card of a
  // carousel
  static hasLink(creative: AdsCreativeSpec) {
    const media = creative.media || [];
    return (
      !!creative.link || (media.length > 1 && media.every((m) => !!m.link))
    );
  }

  static audience(row: any): AdsAudience {
    const size = Number(row?.size);
    return {
      id: String(row.id),
      name: row.name || String(row.id),
      type:
        PinterestAdsProvider.audienceTypes[row.audience_type] ||
        String(row.audience_type || '').toLowerCase(),
      ...(size > 0 ? { size } : {}),
      // under 100 people with a Pinterest account it can't be used yet
      ready: row.status === 'READY',
    };
  }

  // what Pinterest wrote back for the first item of a write: writes take a
  // list and answer per item, a refused item has exceptions (a list for
  // campaigns and ad groups, a single one for ads) instead of data
  static written(body: any) {
    const item = body?.items?.[0];
    const exception = [item?.exceptions].flat().find((e: any) => e?.message);
    if (exception) {
      throw PinterestAdsProvider.error(400, exception.message);
    }
    if (!item?.data?.id) {
      throw new AdsProviderError('Pinterest refused the request');
    }
    return item.data;
  }

  static accountPath(externalId: string) {
    if (!/^\d+$/.test(externalId)) {
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return `/ad_accounts/${externalId}`;
  }

  static checkId(id: string) {
    if (!/^\d+$/.test(id || '')) {
      throw new AdsProviderError('Invalid id', 'INVALID');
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
        'Please allow Postiz to access your ad accounts and try again',
        'PERMISSION'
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

    const analytics = await this.rowsOf(
      accessToken,
      account,
      'CAMPAIGN',
      campaigns.map((campaign: any) => String(campaign.id)),
      range
    );

    // a conversion campaign's result is the event its ad groups report
    const adGroups = await this.byCampaigns(
      `${path}/ad_groups`,
      accessToken,
      campaigns
        .filter((campaign: any) =>
          PinterestAdsProvider.conversionObjectives.includes(
            campaign.objective_type
          )
        )
        .map((campaign: any) => String(campaign.id))
    );

    return campaigns.map((campaign: any) => {
      const id = String(campaign.id);
      const event = PinterestAdsProvider.campaignEvent(id, adGroups);
      const rows = analytics.get(id);
      return {
        id,
        name: campaign.name,
        status: PinterestAdsProvider.status(campaign),
        platformStatus: campaign.summary_status || campaign.status || '',
        delivery: PinterestAdsProvider.delivery(campaign),
        objective: PinterestAdsProvider.label(campaign.objective_type),
        goal: PinterestAdsProvider.goalOf(campaign.objective_type, event),
        ...PinterestAdsProvider.budgets('CAMPAIGN', campaign, account.currency),
        startTime: PinterestAdsProvider.time(campaign.start_time),
        stopTime: PinterestAdsProvider.time(campaign.end_time),
        createdAt: PinterestAdsProvider.time(campaign.created_time),
        metrics: rows
          ? PinterestAdsProvider.metrics(
              rows,
              PinterestAdsProvider.resultOf(campaign.objective_type, event)
            )
          : undefined,
      };
    });
  }

  // the numbers of the ad account, or of one campaign, ad group or ad, per
  // day. Pinterest keeps them 90 days: a range that starts before says the
  // days it really covers.
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const { level, entityId, breakdown } = options;
    if (!level !== !entityId) {
      throw new AdsProviderError(
        'Choose a campaign, an ad group or an ad, and its level',
        'INVALID'
      );
    }
    if (entityId) {
      PinterestAdsProvider.checkId(entityId);
    }
    const targetingType = breakdown
      ? PinterestAdsProvider.breakdowns[breakdown]
      : undefined;
    if (breakdown && !targetingType) {
      throw new AdsProviderError(
        "Pinterest can't split the results this way",
        'INVALID'
      );
    }

    const windows = PinterestAdsProvider.windows(range);
    if (!windows.length) {
      throw new AdsProviderError(
        `Pinterest keeps the results of the last 90 days, choose days from ${PinterestAdsProvider.firstDay()}`,
        'INVALID'
      );
    }

    // the analytics of the ad account, or of one entity of a level
    const base = level
      ? `${path}/${PinterestAdsProvider.levelPaths[level]}`
      : path;
    const ids: Record<string, string[]> = level
      ? { [PinterestAdsProvider.analyticsIds[level].ids]: [entityId] }
      : {};

    // one entity counts the result of its campaign (reading it checks it is
    // one of this ad account's)
    let result: ReturnType<typeof PinterestAdsProvider.resultOf>;
    if (level) {
      const row = await this.row(accessToken, account, level, entityId);
      result =
        level === 'CAMPAIGN'
          ? PinterestAdsProvider.resultOf(
              row.objective_type,
              PinterestAdsProvider.conversionObjectives.includes(
                row.objective_type
              )
                ? PinterestAdsProvider.campaignEvent(
                    String(row.id),
                    await this.byCampaigns(`${path}/ad_groups`, accessToken, [
                      String(row.id),
                    ])
                  )
                : undefined
            )
          : (await this.goalsOf(accessToken, path, level, [row]))(row);
    }

    const rows: any[] = [];
    for (const window of windows) {
      const answer = await this.request(`${base}/analytics`, accessToken, {
        query: {
          ...PinterestAdsProvider.reportQuery(account, window, 'DAY'),
          ...ids,
        },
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

    // the start of the range is older than what Pinterest keeps
    const coverage =
      windows[0].from > range.from
        ? { from: windows[0].from, to: windows[windows.length - 1].to }
        : undefined;

    // every number adds up, the totals are the days summed
    return {
      currency: account.currency,
      totals: PinterestAdsProvider.metrics(rows, result),
      daily: [...days.keys()].sort().map((date) => ({
        date,
        ...PinterestAdsProvider.metrics(days.get(date)!, result),
      })),
      ...(coverage ? { coverage } : {}),
      ...(breakdown
        ? {
            breakdown: {
              by: breakdown,
              rows: await this.breakdownRows(
                accessToken,
                account,
                `${base}/targeting_analytics`,
                ids,
                windows,
                breakdown,
                targetingType,
                // a breakdown has no conversions, only a delivery result
                PinterestAdsProvider.breakdownColumns.includes(result?.column)
                  ? result
                  : undefined
              ),
            },
          }
        : {}),
    };
  }

  capabilities(): AdsCapabilities {
    const goals: AdsGoal[] = ['AWARENESS', 'TRAFFIC', 'SALES', 'LEADS'];
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad group', AD: 'Ad' },
      budgetLevel: 'CAMPAIGN',
      goals,
      // a promoted Pin sends people to the Pin's own link
      boost: { sources: ['pin'], goals, link: false },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      // one image, a carousel of 2 to 5 images, or one video
      media: { required: true, types: ['image', 'video'], max: 5 },
      metrics: {
        actions: PinterestAdsProvider.actionColumns.map((a) => a.type),
        attribution: PinterestAdsProvider.attribution,
        entityResults: true,
        breakdowns: Object.keys(
          PinterestAdsProvider.breakdowns
        ) as AdsBreakdown[],
        maxDaysBack: PinterestAdsProvider.analyticsDays,
      },
      // lead forms are a closed beta of Pinterest (lead_forms/list), a Leads
      // campaign optimizes for a Pinterest tag event
      conversions: { leadForms: false, events: true },
      edit: {
        CAMPAIGN: { name: true, endTime: true, excludeLocations: false },
        // the targeting is on the ad group, so are the locations left out
        ADSET: { name: true, endTime: true, excludeLocations: true },
        AD: { name: true, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      listWithoutParent: true,
      // the change history is a closed beta (entity_history)
      history: false,
      previews: [],
      reachEstimate: true,
      audiences: { read: true, lookalike: true },
      adLibrary: false,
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
        excludeLocations: true,
        age: true,
        // MINIMUM_AGE 18 to 65, MAXIMUM_AGE up to "65+"
        ageRange: { min: 18, max: 65 },
        genders: true,
        interests: true,
        audiences: true,
      },
      declarations: [],
      notes: [
        'Postiz creates everything paused; Pinterest reviews the ad before it runs.',
        'The budget and the schedule are set on the campaign (campaign budget optimization), Pinterest sets the bids.',
        "A boosted Pin stays as it is on its board, Postiz never makes it ad-only; the ad sends people to the Pin's own link.",
        'A new campaign creates an ad-only Pin, kept on the "Ad-only Pins" board: one image, a carousel of 2 to 5 images, or one video with a cover image (Pinterest processes a video first, it can take a few minutes).',
        'A call to action shows on Traffic ads only.',
        'Sales and Leads campaigns optimize for an event of your Pinterest tag (checkout or add to cart, lead or sign-up) and are bought by the impression.',
        'Conversions count up to 30 days after a click and 1 day after a view.',
        'A saved audience needs at least 100 people with a Pinterest account; Pinterest makes lookalikes in some countries only.',
        'Archiving on Pinterest deletes for good, it can not be undone.',
        'Results reach 90 days back.',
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
    if (parentId !== undefined) {
      PinterestAdsProvider.checkId(parentId);
    }
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const list = `${path}/${PinterestAdsProvider.levelPaths[level]}`;

    // listed under the ad account: of one parent (a parent of another ad
    // account has nothing), or all of them
    const rows = await this.paginate(
      list,
      accessToken,
      !parentId
        ? {}
        : level === 'ADSET'
        ? { campaign_ids: [parentId] }
        : { ad_group_ids: [parentId] }
    );

    const analytics = await this.rowsOf(
      accessToken,
      account,
      level,
      rows.map((row: any) => String(row.id)),
      range
    );
    const resultOf = await this.goalsOf(accessToken, path, level, rows);

    const creatives =
      level === 'AD'
        ? await this.pinCreatives(
            accessToken,
            account,
            rows.map((row: any) => String(row.pin_id || ''))
          )
        : undefined;

    return rows.map((row: any) => {
      const list = analytics.get(String(row.id));
      return {
        ...PinterestAdsProvider.entityFrom(
          level,
          row,
          account.currency,
          list ? PinterestAdsProvider.metrics(list, resultOf(row)) : undefined
        ),
        ...(creatives
          ? {
              creative: PinterestAdsProvider.adCreative(
                row,
                creatives.get(String(row.pin_id))
              ),
            }
          : {}),
      };
    });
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
    const rows = await this.paginate(
      `${path}/${PinterestAdsProvider.levelPaths.AD}`,
      accessToken,
      { entity_statuses: ['ACTIVE', 'PAUSED', 'ARCHIVED'] }
    );
    if (!rows.length) {
      return [];
    }

    const analytics = await this.rowsOf(
      accessToken,
      account,
      'AD',
      rows.map((row: any) => String(row.id)),
      range
    );
    const top = rows
      .map((row: any) => ({ row, list: analytics.get(String(row.id)) }))
      .filter((ad) => !!ad.list)
      .map((ad) => ({ ...ad, spent: PinterestAdsProvider.metrics(ad.list) }))
      .filter((ad) => ad.spent.impressions > 0 || ad.spent.spend > 0)
      .sort((a, b) => b.spent.spend - a.spent.spend)
      .slice(0, limit);

    const resultOf = await this.goalsOf(
      accessToken,
      path,
      'AD',
      top.map((ad) => ad.row)
    );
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
        PinterestAdsProvider.metrics(ad.list, resultOf(ad.row))
      ),
      creative: PinterestAdsProvider.adCreative(
        ad.row,
        creatives.get(String(ad.row.pin_id))
      ),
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

    if (change.name !== undefined) {
      // campaigns and ads take 255 characters
      if (!change.name.trim() || change.name.length > 255) {
        throw new AdsProviderError(
          'A name on Pinterest is 1 to 255 characters',
          'INVALID'
        );
      }
      update.name = change.name;
    }

    if (change.endTime !== undefined) {
      if (level === 'AD') {
        throw new AdsProviderError(
          'An ad has no end date on Pinterest, change it on its campaign',
          'INVALID'
        );
      }
      // only some organizations (a beta) schedule the ad groups of a
      // campaign that holds the budget
      // https://developers.pinterest.com/docs/work-with-ads/create-campaigns-and-ad-groups/
      if (level === 'ADSET' && row.budget_type === 'CBO_ADGROUP') {
        throw new AdsProviderError(
          'The schedule of this ad group is set on its campaign',
          'INVALID'
        );
      }
      if (change.endTime === null) {
        if (level === 'ADSET') {
          throw new AdsProviderError(
            'Pinterest has no way to remove the end date of an ad group, choose a later date or pause it',
            'INVALID'
          );
        }
        if (Number(row.lifetime_spend_cap) > 0) {
          throw new AdsProviderError(
            'A lifetime budget needs an end date',
            'INVALID'
          );
        }
        // -1 clears the end time of a campaign (campaigns/update)
        update.end_time = -1;
      } else {
        update.end_time = PinterestAdsProvider.unix(change.endTime);
      }
    }

    if (change.excludeLocations?.length) {
      if (level !== 'ADSET') {
        throw new AdsProviderError(
          'Locations are left out on an ad group on Pinterest',
          'INVALID'
        );
      }
      // added to what the ad group leaves out, the rest of its targeting
      // stays as it is (targeting_spec_operations)
      update.targeting_spec_operations = Object.entries(
        PinterestAdsProvider.exclusions(change.excludeLocations)
      ).map(([field, values]) => ({ field, operation: 'ADD', values }));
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
      const amount = PinterestAdsProvider.micros(
        daily ? change.dailyBudget! : change.lifetimeBudget!
      );
      if (level === 'AD') {
        throw new AdsProviderError(
          'An ad has no budget on Pinterest, change it on its campaign',
          'INVALID'
        );
      }
      if (level === 'CAMPAIGN') {
        // a campaign has one kind of spend cap, never both
        if (daily ? row.lifetime_spend_cap > 0 : row.daily_spend_cap > 0) {
          throw new AdsProviderError(
            `This campaign has a ${daily ? 'lifetime' : 'daily'} budget`,
            'INVALID'
          );
        }
        update[daily ? 'daily_spend_cap' : 'lifetime_spend_cap'] = amount;
      } else {
        if (row.budget_type === 'CBO_ADGROUP') {
          throw new AdsProviderError(
            'The budget of this ad group is set on its campaign',
            'INVALID'
          );
        }
        if (row.budget_type !== (daily ? 'DAILY' : 'LIFETIME')) {
          throw new AdsProviderError(
            `This ad group has a ${daily ? 'lifetime' : 'daily'} budget`,
            'INVALID'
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
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    PinterestAdsProvider.accountPath(account.externalId);
    const search = query.trim().toLowerCase();

    // the saved audiences that can be used, an empty search lists them all
    if (type === 'audience') {
      return (await this.audiences(accessToken, account))
        .filter(
          (audience) =>
            audience.ready && audience.name.toLowerCase().includes(search)
        )
        .map((audience) => ({
          id: audience.id,
          name: audience.name,
          type: 'audience',
          description: PinterestAdsProvider.label(audience.type),
        }));
    }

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
      throw new AdsProviderError(
        'This post can not be boosted on Pinterest',
        'INVALID'
      );
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError(
        'This goal is not available for a boost',
        'INVALID'
      );
    }
    if (spec.link) {
      throw new AdsProviderError(
        "A promoted Pin sends people to the Pin's own link, change it on the Pin",
        'INVALID'
      );
    }
    PinterestAdsProvider.checkCallToAction(
      spec.goal === 'TRAFFIC',
      spec.callToAction
    );
    PinterestAdsProvider.optimization(spec.goal, spec.conversion);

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
      throw new AdsProviderError(
        'This kind of Pin can not be promoted yet',
        'INVALID'
      );
    }

    if (PinterestAdsProvider.linkGoals.includes(spec.goal) && !pin.link) {
      throw new AdsProviderError(
        `A ${PinterestAdsProvider.label(
          spec.goal
        )} ad sends people to the Pin's link, add one to the Pin`,
        'INVALID'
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
      callToAction: spec.callToAction,
      conversion: spec.conversion,
      declarations: spec.declarations,
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!PinterestAdsProvider.goals[spec.goal]) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    if (
      PinterestAdsProvider.linkGoals.includes(spec.goal) &&
      !PinterestAdsProvider.hasLink(spec.creative)
    ) {
      throw new AdsProviderError(
        `A ${PinterestAdsProvider.label(spec.goal)} ad needs a link`,
        'INVALID'
      );
    }
    // checked before the Pin (and its video) is made
    PinterestAdsProvider.checkCallToAction(
      spec.goal === 'TRAFFIC',
      spec.creative.callToAction
    );
    PinterestAdsProvider.optimization(spec.goal, spec.conversion);

    const pin = await this.newPin(accessToken, account, spec.creative);

    try {
      return await this.createTree(accessToken, account, {
        name: spec.name,
        goal: spec.goal,
        budget: spec.budget,
        schedule: spec.schedule,
        targeting: spec.targeting,
        pinId: pin.id,
        creativeType: pin.creativeType,
        callToAction: spec.creative.callToAction,
        conversion: spec.conversion,
        declarations: spec.declarations,
      });
    } catch (err) {
      await this.deletePin(accessToken, account, pin.id);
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
      throw new AdsProviderError('This ad group is archived', 'INVALID');
    }

    // a call to action shows on Traffic (consideration) campaigns only, and
    // an ad that sends people to a website needs a link
    const campaign = await this.row(
      accessToken,
      account,
      'CAMPAIGN',
      String(adGroup.parentId)
    );
    const objective = String(campaign?.objective_type || '');
    PinterestAdsProvider.checkCallToAction(
      objective === PinterestAdsProvider.goals.TRAFFIC.objective,
      spec.creative.callToAction
    );
    if (
      [
        PinterestAdsProvider.goals.TRAFFIC.objective,
        ...PinterestAdsProvider.conversionObjectives,
      ].includes(objective) &&
      !PinterestAdsProvider.hasLink(spec.creative)
    ) {
      throw new AdsProviderError(
        'An ad of this campaign needs a link',
        'INVALID'
      );
    }

    const pin = await this.newPin(accessToken, account, spec.creative);
    try {
      const id = await this.createAdRow(
        accessToken,
        PinterestAdsProvider.accountPath(account.externalId),
        {
          name: spec.name,
          adGroupId: adGroup.id,
          pinId: pin.id,
          creativeType: pin.creativeType,
          callToAction: spec.creative.callToAction,
        }
      );
      return { entities: [{ level: 'AD', id }] };
    } catch (err) {
      await this.deletePin(accessToken, account, pin.id);
      throw err;
    }
  }

  // After a create whose answer was lost: the newest campaign (with its ad
  // groups and ads) or ad of exactly this name created since then. A
  // campaign archived by a failed create is not listed, nothing was made.
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const after = Date.parse(since);
    if (!Number.isFinite(after)) {
      throw new AdsProviderError('Invalid time', 'INVALID');
    }

    // created_time is in seconds
    const found = (
      await this.paginate(
        `${path}/${PinterestAdsProvider.levelPaths[level]}`,
        accessToken,
        {}
      )
    )
      .filter(
        (row: any) =>
          row?.id &&
          row.name === name &&
          Number(row.created_time) >= Math.floor(after / 1000)
      )
      .sort(
        (a: any, b: any) => Number(b.created_time) - Number(a.created_time)
      )[0];
    if (!found) {
      return null;
    }
    if (level === 'AD') {
      return { entities: [{ level: 'AD', id: String(found.id) }] };
    }

    const under = { campaign_ids: [String(found.id)] };
    const adGroups = await this.paginate(
      `${path}/ad_groups`,
      accessToken,
      under
    );
    const ads = await this.paginate(`${path}/ads`, accessToken, under);
    return {
      entities: [
        { level: 'CAMPAIGN', id: String(found.id) },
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

  // how many people a targeting could reach in a month (audience_sizing:
  // a lower and an upper bound); the budget doesn't change it
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const goal = PinterestAdsProvider.goals[request.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }

    const sizing = await this.request(
      `${path}/ad_groups/audience_sizing`,
      accessToken,
      {
        method: 'POST',
        body: {
          objective_type: goal.objective,
          intended_promotion_type: 'STANDARD_AD',
          // as Postiz creates the ad group: the audience chosen, not widened
          auto_targeting_enabled: false,
          targeting_spec: PinterestAdsProvider.targetingSpec(request.targeting),
        },
      }
    );

    const min = Number(sizing?.audience_size_lower_bound);
    const max = Number(sizing?.audience_size_upper_bound);
    return {
      ...(Number.isFinite(min) && min >= 0 ? { min } : {}),
      ...(Number.isFinite(max) && max > 0 ? { max } : {}),
    };
  }

  // the saved audiences of the ad account, with their size
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    return (await this.paginate(`${path}/audiences`, accessToken, {}))
      .filter((row: any) => row?.id)
      .map((row: any) => PinterestAdsProvider.audience(row));
  }

  // a lookalike (ACTALIKE) of a saved audience: the percent of the country
  // most like it. Pinterest lists the US, Canada and the UK as valid
  // countries, it refuses the others itself.
  async createLookalike(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsLookalikeSpec
  ): Promise<AdsAudience> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    if (!spec.name?.trim()) {
      throw new AdsProviderError('Name the audience', 'INVALID');
    }
    if (!/^\d+$/.test(spec.sourceAudienceId || '')) {
      throw new AdsProviderError(
        'Choose a saved audience to start from',
        'INVALID'
      );
    }
    if (!/^[A-Z]{2}$/.test(spec.country || '')) {
      throw new AdsProviderError('Choose a country', 'INVALID');
    }
    if (
      !Number.isInteger(spec.percent) ||
      spec.percent < 1 ||
      spec.percent > 10
    ) {
      throw new AdsProviderError(
        'A lookalike is 1% to 10% of the country',
        'INVALID'
      );
    }

    const audience = await this.request(`${path}/audiences`, accessToken, {
      method: 'POST',
      body: {
        name: spec.name,
        audience_type: 'ACTALIKE',
        rule: {
          seed_id: [spec.sourceAudienceId],
          country: spec.country,
          percentage: spec.percent,
        },
      },
    });
    if (!audience?.id) {
      throw new AdsProviderError('Pinterest did not create the audience');
    }
    return PinterestAdsProvider.audience(audience);
  }

  // the events of the ad account's Pinterest tags that a conversion
  // campaign can optimize for (conversion_tags/ocpm_eligible), as tag:event
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const tags = await this.request(`${path}/conversion_tags`, accessToken);
    const names = new Map<string, string>(
      (tags?.items || []).map((tag: any) => [String(tag.id), tag.name])
    );
    // the ad account's id to its events
    const eligible = await this.request(
      `${path}/conversion_tags/ocpm_eligible`,
      accessToken
    );

    const events = new Map<string, AdsConversionEvent>();
    for (const item of Object.values(eligible || {}).flat() as any[]) {
      const tag = String(item?.conversion_tag_id || '');
      const event = String(item?.conversion_event || '');
      // the events Pinterest optimizes for
      if (
        !/^\d+$/.test(tag) ||
        !Object.values(PinterestAdsProvider.goals).some((goal) =>
          goal.events?.includes(event)
        )
      ) {
        continue;
      }
      const source = names.get(tag) || tag;
      events.set(`${tag}:${event}`, {
        id: `${tag}:${event}`,
        name: `${PinterestAdsProvider.label(event)} (${source})`,
        type: PinterestAdsProvider.eventResults[event].type,
        source,
      });
    }
    return [...events.values()];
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

  // A Pin made only for an ad, from the media library: one image, a
  // carousel of 2 to 5 images (each card with its own title and link), or
  // one video with a cover image. An ad-only Pin goes to the "Ad-only Pins"
  // board, so it needs no board of the profile, and can't be saved by
  // others. Only ever for a Pin created here, never for a boosted one.
  private async newPin(
    accessToken: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec
  ): Promise<{ id: string; creativeType: string }> {
    const media = creative.media || [];
    const video = media.find((m) => m.type === 'video');
    if (!media.length) {
      throw new AdsProviderError(
        'Add an image or a video to the ad',
        'INVALID'
      );
    }
    if (video ? media.length > 1 : media.length > 5) {
      throw new AdsProviderError(
        'A Pinterest ad has one video, or one to five images',
        'INVALID'
      );
    }
    if (video && !video.thumbnail) {
      throw new AdsProviderError('Add a cover image to the video', 'INVALID');
    }
    if (media.length === 1 && (media[0].headline || media[0].link)) {
      throw new AdsProviderError(
        'A title and a link per card are for ads with several images',
        'INVALID'
      );
    }

    const [owner] = await this.identities(accessToken, account);
    if (!owner || owner.id !== creative.identityId) {
      throw new AdsProviderError(
        'Choose the Pinterest profile of this ad account',
        'INVALID'
      );
    }

    const title = creative.headline || '';
    const description = creative.text || creative.description || '';
    if (
      title.length > 100 ||
      media.some((card) => (card.headline || '').length > 100)
    ) {
      throw new AdsProviderError(
        'A Pinterest title is up to 100 characters',
        'INVALID'
      );
    }
    if (description.length > 800) {
      throw new AdsProviderError(
        'A Pinterest description is up to 800 characters',
        'INVALID'
      );
    }

    let mediaSource: Record<string, any>;
    if (video) {
      const mediaId = await this.uploadVideo(accessToken, video.url);
      await this.waitForVideo(accessToken, mediaId);
      mediaSource = {
        source_type: 'video_id',
        media_id: mediaId,
        cover_image_url: video.thumbnail,
      };
    } else if (media.length === 1) {
      mediaSource = { source_type: 'image_url', url: media[0].url };
    } else {
      mediaSource = {
        source_type: 'multiple_image_urls',
        items: media.map((card) => ({
          url: card.url,
          ...(card.headline ? { title: card.headline } : {}),
          ...(card.link ? { link: card.link } : {}),
        })),
      };
    }

    const pin = await this.request('/pins', accessToken, {
      method: 'POST',
      query: { ad_account_id: account.externalId },
      body: {
        ...(title ? { title } : {}),
        ...(description ? { description } : {}),
        ...(creative.link ? { link: creative.link } : {}),
        is_removable: true,
        media_source: mediaSource,
      },
    });
    if (!pin?.id) {
      throw new AdsProviderError('Pinterest did not create the Pin');
    }
    return {
      id: String(pin.id),
      creativeType: video ? 'VIDEO' : media.length > 1 ? 'CAROUSEL' : 'REGULAR',
    };
  }

  // A video of the media library sent to Pinterest's upload bucket:
  // media/create gives the bucket's form, the video is posted in it. The
  // bucket needs the length up front, the form is written around the
  // video's own bytes as they stream, so it is never held in memory.
  // https://developers.pinterest.com/docs/work-with-organic-content-and-users/create-boards-and-pins/
  private async uploadVideo(accessToken: string, url: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid video', 'INVALID');
    }

    const upload = await this.request('/media', accessToken, {
      method: 'POST',
      body: { media_type: 'video' },
    });
    if (!/^\d+$/.test(String(upload?.media_id || '')) || !upload?.upload_url) {
      throw new AdsProviderError('Pinterest did not accept the video');
    }

    let source: Response;
    try {
      // the url is user-influenced, it goes through the SSRF-safe dispatcher
      source = await fetch(url, {
        headers: { 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(PinterestAdsProvider.uploadTimeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
    } catch (err) {
      throw new AdsProviderError(
        'The video of the ad could not be loaded, please try again',
        'OTHER',
        true
      );
    }
    const size = Number(source.headers.get('content-length'));
    if (!source.ok || !source.body || !(size > 0)) {
      await source.body?.cancel().catch(() => undefined);
      throw new AdsProviderError('The video of the ad could not be loaded');
    }

    const boundary = `postiz${makeSecureId(24)}`;
    const head = Buffer.from(
      Object.entries(upload.upload_parameters || {})
        .filter(([key]) => key)
        .map(
          ([key, value]) =>
            `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
        )
        .join('') +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="video"\r\n` +
        `Content-Type: ${
          source.headers.get('content-type') || 'video/mp4'
        }\r\n\r\n`
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const reader = source.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(head);
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.enqueue(tail);
          controller.close();
          return;
        }
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });

    let response: Response;
    try {
      response = await fetch(upload.upload_url, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(head.length + size + tail.length),
        },
        body,
        // Required by undici when streaming a request body.
        duplex: 'half',
        signal: AbortSignal.timeout(PinterestAdsProvider.uploadTimeout),
      } as any);
    } catch (err) {
      await reader.cancel().catch(() => undefined);
      throw new AdsProviderError(
        'The video could not be sent to Pinterest, please try again',
        'OTHER',
        true
      );
    }
    if (!response.ok) {
      throw new AdsProviderError('Pinterest did not accept the video');
    }
    return String(upload.media_id);
  }

  // a Pin can use a video once Pinterest processed it
  private async waitForVideo(accessToken: string, mediaId: string) {
    for (let check = 0; check < PinterestAdsProvider.videoChecks; check++) {
      const media = await this.request(`/media/${mediaId}`, accessToken);
      if (media?.status === 'succeeded') {
        return;
      }
      if (media?.status === 'failed') {
        throw new AdsProviderError(
          'Pinterest could not process the video',
          'INVALID'
        );
      }
      await new Promise((resolve) =>
        setTimeout(resolve, PinterestAdsProvider.videoInterval)
      );
    }
    throw new AdsProviderError(
      'Pinterest is still processing the video, please try again in a few minutes',
      'OTHER',
      true
    );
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
      callToAction?: string;
      conversion?: AdsConversionSpec;
      declarations?: Record<string, string[]>;
    }
  ): Promise<AdsCreated> {
    const path = PinterestAdsProvider.accountPath(account.externalId);
    const goal = PinterestAdsProvider.goals[tree.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    if (Object.keys(tree.declarations || {}).length) {
      throw new AdsProviderError(
        'Pinterest has no declarations for ads',
        'INVALID'
      );
    }
    if (tree.budget.type === 'LIFETIME' && !tree.schedule.endTime) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
    }
    PinterestAdsProvider.checkCallToAction(
      tree.goal === 'TRAFFIC',
      tree.callToAction
    );
    const optimization = PinterestAdsProvider.optimization(
      tree.goal,
      tree.conversion
    );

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
              // ads made from Pins, under the simplified objectives
              intended_promotion_type: 'STANDARD_AD',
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
              ...(optimization
                ? { optimization_goal_metadata: optimization }
                : {}),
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
          callToAction: tree.callToAction,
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

  // the campaigns or ad groups of some campaigns (archived ones too: they
  // may have spent in the range), 250 campaigns per request
  private async byCampaigns(
    path: string,
    accessToken: string,
    campaignIds: string[]
  ) {
    const ids = [...new Set(campaignIds.filter((id) => /^\d+$/.test(id)))];
    const rows: any[] = [];
    for (let i = 0; i < ids.length; i += PinterestAdsProvider.idsPerRequest) {
      rows.push(
        ...(await this.paginate(path, accessToken, {
          campaign_ids: ids.slice(i, i + PinterestAdsProvider.idsPerRequest),
          entity_statuses: ['ACTIVE', 'PAUSED', 'ARCHIVED'],
        }))
      );
    }
    return rows;
  }

  // what the campaign of each ad group or ad counts as its result: its
  // objective, and for a conversion campaign the event its ad group reports
  private async goalsOf(
    accessToken: string,
    path: string,
    level: 'ADSET' | 'AD',
    rows: any[]
  ) {
    const campaigns = await this.byCampaigns(
      `${path}/campaigns`,
      accessToken,
      rows.map((row) => String(row?.campaign_id || ''))
    );
    const objectives = new Map<string, string>(
      campaigns.map((c: any) => [String(c.id), String(c.objective_type || '')])
    );
    // an ad's event is on its ad group
    const adGroups =
      level === 'ADSET'
        ? rows
        : await this.byCampaigns(
            `${path}/ad_groups`,
            accessToken,
            campaigns
              .filter((c: any) =>
                PinterestAdsProvider.conversionObjectives.includes(
                  c.objective_type
                )
              )
              .map((c: any) => String(c.id))
          );
    const events = new Map<string, string | undefined>(
      adGroups.map((g: any) => [
        String(g.id),
        PinterestAdsProvider.reportedEvent(g),
      ])
    );

    return (row: any) =>
      PinterestAdsProvider.resultOf(
        objectives.get(String(row?.campaign_id)),
        events.get(String(level === 'ADSET' ? row?.id : row?.ad_group_id))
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

  // the analytics rows of each id for the range, 250 ids and 90 days per
  // request
  private async rowsOf(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    ids: string[],
    range: AdsDateRange
  ) {
    const path = `${PinterestAdsProvider.accountPath(account.externalId)}/${
      PinterestAdsProvider.levelPaths[level]
    }/analytics`;
    const key = PinterestAdsProvider.analyticsIds[level];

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
    return byId;
  }

  // the numbers split by one targeting type (targeting_analytics), summed
  // over the windows, the most spent first
  private async breakdownRows(
    accessToken: string,
    account: AdsAccountReference,
    path: string,
    ids: Record<string, string[]>,
    windows: AdsDateRange[],
    by: AdsBreakdown,
    targetingType: string,
    result?: ReturnType<typeof PinterestAdsProvider.resultOf>
  ) {
    const values = new Map<string, any[]>();
    for (const window of windows) {
      const answer = await this.request(path, accessToken, {
        query: {
          ...PinterestAdsProvider.reportQuery(
            account,
            window,
            'TOTAL',
            PinterestAdsProvider.breakdownColumns
          ),
          targeting_types: targetingType,
          ...ids,
        },
      });
      for (const item of answer?.data || []) {
        const value = String(item?.targeting_value ?? '');
        if (value) {
          values.set(value, [...(values.get(value) || []), item.metrics || {}]);
        }
      }
    }

    return [...values]
      .map(([key, rows]) => ({
        key,
        label: PinterestAdsProvider.breakdownLabel(by, key),
        ...PinterestAdsProvider.metrics(rows, result),
      }))
      .sort((a, b) => b.spend - a.spend);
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
      throw new AdsProviderError(
        'Pinterest did not answer, please try again',
        'OTHER',
        true
      );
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
    if (bookmark) {
      throw AdsProviderAbstract.incompleteList();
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
      throw new AdsProviderError(
        'Pinterest did not answer, please try again',
        'OTHER',
        true
      );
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

  // what kind of refusal it was, from the HTTP status (Pinterest's numeric
  // codes are per endpoint and mostly undocumented); the message stays
  // Pinterest's, it is written for people
  static error(status: number, message: string) {
    if (status === 429) {
      return new AdsProviderError(
        message ||
          'Pinterest is receiving too many requests, please try again in a few minutes',
        'RATE_LIMITED'
      );
    }
    if (message && PinterestAdsProvider.policyWords.test(message)) {
      return new AdsProviderError(message, 'POLICY');
    }
    if (status === 403) {
      return new AdsProviderError(
        message || 'This Pinterest login is not allowed to do this',
        'PERMISSION'
      );
    }
    if (status >= 500) {
      return new AdsProviderError(
        message || 'Pinterest did not answer, please try again',
        'OTHER',
        true
      );
    }
    return new AdsProviderError(
      message || 'Pinterest refused the request',
      status >= 400 ? 'INVALID' : 'OTHER'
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
    throw PinterestAdsProvider.error(response.status, message);
  }
}
