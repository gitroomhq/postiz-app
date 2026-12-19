import { JSDOM } from 'jsdom';
import { createHmac } from 'crypto';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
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
  AdsBreakdown,
  AdsBudget,
  AdsCampaign,
  AdsAdSpec,
  AdsCampaignSpec,
  AdsCapabilities,
  AdsConversionEvent,
  AdsConversionSpec,
  AdsCreated,
  AdsCreativeMedia,
  AdsCreativePreview,
  AdsCreativeSpec,
  AdsDateRange,
  AdsDuplicateSpec,
  AdsEntity,
  AdsEntityChange,
  AdsDelivery,
  AdsEntityStatus,
  AdsGoal,
  AdsHistoryEvent,
  AdsIdentity,
  AdsLead,
  AdsLeadForm,
  AdsLevel,
  AdsLibraryAd,
  AdsLookalikeSpec,
  AdsMetrics,
  AdsMoney,
  AdsPreview,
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

dayjs.extend(utc);
dayjs.extend(timezone);

// Meta's Marketing API (Facebook and Instagram ads). It uses the channels'
// Meta app unless FACEBOOK_ADS_APP_ID / FACEBOOK_ADS_APP_SECRET name another
// one, the app needs the "Create & manage ads with Marketing API" use case.
@AdsProvider({ provider: 'meta', maxConcurrentJob: 5, perSecond: 3 })
export class MetaAdsProvider extends AdsProviderAbstract {
  identifier = 'meta';
  name = 'Meta';

  static readonly version = 'v27.0';
  static readonly timeout = 30_000;
  // ads_read is enough to show the ad accounts and their results; changing
  // them needs ads_management, and ads that show a Page (or its Instagram
  // account) need the Page permissions (promote_pages), reading the leads of
  // a lead form needs leads_retrieval
  static readonly requiredScopes = ['ads_read'];
  static readonly scopes = [
    'ads_read',
    'ads_management',
    'business_management',
    'pages_show_list',
    'pages_manage_ads',
    'pages_read_engagement',
    'instagram_basic',
    'leads_retrieval',
  ];
  // following `paging.next` stops there (a list with more is refused, see
  // AdsProviderAbstract.incompleteList), a login with more is very unusual
  static readonly maxPages = 100;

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
  // objectives; the destination is required for engagement ad sets). LEADS
  // is a lead form here; with a website event instead it is optimized like
  // SALES (conversionSetup).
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
    // Lead Ads: the form opens in the ad, the ad set promotes the Page
    // https://developers.facebook.com/documentation/ads-commerce/marketing-api/guides/lead-ads/create
    LEADS: {
      objective: 'OUTCOME_LEADS',
      optimization: 'LEAD_GENERATION',
      destination: 'ON_AD',
    },
    SALES: {
      objective: 'OUTCOME_SALES',
      optimization: 'OFFSITE_CONVERSIONS',
      destination: 'WEBSITE',
    },
  };

  // a campaign's objective back to a goal, the older objectives included;
  // OUTCOME_ENGAGEMENT is VIDEO_VIEWS when its ad sets optimize for ThruPlay
  static readonly objectiveGoals: Record<string, AdsGoal> = {
    OUTCOME_AWARENESS: 'AWARENESS',
    REACH: 'AWARENESS',
    BRAND_AWARENESS: 'AWARENESS',
    OUTCOME_TRAFFIC: 'TRAFFIC',
    LINK_CLICKS: 'TRAFFIC',
    OUTCOME_ENGAGEMENT: 'ENGAGEMENT',
    POST_ENGAGEMENT: 'ENGAGEMENT',
    PAGE_LIKES: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEWS',
    OUTCOME_LEADS: 'LEADS',
    LEAD_GENERATION: 'LEADS',
    OUTCOME_SALES: 'SALES',
    PRODUCT_CATALOG_SALES: 'SALES',
  };

  // what a campaign counts as its result when its ad sets don't agree on one
  static readonly objectiveResults: Record<
    string,
    NonNullable<AdsMetrics['resultType']>
  > = {
    OUTCOME_AWARENESS: 'REACH',
    OUTCOME_TRAFFIC: 'LINK_CLICK',
    OUTCOME_ENGAGEMENT: 'ENGAGEMENT',
    OUTCOME_LEADS: 'LEAD',
    OUTCOME_SALES: 'PURCHASE',
    OUTCOME_APP_PROMOTION: 'APP_INSTALL',
  };

  // what an ad set's optimization_goal counts as a result (Ads Manager's
  // Results column); OFFSITE_CONVERSIONS depends on the promoted event
  static readonly optimizationResults: Record<
    string,
    NonNullable<AdsMetrics['resultType']>
  > = {
    REACH: 'REACH',
    IMPRESSIONS: 'IMPRESSION',
    LINK_CLICKS: 'LINK_CLICK',
    LANDING_PAGE_VIEWS: 'LANDING_PAGE_VIEW',
    POST_ENGAGEMENT: 'ENGAGEMENT',
    THRUPLAY: 'VIDEO_VIEW',
    LEAD_GENERATION: 'LEAD',
    QUALITY_LEAD: 'LEAD',
    APP_INSTALLS: 'APP_INSTALL',
    VALUE: 'PURCHASE',
  };

  // Meta's action_type to the action types every network is mapped to. Meta
  // reports a grouped total (omni_*, lead) next to its parts (pixel, on
  // Facebook), so the first one found, in this order, is the count: the parts
  // are never added to it or to each other.
  // https://developers.facebook.com/docs/marketing-api/reference/ads-action-stats/
  static readonly actionTypes: Record<string, AdsActionType> = {
    link_click: 'LINK_CLICK',
    landing_page_view: 'LANDING_PAGE_VIEW',
    post_engagement: 'ENGAGEMENT',
    lead: 'LEAD',
    'onsite_conversion.lead_grouped': 'LEAD',
    'offsite_conversion.fb_pixel_lead': 'LEAD',
    omni_purchase: 'PURCHASE',
    purchase: 'PURCHASE',
    'offsite_conversion.fb_pixel_purchase': 'PURCHASE',
    omni_add_to_cart: 'ADD_TO_CART',
    'offsite_conversion.fb_pixel_add_to_cart': 'ADD_TO_CART',
    omni_initiated_checkout: 'CHECKOUT',
    'offsite_conversion.fb_pixel_initiate_checkout': 'CHECKOUT',
    omni_complete_registration: 'REGISTRATION',
    'offsite_conversion.fb_pixel_complete_registration': 'REGISTRATION',
    omni_app_install: 'APP_INSTALL',
    mobile_app_install: 'APP_INSTALL',
    'offsite_conversion.fb_pixel_custom': 'CONVERSION',
  };

  // the website events a LEADS or SALES ad set can optimize for: the
  // promoted_object custom_event_type, the pixel's event name in its stats,
  // and the action type it is counted as
  static readonly pixelEvents: Record<
    string,
    { event: string; type: AdsActionType; label: string }
  > = {
    PURCHASE: { event: 'Purchase', type: 'PURCHASE', label: 'Purchase' },
    LEAD: { event: 'Lead', type: 'LEAD', label: 'Lead' },
    COMPLETE_REGISTRATION: {
      event: 'CompleteRegistration',
      type: 'REGISTRATION',
      label: 'Complete registration',
    },
    ADD_TO_CART: {
      event: 'AddToCart',
      type: 'ADD_TO_CART',
      label: 'Add to cart',
    },
    INITIATED_CHECKOUT: {
      event: 'InitiateCheckout',
      type: 'CHECKOUT',
      label: 'Initiate checkout',
    },
  };

  // every count of actions is read in this window, the one Ads Manager uses
  // by default since 2021
  static readonly attribution: AdsAttribution = {
    clickDays: 7,
    viewDays: 1,
    label: '7-day click, 1-day view',
  };
  static readonly attributionWindows = ['7d_click', '1d_view'];

  // Insights keep 37 months, a start before that fails with error 3018
  // (37 months counted short)
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account/insights
  static readonly maxDaysBack = 1120;

  // the Insights breakdowns of each split
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights/breakdowns
  static readonly breakdowns: Record<AdsBreakdown, string[]> = {
    AGE: ['age'],
    GENDER: ['gender'],
    COUNTRY: ['country'],
    REGION: ['region'],
    PLACEMENT: ['publisher_platform', 'platform_position'],
    DEVICE: ['device_platform'],
    PLATFORM: ['publisher_platform'],
  };

  // the placements a preview is drawn for (generatepreviews ad_format)
  static readonly previewFormats = [
    { id: 'MOBILE_FEED_STANDARD', label: 'Facebook feed' },
    { id: 'FACEBOOK_STORY_MOBILE', label: 'Facebook stories' },
    { id: 'FACEBOOK_REELS_MOBILE', label: 'Facebook reels' },
    { id: 'INSTAGRAM_STANDARD', label: 'Instagram feed' },
    { id: 'INSTAGRAM_STORY', label: 'Instagram stories' },
    { id: 'INSTAGRAM_REELS', label: 'Instagram reels' },
  ];

  // custom audience subtypes, in the words of the interface
  static readonly audienceTypes: Record<string, string> = {
    CUSTOM: 'customer_list',
    WEBSITE: 'website',
    ENGAGEMENT: 'engagement',
    VIDEO: 'engagement',
    IG_BUSINESS: 'engagement',
    FB_EVENT: 'engagement',
    LOOKALIKE: 'lookalike',
    APP: 'app',
    OFFLINE_CONVERSION: 'offline',
  };

  // Graph errors (Marketing API "Rate Limiting" and "Error codes" pages)
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/overview/rate-limiting
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/error-reference
  static readonly tokenErrors = [190, 102, 463, 467];
  static readonly rateLimitErrors = [4, 17, 32, 613];
  static readonly rateLimitSubcodes = [
    2446079, 1487742, 1487225, 1487632, 1885172, 4841018, 5044001, 1504022,
    1504039,
  ];
  // 368: the action is deemed abusive or otherwise disallowed; the subcodes
  // are the review rejections, blocks and content that can't be promoted
  static readonly policyErrors = [368];
  static readonly policySubcodes = [
    2490427, 2490468, 1487472, 2708008, 1404078, 1404163, 2859015, 3867105,
  ];
  static readonly permissionSubcodes = [1815694, 1713092];

  // a lead form ad's link can only be this one (Lead Ads, "Create")
  static readonly leadFormLink = 'https://fb.me/';

  // a carousel takes 2 to 10 cards
  static readonly maxCards = 10;

  // the platform each kind of post (and identity) runs on
  static readonly placements: Record<string, string> = {
    facebook_post: 'facebook',
    instagram_media: 'instagram',
    page: 'facebook',
    instagram: 'instagram',
  };

  // what an ad set optimizes for (its results), and whether it is learning
  // (learning_stage_info: active ad sets of eligible ad accounts only)
  static readonly levelFields: Record<AdsLevel, string> = {
    CAMPAIGN:
      'id,name,account_id,status,effective_status,issues_info,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time',
    ADSET:
      'id,name,account_id,campaign_id,status,effective_status,issues_info,daily_budget,lifetime_budget,start_time,end_time,created_time,optimization_goal,promoted_object,learning_stage_info',
    AD: 'id,name,account_id,adset_id,status,effective_status,issues_info,created_time,adset{optimization_goal,promoted_object}',
  };

  // what an ad shows, read with the lists of ads: the thumbnail in a size the
  // cards can use (64px without one)
  static readonly creativeFields =
    'preview_shareable_link,creative.thumbnail_width(400).thumbnail_height(400){thumbnail_url,image_url,body,title,video_id,object_type,effective_object_story_id,instagram_permalink_url,object_story_spec,call_to_action_type,link_url}';

  // the most ads one read by ids returns
  static readonly idsPerRequest = 50;

  // where a video waits for Meta to process it before an ad can use it
  static readonly videoChecks = 36;
  static readonly videoInterval = 5_000;

  // the cost of a result is the spend divided by the results, the number
  // cost_per_action_type gives too (its per-window costs can't be combined).
  // video_thruplay_watched_actions is in Meta's own SDK for v27.0
  // (facebook-python-business-sdk, adobjects/adsinsights.py).
  static readonly metricFields = [
    'spend',
    'impressions',
    'reach',
    'clicks',
    'ctr',
    'cpc',
    'cpm',
    'frequency',
    'inline_link_clicks',
    'actions',
    'action_values',
    'video_thruplay_watched_actions',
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
  // have no value for the range. With a result (a campaign, ad set or ad
  // row) the results are the count of what it optimizes for; an ad account
  // mixes result types, its totals never have one.
  static metrics(
    row: any,
    result?: { type: NonNullable<AdsMetrics['resultType']>; action?: string }
  ): AdsMetrics {
    const number = (value: any) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    };

    const spend = number(row?.spend) || 0;
    const counts = MetaAdsProvider.actionStats(row?.actions);
    const values = MetaAdsProvider.actionStats(row?.action_values);

    // Meta's own video result is the ThruPlay (watched to the end or for 15
    // seconds), the 3-second video_view is left out so a VIDEO_VIEW is the
    // same number everywhere
    const thruplay = MetaAdsProvider.actionStats(
      row?.video_thruplay_watched_actions
    );
    const videoViews = thruplay.get('video_view') ?? [...thruplay.values()][0];

    const actions: AdsActionCount[] = [];
    for (const [metaType, type] of Object.entries(
      MetaAdsProvider.actionTypes
    )) {
      const count = counts.get(metaType);
      if (count === undefined || actions.some((a) => a.type === type)) {
        continue;
      }
      const value = values.get(metaType);
      actions.push({ type, count, ...(value ? { value } : {}) });
    }
    if (videoViews !== undefined) {
      actions.push({ type: 'VIDEO_VIEW', count: videoViews });
    }

    const conversionValue = actions.find((a) => a.type === 'PURCHASE')?.value;

    let results: number | undefined;
    if (result) {
      results =
        result.type === 'REACH'
          ? number(row?.reach)
          : result.type === 'IMPRESSION'
          ? number(row?.impressions)
          : result.action
          ? counts.get(result.action)
          : actions.find((a) => a.type === result.type)?.count;
      // nothing counted in the range is 0 results, not an unknown
      results = results ?? (row ? 0 : undefined);
    }

    return {
      spend,
      impressions: number(row?.impressions) || 0,
      clicks: number(row?.clicks) || 0,
      reach: number(row?.reach),
      ctr: number(row?.ctr),
      cpc: number(row?.cpc),
      cpm: number(row?.cpm),
      frequency: number(row?.frequency),
      linkClicks:
        number(row?.inline_link_clicks) ??
        actions.find((a) => a.type === 'LINK_CLICK')?.count,
      videoViews,
      ...(actions.length ? { actions } : {}),
      ...(result && results !== undefined
        ? {
            results,
            resultType: result.type,
            // Meta prices reach and impressions per thousand (cpm)
            ...(results > 0 && !['REACH', 'IMPRESSION'].includes(result.type)
              ? { costPerResult: spend / results }
              : {}),
          }
        : {}),
      ...(conversionValue
        ? {
            conversionValue,
            ...(spend > 0 ? { roas: conversionValue / spend } : {}),
          }
        : {}),
      ...(actions.length || results !== undefined || conversionValue
        ? { attribution: MetaAdsProvider.attribution }
        : {}),
    };
  }

  // a list of AdsActionStats by action_type. Read with explicit attribution
  // windows, each one has a number per window: Meta credits an action to the
  // click when there was one and to the view only otherwise, so the windows
  // add up to the "7-day click, 1-day view" total; `value` is used only when
  // the windows are missing (actions that have no attribution, like clicks).
  static actionStats(list: any): Map<string, number> {
    const stats = new Map<string, number>();
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry?.action_type) {
        continue;
      }
      const windows = MetaAdsProvider.attributionWindows.filter(
        (window) => entry[window] !== undefined
      );
      const total = windows.length
        ? windows.reduce((sum, window) => sum + (Number(entry[window]) || 0), 0)
        : Number(entry.value);
      if (Number.isFinite(total)) {
        stats.set(String(entry.action_type), total);
      }
    }
    return stats;
  }

  // what an ad set counts as its results: its optimization goal, and for
  // website conversions the event or custom conversion it promotes
  static resultOf(
    optimization?: string,
    promoted?: any
  ):
    | { type: NonNullable<AdsMetrics['resultType']>; action?: string }
    | undefined {
    if (optimization === 'OFFSITE_CONVERSIONS') {
      // a custom conversion is counted on its own, typed by the event it
      // is made of (conversionEvents types it the same way)
      if (promoted?.custom_conversion_id) {
        return {
          type:
            MetaAdsProvider.pixelEvents[promoted.custom_event_type]?.type ||
            'CONVERSION',
          action: `offsite_conversion.custom.${promoted.custom_conversion_id}`,
        };
      }
      const event = MetaAdsProvider.pixelEvents[promoted?.custom_event_type];
      return event ? { type: event.type } : undefined;
    }
    const type = optimization
      ? MetaAdsProvider.optimizationResults[optimization]
      : undefined;
    return type ? { type } : undefined;
  }

  // a campaign's result: the one all its ad sets share; ad sets that count
  // different things give it none (Ads Manager shows no result either), and
  // a campaign without ad sets counts what its objective does
  static campaignResult(
    objective: string | undefined,
    adSets: any[]
  ):
    | { type: NonNullable<AdsMetrics['resultType']>; action?: string }
    | undefined {
    if (adSets.length) {
      const results = adSets.map((adSet) =>
        MetaAdsProvider.resultOf(adSet.optimization_goal, adSet.promoted_object)
      );
      const first = results[0];
      return first &&
        results.every(
          (r) => r?.type === first.type && r?.action === first.action
        )
        ? first
        : undefined;
    }
    const type = objective
      ? MetaAdsProvider.objectiveResults[objective]
      : undefined;
    return type ? { type } : undefined;
  }

  // the goal of a campaign, VIDEO_VIEWS when its ad sets optimize for
  // ThruPlay
  static goalOf(objective: string | undefined, adSets: any[] = []) {
    if (
      objective === 'OUTCOME_ENGAGEMENT' &&
      adSets.length &&
      adSets.every((adSet) => adSet.optimization_goal === 'THRUPLAY')
    ) {
      return 'VIDEO_VIEWS' as const;
    }
    return objective ? MetaAdsProvider.objectiveGoals[objective] : undefined;
  }

  // Graph dates ("2026-11-20T15:04:05-0800", unix seconds) as ISO 8601 UTC
  static iso(value: any): string | undefined {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    const time =
      typeof value === 'number' || /^\d+$/.test(String(value))
        ? Number(value) * 1000
        : Date.parse(String(value));
    return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  // a day of the ad account (its timezone) as a unix timestamp, its first
  // second or its last
  static instant(day: string, timezoneName: string, end = false) {
    const time = `${day} ${end ? '23:59:59' : '00:00:00'}`;
    try {
      return dayjs.tz(time, timezoneName || 'UTC').unix();
    } catch (err) {
      return dayjs.utc(time).unix();
    }
  }

  // the parameters every Insights read shares: the days, and the attribution
  // the actions are counted with (capabilities.metrics.attribution)
  static insightsParams(range: AdsDateRange) {
    return {
      time_range: MetaAdsProvider.timeRange(range),
      action_attribution_windows: JSON.stringify(
        MetaAdsProvider.attributionWindows
      ),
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

  // learning_stage_info.status of an ad set: FAIL is "Learning limited"
  static readonly learningStates: Record<
    string,
    NonNullable<AdsDelivery['learning']>
  > = {
    LEARNING: 'LEARNING',
    FAIL: 'LIMITED',
    SUCCESS: 'DONE',
  };

  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics
  ): AdsEntity {
    const learning =
      MetaAdsProvider.learningStates[row.learning_stage_info?.status];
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
      delivery: {
        ...MetaAdsProvider.delivery(row),
        ...(learning ? { learning } : {}),
      },
      dailyBudget: MetaAdsProvider.money(row.daily_budget, currency),
      lifetimeBudget: MetaAdsProvider.money(row.lifetime_budget, currency),
      startTime: MetaAdsProvider.iso(row.start_time),
      stopTime: MetaAdsProvider.iso(row.stop_time || row.end_time),
      ...(level === 'CAMPAIGN' && row.objective
        ? {
            objective: MetaAdsProvider.objective(row.objective),
            goal: MetaAdsProvider.goalOf(row.objective),
          }
        : {}),
      ...(level === 'ADSET' && row.optimization_goal
        ? { optimization: MetaAdsProvider.objective(row.optimization_goal) }
        : {}),
      metrics,
      creative: level === 'AD' ? MetaAdsProvider.creative(row) : undefined,
    };
  }

  // what a row counts as its results: an ad set its own optimization, an ad
  // its ad set's
  static rowResult(level: AdsLevel, row: any) {
    return level === 'ADSET'
      ? MetaAdsProvider.resultOf(row?.optimization_goal, row?.promoted_object)
      : level === 'AD'
      ? MetaAdsProvider.resultOf(
          row?.adset?.optimization_goal,
          row?.adset?.promoted_object
        )
      : undefined;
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
    const children: any[] = spec.link_data?.child_attachments || [];
    const card = children[0]?.picture;
    return {
      link:
        spec.link_data?.link ||
        story.call_to_action?.value?.link ||
        creative.link_url ||
        undefined,
      callToAction:
        story.call_to_action?.type || creative.call_to_action_type || undefined,
      ...(children.length > 1 ? { cards: children.length } : {}),
      thumbnail:
        creative.thumbnail_url ||
        creative.image_url ||
        spec.video_data?.image_url ||
        spec.link_data?.picture ||
        card ||
        undefined,
      image:
        creative.image_url ||
        spec.link_data?.picture ||
        card ||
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
  // back in their own lists (geo_locations, excluded_geo_locations), added
  // to the lists already in `into`
  static geo(
    locations: AdsTargetingOption[],
    into: Record<string, any> = {}
  ): Record<string, any> {
    const geo = { ...into };
    for (const location of locations) {
      const [type, key] = String(location?.id || '').split(':');
      if (!key || !['country', 'region', 'city', 'zip'].includes(type)) {
        throw new AdsProviderError(
          `Invalid location: ${location?.name || location?.id || ''}`,
          'INVALID'
        );
      }
      if (type === 'country') {
        geo.countries = [
          ...new Set([...(geo.countries || []), key.toUpperCase()]),
        ];
        continue;
      }
      const list =
        type === 'zip' ? 'zips' : type === 'city' ? 'cities' : 'regions';
      if (!(geo[list] || []).some((g: any) => String(g?.key) === key)) {
        geo[list] = [...(geo[list] || []), { key }];
      }
    }
    return geo;
  }

  // a saved audience of searchTargeting('audience'): audience:<id>
  static audienceIds(audiences?: AdsTargetingOption[]) {
    return (audiences || []).map((audience) => {
      const [type, id] = String(audience?.id || '').split(':');
      if (type !== 'audience' || !/^\d+$/.test(id || '')) {
        throw new AdsProviderError(
          `Invalid audience: ${audience?.name || audience?.id || ''}`,
          'INVALID'
        );
      }
      return { id };
    });
  }

  static targeting(targeting: AdsTargeting, placement?: string) {
    const geo = MetaAdsProvider.geo(targeting.locations || []);
    if (!Object.keys(geo).length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }
    const excluded = MetaAdsProvider.geo(targeting.excludedLocations || []);

    const interests = (targeting.interests || []).map((interest) => {
      const [type, id] = String(interest?.id || '').split(':');
      if (type !== 'interest' || !id) {
        throw new AdsProviderError(
          `Invalid interest: ${interest?.name || interest?.id || ''}`,
          'INVALID'
        );
      }
      return { id };
    });

    // ages are sent as chosen: Meta takes 18 to 65 (65 is "65 and over") and
    // refuses the rest, nothing is moved into the range here
    const { ageMin, ageMax } = targeting;
    for (const age of [ageMin, ageMax]) {
      if (
        age !== undefined &&
        (!Number.isInteger(age) || age < 18 || age > 65)
      ) {
        throw new AdsProviderError(
          'Meta takes ages from 18 to 65 (65 and over)',
          'INVALID'
        );
      }
    }
    if (ageMin !== undefined && ageMax !== undefined && ageMin > ageMax) {
      throw new AdsProviderError(
        'The youngest age is above the oldest',
        'INVALID'
      );
    }

    const genders = (targeting.genders || []).map((g) =>
      g === 'male' ? 1 : 2
    );
    const audiences = MetaAdsProvider.audienceIds(targeting.audiences);
    const excludedAudiences = MetaAdsProvider.audienceIds(
      targeting.excludedAudiences
    );

    return {
      geo_locations: geo,
      ...(Object.keys(excluded).length
        ? { excluded_geo_locations: excluded }
        : {}),
      ...(ageMin !== undefined ? { age_min: ageMin } : {}),
      ...(ageMax !== undefined ? { age_max: ageMax } : {}),
      ...(genders.length === 1 ? { genders } : {}),
      ...(interests.length ? { flexible_spec: [{ interests }] } : {}),
      ...(audiences.length ? { custom_audiences: audiences } : {}),
      ...(excludedAudiences.length
        ? { excluded_custom_audiences: excludedAudiences }
        : {}),
      ...(placement ? { publisher_platforms: [placement] } : {}),
      // the audience chosen is the audience, Meta doesn't widen it (has to be
      // set explicitly on new ad sets since v23.0)
      targeting_automation: { advantage_audience: 0 },
    };
  }

  static targetingSpec(targeting: AdsTargeting, placement?: string) {
    return JSON.stringify(MetaAdsProvider.targeting(targeting, placement));
  }

  // the label of a breakdown row (its key is Meta's value)
  static breakdownLabel(by: AdsBreakdown, row: any) {
    const words = (value: any) => {
      const text = String(value ?? '')
        .replace(/_/g, ' ')
        .trim();
      return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Unknown';
    };
    if (by === 'COUNTRY') {
      try {
        return (
          new Intl.DisplayNames(['en'], { type: 'region' }).of(
            String(row.country)
          ) || String(row.country)
        );
      } catch (err) {
        return String(row.country || 'Unknown');
      }
    }
    if (by === 'GENDER') {
      return row.gender === 'unknown' ? 'Not specified' : words(row.gender);
    }
    if (by === 'PLACEMENT') {
      // instagram + instagram_stories: "Instagram stories"
      const platform = String(row.publisher_platform || '');
      const position = String(row.platform_position || '').replace(
        new RegExp(`^${platform}_`),
        ''
      );
      return `${words(platform)} ${String(words(position)).toLowerCase()}`;
    }
    const [field] = MetaAdsProvider.breakdowns[by];
    return by === 'AGE' || by === 'REGION'
      ? String(row[field] ?? 'Unknown')
      : words(row[field]);
  }

  // Graph's error to the kind of refusal it is; the message is Meta's
  // words for the user when it has some
  static error(response: Response, body: any): Error {
    const error = body?.error || {};
    const code = Number(error.code);
    const subcode = Number(error.error_subcode);
    const message: string =
      error.error_user_msg ||
      error.error_user_title ||
      error.message ||
      'Meta refused the request';

    if (MetaAdsProvider.tokenErrors.includes(code)) {
      return new AdsTokenError(error.message || 'Invalid token');
    }

    let kind: AdsProviderErrorCode = 'OTHER';
    if (
      MetaAdsProvider.rateLimitErrors.includes(code) ||
      (code >= 80000 && code <= 80014) ||
      MetaAdsProvider.rateLimitSubcodes.includes(subcode)
    ) {
      kind = 'RATE_LIMITED';
    } else if (
      MetaAdsProvider.policyErrors.includes(code) ||
      MetaAdsProvider.policySubcodes.includes(subcode)
    ) {
      kind = 'POLICY';
    } else if (
      code === 10 ||
      (code >= 200 && code <= 299) ||
      MetaAdsProvider.permissionSubcodes.includes(subcode)
    ) {
      kind = 'PERMISSION';
    } else if (code === 100) {
      kind = 'INVALID';
    }

    return new AdsProviderError(
      message,
      kind,
      // Meta marks the failures worth retrying as transient
      kind === 'RATE_LIMITED' ||
        error.is_transient === true ||
        (!body?.error && response.status >= 500)
    );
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
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return `act_${externalId}`;
  }

  // an identity of identities(): page:<pageId> or instagram:<pageId>:<igId>
  static identity(identityId: string) {
    const [type, pageId, instagramId] = String(identityId || '').split(':');
    if (!pageId || !['page', 'instagram'].includes(type)) {
      throw new AdsProviderError('Choose who the ad is shown as', 'INVALID');
    }
    return { type, pageId, instagramId };
  }

  // a link people are sent to: a full http(s) URL
  static link(value: string | undefined, label = 'link') {
    if (value === undefined) {
      return undefined;
    }
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error();
      }
      return value;
    } catch (err) {
      throw new AdsProviderError(`Invalid ${label}: ${value}`, 'INVALID');
    }
  }

  // a name Meta keeps (campaign, ad set, ad, audience)
  static cleanName(value: string | undefined) {
    const name = String(value ?? '').trim();
    if (!name) {
      throw new AdsProviderError('The name can not be empty', 'INVALID');
    }
    return name;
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
        'Please allow Postiz to access your ad accounts and try again',
        'PERMISSION'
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

    // the ad sets say what each campaign optimizes for, its results
    const [campaigns, adSets, insights] = await Promise.all([
      this.paginate(
        `/${path}/campaigns`,
        { fields: MetaAdsProvider.levelFields.CAMPAIGN, limit: '200' },
        accessToken
      ),
      this.paginate(
        `/${path}/adsets`,
        {
          fields: 'campaign_id,optimization_goal,promoted_object',
          limit: '200',
        },
        accessToken
      ),
      this.paginate(
        `/${path}/insights`,
        {
          level: 'campaign',
          fields: ['campaign_id', ...MetaAdsProvider.metricFields].join(','),
          ...MetaAdsProvider.insightsParams(range),
          limit: '500',
        },
        accessToken
      ),
    ]);

    const byCampaign = new Map<string, any[]>();
    for (const adSet of adSets) {
      byCampaign.set(adSet.campaign_id, [
        ...(byCampaign.get(adSet.campaign_id) || []),
        adSet,
      ]);
    }
    const rows = new Map(insights.map((row: any) => [row.campaign_id, row]));

    return campaigns.map((campaign: any) => {
      const sets = byCampaign.get(campaign.id) || [];
      const row = rows.get(campaign.id);
      return {
        id: campaign.id,
        name: campaign.name,
        status: MetaAdsProvider.status(campaign),
        platformStatus: campaign.effective_status || campaign.status,
        delivery: MetaAdsProvider.delivery(campaign),
        objective: MetaAdsProvider.objective(campaign.objective),
        goal: MetaAdsProvider.goalOf(campaign.objective, sets),
        dailyBudget: MetaAdsProvider.money(
          campaign.daily_budget,
          account.currency
        ),
        lifetimeBudget: MetaAdsProvider.money(
          campaign.lifetime_budget,
          account.currency
        ),
        startTime: MetaAdsProvider.iso(campaign.start_time),
        stopTime: MetaAdsProvider.iso(campaign.stop_time),
        createdAt: MetaAdsProvider.iso(campaign.created_time),
        metrics: row
          ? MetaAdsProvider.metrics(
              row,
              MetaAdsProvider.campaignResult(campaign.objective, sets)
            )
          : undefined,
      };
    });
  }

  // the ad account (no results: it mixes result types), or one campaign, ad
  // set or ad (with its results), optionally split by a breakdown
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    if (!!options.level !== !!options.entityId) {
      throw new AdsProviderError(
        'Choose both the level and the campaign, ad set or ad to read',
        'INVALID'
      );
    }
    const breakdown = options.breakdown;
    if (breakdown && !MetaAdsProvider.breakdowns[breakdown]) {
      throw new AdsProviderError(
        'Meta can not split the results this way',
        'INVALID'
      );
    }

    // Meta keeps 37 months: an older start is read from the first day it
    // has, and the days really covered are returned with the numbers
    const earliest = dayjs
      .utc()
      .subtract(MetaAdsProvider.maxDaysBack, 'day')
      .format('YYYY-MM-DD');
    if (range.to < earliest) {
      throw new AdsProviderError(
        'Meta keeps the results of the last 37 months',
        'INVALID'
      );
    }
    const dates =
      range.from < earliest ? { from: earliest, to: range.to } : range;

    let target = `/${path}/insights`;
    let result: ReturnType<typeof MetaAdsProvider.resultOf>;
    if (options.level && options.entityId) {
      // only one of this ad account's (read checks it)
      const row = await this.read(
        accessToken,
        account,
        options.level,
        options.entityId
      );
      target = `/${row.id}/insights`;
      result =
        options.level === 'CAMPAIGN'
          ? MetaAdsProvider.campaignResult(
              row.objective,
              await this.paginate(
                `/${row.id}/adsets`,
                { fields: 'optimization_goal,promoted_object', limit: '200' },
                accessToken
              )
            )
          : MetaAdsProvider.rowResult(options.level, row);
    }

    const params = {
      fields: MetaAdsProvider.metricFields.join(','),
      ...MetaAdsProvider.insightsParams(dates),
    };

    // reach can't be added up per day, the totals are their own request
    const [totals, daily, split] = await Promise.all([
      this.paginate(target, params, accessToken),
      this.paginate(
        target,
        { ...params, time_increment: '1', limit: '500' },
        accessToken
      ),
      breakdown
        ? this.paginate(
            target,
            {
              ...params,
              breakdowns: MetaAdsProvider.breakdowns[breakdown].join(','),
              limit: '500',
            },
            accessToken
          )
        : Promise.resolve([] as any[]),
    ]);

    return {
      currency: account.currency,
      totals: MetaAdsProvider.metrics(totals[0], result),
      daily: daily.map((row: any) => ({
        date: row.date_start,
        ...MetaAdsProvider.metrics(row, result),
      })),
      ...(dates !== range ? { coverage: dates } : {}),
      ...(breakdown
        ? {
            breakdown: {
              by: breakdown,
              rows: split
                .map((row: any) => ({
                  key: MetaAdsProvider.breakdowns[breakdown]
                    .map((field) => String(row[field] ?? ''))
                    .join(':'),
                  label: MetaAdsProvider.breakdownLabel(breakdown, row),
                  ...MetaAdsProvider.metrics(row, result),
                }))
                .sort((a: AdsMetrics, b: AdsMetrics) => b.spend - a.spend),
            },
          }
        : {}),
    };
  }

  capabilities(): AdsCapabilities {
    const actions: AdsActionType[] = [
      'LINK_CLICK',
      'LANDING_PAGE_VIEW',
      'VIDEO_VIEW',
      'ENGAGEMENT',
      'LEAD',
      'PURCHASE',
      'ADD_TO_CART',
      'CHECKOUT',
      'REGISTRATION',
      'APP_INSTALL',
      'CONVERSION',
    ];
    return {
      levels: { CAMPAIGN: 'Campaign', ADSET: 'Ad set', AD: 'Ad' },
      budgetLevel: 'CAMPAIGN',
      goals: [
        'AWARENESS',
        'TRAFFIC',
        'ENGAGEMENT',
        'VIDEO_VIEWS',
        'LEADS',
        'SALES',
      ],
      // an Instagram post takes a link and a button (call_to_action on
      // source_instagram_media_id), a Facebook post keeps its own; an
      // existing post can't carry a lead form or a pixel event, so LEADS and
      // SALES are new ads only
      // https://developers.facebook.com/documentation/ads-commerce/instagram/ads-api/guides/use-posts-as-ads
      boost: {
        sources: ['facebook_post', 'instagram_media'],
        goals: ['ENGAGEMENT', 'AWARENESS', 'TRAFFIC'],
        link: true,
      },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      // more than one is a carousel (child_attachments, 2 to 10 cards)
      media: {
        required: true,
        types: ['image', 'video'],
        max: MetaAdsProvider.maxCards,
      },
      metrics: {
        actions,
        attribution: MetaAdsProvider.attribution,
        entityResults: true,
        breakdowns: Object.keys(MetaAdsProvider.breakdowns) as AdsBreakdown[],
        maxDaysBack: MetaAdsProvider.maxDaysBack,
      },
      conversions: { leadForms: true, events: true },
      // a campaign's stop_time, an ad set's end_time and targeting; an ad
      // has no schedule or audience of its own
      edit: {
        CAMPAIGN: { name: true, endTime: true, excludeLocations: false },
        ADSET: { name: true, endTime: true, excludeLocations: true },
        AD: { name: true, endTime: false, excludeLocations: false },
      },
      duplicate: true,
      listWithoutParent: true,
      // Meta's learning phase ends after about 50 results in the 7 days
      // after a significant edit (budget, audience, creative), and Meta
      // advises against editing during it; holding a second edit of the same
      // thing for 3 days keeps a person in the loop without freezing it for
      // the whole week
      // https://www.facebook.com/business/help/112167992830700
      editCooldownHours: 72,
      history: true,
      previews: MetaAdsProvider.previewFormats,
      reachEstimate: true,
      // lookalikes: since v27.0 Meta refuses a country in lookalike_spec (the
      // ad set's locations decide where it delivers), and a lookalike here
      // is asked for in one country, so none is made until that changes
      // https://developers.facebook.com/documentation/ads-commerce/marketing-api/audiences/guides/lookalike-audiences
      audiences: { read: true, lookalike: false },
      adLibrary: true,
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
        excludeLocations: true,
        age: true,
        ageRange: { min: 18, max: 65 },
        genders: true,
        interests: true,
        audiences: true,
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
        'A boosted Facebook post keeps its own link and button (a traffic boost needs a post with a link); a boosted Instagram post can get a link and a button.',
        'Leads campaigns use a lead form of the Page, or a website event of a pixel; sales campaigns use a website event of a pixel.',
        'Ads about social issues, elections or politics need an authorized ad account and a "Paid for by" disclaimer set up in Meta.',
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
    const path = MetaAdsProvider.accountPath(account.externalId);
    // a parent has to be one of this ad account's; without one, every ad set
    // or ad of the ad account
    if (parentId !== undefined) {
      await this.read(
        accessToken,
        account,
        level === 'ADSET' ? 'CAMPAIGN' : 'ADSET',
        parentId
      );
    }
    const parent = parentId ?? path;

    const edge = level === 'ADSET' ? 'adsets' : 'ads';
    const [rows, insights] = await Promise.all([
      this.paginate(
        `/${parent}/${edge}`,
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
        `/${parent}/insights`,
        {
          level: level === 'ADSET' ? 'adset' : 'ad',
          fields: [
            level === 'ADSET' ? 'adset_id' : 'ad_id',
            ...MetaAdsProvider.metricFields,
          ].join(','),
          ...MetaAdsProvider.insightsParams(range),
          limit: '500',
        },
        accessToken
      ),
    ]);

    const metrics = new Map(
      insights.map((row: any) => [
        level === 'ADSET' ? row.adset_id : row.ad_id,
        row,
      ])
    );

    return rows.map((row: any) => {
      const insight = metrics.get(row.id);
      return MetaAdsProvider.entityFrom(
        level,
        row,
        account.currency,
        insight
          ? MetaAdsProvider.metrics(
              insight,
              MetaAdsProvider.rowResult(level, row)
            )
          : undefined
      );
    });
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
        ...MetaAdsProvider.insightsParams(range),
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
          MetaAdsProvider.metrics(
            row,
            MetaAdsProvider.rowResult('AD', ads[row.ad_id])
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
    return MetaAdsProvider.entityFrom(
      level,
      await this.read(accessToken, account, level, id),
      account.currency
    );
  }

  // a campaign, ad set or ad as Graph returns it, only one of this ad
  // account's
  private async read(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    if (!/^\d+$/.test(String(id || ''))) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }

    const row = await this.request(
      `/${id}`,
      { fields: MetaAdsProvider.levelFields[level] },
      accessToken
    );

    // the login may reach other ad accounts, a change only ever touches the
    // one it was made for
    if (String(row.account_id) !== account.externalId) {
      throw new AdsProviderError(
        'This is not part of the ad account',
        'INVALID'
      );
    }

    return row;
  }

  async updateEntity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    change: AdsEntityChange
  ) {
    const row = await this.read(accessToken, account, level, id);
    const editable = this.capabilities().edit[level];
    const label = this.capabilities().levels[level].toLowerCase();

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

    if (change.name !== undefined) {
      params.name = MetaAdsProvider.cleanName(change.name);
    }

    if (change.endTime !== undefined) {
      if (!editable.endTime) {
        throw new AdsProviderError(
          `An ${label} has no end date of its own on Meta`,
          'INVALID'
        );
      }
      if (change.endTime === null) {
        if (level === 'CAMPAIGN') {
          // Meta documents no way to take a campaign's stop_time off
          throw new AdsProviderError(
            'The end date of a campaign can not be removed on Meta, set a later one instead',
            'INVALID'
          );
        }
        // end_time=0 runs a daily-budget ad set without an end (Ad Set
        // copies, end_time); a lifetime budget needs an end
        const campaign = await this.read(
          accessToken,
          account,
          'CAMPAIGN',
          row.campaign_id
        );
        if (
          Number(row.lifetime_budget) > 0 ||
          Number(campaign.lifetime_budget) > 0
        ) {
          throw new AdsProviderError(
            'A lifetime budget needs an end date',
            'INVALID'
          );
        }
        params.end_time = '0';
      } else {
        if (!Number.isFinite(Date.parse(change.endTime))) {
          throw new AdsProviderError('Invalid end date', 'INVALID');
        }
        params[level === 'CAMPAIGN' ? 'stop_time' : 'end_time'] =
          change.endTime;
      }
    }

    if (change.excludeLocations !== undefined) {
      if (!editable.excludeLocations) {
        throw new AdsProviderError(
          `Locations are left out on the ad set on Meta, not on the ${label}`,
          'INVALID'
        );
      }
      if (!change.excludeLocations.length) {
        throw new AdsProviderError(
          'Choose the locations to leave out',
          'INVALID'
        );
      }
      // targeting is written whole: the ad set's own, with the new
      // locations added to what it already leaves out
      const current = await this.request(
        `/${id}`,
        { fields: 'targeting' },
        accessToken
      );
      const targeting = current?.targeting || {};
      params.targeting = JSON.stringify({
        ...targeting,
        excluded_geo_locations: MetaAdsProvider.geo(
          change.excludeLocations,
          targeting.excluded_geo_locations || {}
        ),
      });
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
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    if (type === 'audience') {
      // the saved audiences that can be used in an ad now, an empty query
      // lists them all
      const q = String(query || '')
        .trim()
        .toLowerCase();
      return (await this.audiences(accessToken, account))
        .filter((a) => a.ready && (!q || a.name.toLowerCase().includes(q)))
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
      throw new AdsProviderError(
        'This goal is not available for a boost',
        'INVALID'
      );
    }
    const link = MetaAdsProvider.link(spec.link);

    let creative: Record<string, any>;
    if (spec.source.type === 'facebook_post') {
      // object_story_id runs the post as it is, its link and button included
      if (link || spec.callToAction) {
        throw new AdsProviderError(
          'A boosted Facebook post keeps its own link and button, boost it without them',
          'INVALID'
        );
      }
      // a Page post id is {pageId}_{postId}
      creative = {
        object_story_id: spec.source.id.includes('_')
          ? spec.source.id
          : `${spec.source.accountId}_${spec.source.id}`,
      };
    } else if (spec.source.type === 'instagram_media') {
      // the link of a boosted Instagram post is shown on its button
      // https://developers.facebook.com/documentation/ads-commerce/instagram/ads-api/guides/use-posts-as-ads
      if (!!link !== !!spec.callToAction) {
        throw new AdsProviderError(
          'A boosted Instagram post shows its link on a button: choose both, or neither',
          'INVALID'
        );
      }
      if (spec.goal === 'TRAFFIC' && !link) {
        throw new AdsProviderError(
          'A traffic boost of an Instagram post needs a link and a button',
          'INVALID'
        );
      }
      // the Instagram account runs ads through the Page it is connected to
      const identity = (await this.identities(accessToken, account)).find(
        (i) =>
          i.type === 'instagram' && i.id.split(':')[2] === spec.source.accountId
      );
      if (!identity) {
        throw new AdsProviderError(
          'This Instagram account is not connected to a Facebook Page the ad account can promote',
          'INVALID'
        );
      }
      creative = {
        object_id: identity.id.split(':')[1],
        instagram_user_id: spec.source.accountId,
        source_instagram_media_id: spec.source.id,
        ...(link
          ? { call_to_action: { type: spec.callToAction, value: { link } } }
          : {}),
      };
    } else {
      throw new AdsProviderError(
        'This post can not be boosted on Meta',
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
      placement: MetaAdsProvider.placements[spec.source.type],
      // a boost counts its goal's own result, conversionSetup refuses a form
      // or an event
      setup: await this.conversionSetup(
        accessToken,
        account,
        spec.goal,
        spec.conversion
      ),
      creative: async () => creative,
    });
  }

  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    if (!MetaAdsProvider.goals[spec.goal]) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }

    const { type, pageId, instagramId } = MetaAdsProvider.identity(
      spec.creative.identityId
    );
    const setup = await this.conversionSetup(
      accessToken,
      account,
      spec.goal,
      spec.conversion,
      pageId
    );
    // refused before anything is created
    MetaAdsProvider.checkCreative(spec.creative, setup);

    return this.createTree(accessToken, account, {
      name: spec.name,
      goal: spec.goal,
      budget: spec.budget,
      schedule: spec.schedule,
      targeting: spec.targeting,
      declarations: spec.declarations,
      placement: MetaAdsProvider.placements[type],
      setup,
      creative: () =>
        this.storySpec(
          accessToken,
          account,
          spec.creative,
          pageId,
          instagramId,
          setup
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

    // only an ad set of this ad account (read checks it)
    const adSet = await this.read(accessToken, account, 'ADSET', spec.adSetId);
    if (MetaAdsProvider.status(adSet) === 'ARCHIVED') {
      throw new AdsProviderError('This ad set is archived', 'INVALID');
    }
    // an ad of a lead form ad set opens a form, and a new ad here has none
    if (['LEAD_GENERATION', 'QUALITY_LEAD'].includes(adSet.optimization_goal)) {
      throw new AdsProviderError(
        'An ad in a lead form ad set needs its lead form: create a new leads campaign instead',
        'INVALID'
      );
    }
    const setup = {
      website: adSet.optimization_goal === 'OFFSITE_CONVERSIONS',
    };
    MetaAdsProvider.checkCreative(spec.creative, setup);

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
        instagramId,
        setup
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

  // what the ad set of a goal optimizes for. LEADS: a lead form of the Page
  // (ON_AD) or a website event; SALES: a website event; the other goals
  // count their own result and take neither.
  private async conversionSetup(
    accessToken: string,
    account: AdsAccountReference,
    goalId: AdsGoal,
    conversion?: AdsConversionSpec,
    pageId?: string
  ): Promise<{
    optimization: string;
    destination?: string;
    promotedObject?: Record<string, string>;
    leadFormId?: string;
    website: boolean;
  }> {
    const goal = MetaAdsProvider.goals[goalId];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    const { eventId, leadFormId } = conversion || {};

    if (goalId !== 'LEADS' && goalId !== 'SALES') {
      if (eventId || leadFormId) {
        throw new AdsProviderError(
          'Only leads and sales campaigns take a lead form or a website event',
          'INVALID'
        );
      }
      return {
        optimization: goal.optimization,
        destination: goal.destination,
        website: false,
      };
    }

    if (eventId && leadFormId) {
      throw new AdsProviderError(
        'Choose a lead form or a website event, not both',
        'INVALID'
      );
    }

    if (leadFormId) {
      if (goalId !== 'LEADS') {
        throw new AdsProviderError(
          'A lead form counts leads, a sales campaign needs a website event',
          'INVALID'
        );
      }
      if (!/^\d+$/.test(leadFormId)) {
        throw new AdsProviderError('Invalid lead form', 'INVALID');
      }
      if (!pageId) {
        throw new AdsProviderError(
          'Choose the Page the lead form belongs to',
          'INVALID'
        );
      }
      return {
        optimization: goal.optimization,
        destination: goal.destination,
        promotedObject: { page_id: pageId },
        leadFormId,
        website: false,
      };
    }

    if (!eventId) {
      throw new AdsProviderError(
        goalId === 'LEADS'
          ? 'Choose a lead form or a website event that counts a lead'
          : 'Choose the website event that counts a sale',
        'INVALID'
      );
    }

    // a website event: the ad sends people to the website, the pixel counts
    return {
      optimization: 'OFFSITE_CONVERSIONS',
      destination: 'WEBSITE',
      promotedObject: await this.promotedEvent(accessToken, account, eventId),
      website: true,
    };
  }

  // an event of conversionEvents(): pixel:<pixelId>:<custom_event_type> or
  // custom:<customConversionId>, as the ad set's promoted_object
  private async promotedEvent(
    accessToken: string,
    account: AdsAccountReference,
    eventId: string
  ): Promise<Record<string, string>> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const [kind, id, event] = String(eventId).split(':');

    if (
      kind === 'pixel' &&
      /^\d+$/.test(id || '') &&
      MetaAdsProvider.pixelEvents[event]
    ) {
      // the pixels the ad account can use, its own and shared ones
      const pixels = await this.paginate(
        `/${path}/adspixels`,
        { fields: 'id', limit: '100' },
        accessToken
      );
      if (!pixels.some((pixel: any) => pixel.id === id)) {
        throw new AdsProviderError(
          'This pixel is not part of the ad account',
          'INVALID'
        );
      }
      return { pixel_id: id, custom_event_type: event };
    }

    if (kind === 'custom' && /^\d+$/.test(id || '')) {
      const custom = (
        await this.paginate(
          `/${path}/customconversions`,
          { fields: 'id,custom_event_type,pixel{id}', limit: '200' },
          accessToken
        )
      ).find((row: any) => row.id === id);
      if (!custom?.pixel?.id) {
        throw new AdsProviderError(
          'This custom conversion is not part of the ad account',
          'INVALID'
        );
      }
      return {
        pixel_id: custom.pixel.id,
        custom_conversion_id: id,
        custom_event_type: custom.custom_event_type || 'OTHER',
      };
    }

    throw new AdsProviderError('Invalid website event', 'INVALID');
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
      setup: {
        optimization: string;
        destination?: string;
        promotedObject?: Record<string, string>;
      };
      creative: () => Promise<Record<string, any>>;
    }
  ): Promise<AdsCreated> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const goal = MetaAdsProvider.goals[tree.goal]!;
    const created: AdsCreated['entities'] = [];

    if (tree.budget.type === 'LIFETIME' && !tree.schedule.endTime) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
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
          optimization_goal: tree.setup.optimization,
          billing_event: 'IMPRESSIONS',
          ...(tree.setup.destination
            ? { destination_type: tree.setup.destination }
            : {}),
          ...(tree.setup.promotedObject
            ? { promoted_object: JSON.stringify(tree.setup.promotedObject) }
            : {}),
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

  // what a new ad's content has to be, checked before anything is uploaded
  // or created: up to 10 pictures or videos (more than one is a carousel), a
  // lead form ad opens its form (no link, a button), a website conversion
  // needs the website's link
  static checkCreative(
    creative: AdsCreativeSpec,
    setup: { leadFormId?: string; website?: boolean }
  ) {
    const media = creative.media || [];
    if (!media.length) {
      throw new AdsProviderError(
        'Add an image or a video to the ad',
        'INVALID'
      );
    }
    if (media.length > MetaAdsProvider.maxCards) {
      throw new AdsProviderError(
        `A carousel on Meta has up to ${MetaAdsProvider.maxCards} cards`,
        'INVALID'
      );
    }
    MetaAdsProvider.link(creative.link);
    for (const item of media) {
      MetaAdsProvider.link(item.link);
    }

    // one picture: its own headline and link are the ad's
    if (media.length === 1) {
      const [item] = media;
      if (item.link && creative.link && item.link !== creative.link) {
        throw new AdsProviderError(
          'The ad has two different links, keep one',
          'INVALID'
        );
      }
      if (
        item.headline &&
        creative.headline &&
        item.headline !== creative.headline
      ) {
        throw new AdsProviderError(
          'The ad has two different headlines, keep one',
          'INVALID'
        );
      }
    }

    if (setup.leadFormId) {
      if (creative.link || media.some((item) => item.link)) {
        throw new AdsProviderError(
          'A lead form ad opens its form, it takes no link',
          'INVALID'
        );
      }
      if (!creative.callToAction) {
        throw new AdsProviderError(
          'Choose the button that opens the lead form',
          'INVALID'
        );
      }
    }

    if (
      setup.website &&
      !creative.link &&
      !(media.length === 1 && media[0].link)
    ) {
      throw new AdsProviderError(
        'This ad needs a link to the website the event is counted on',
        'INVALID'
      );
    }
  }

  // the creative of an ad made from new content: an image, a video, or a
  // carousel of them, posted only as an ad (it never appears on the Page)
  private async storySpec(
    accessToken: string,
    account: AdsAccountReference,
    creative: AdsCreativeSpec,
    pageId: string,
    instagramId?: string,
    setup: { leadFormId?: string; website?: boolean } = {}
  ) {
    MetaAdsProvider.checkCreative(creative, setup);

    const path = MetaAdsProvider.accountPath(account.externalId);
    const media = creative.media;
    const single = media.length === 1 ? media[0] : undefined;
    const headline = creative.headline || single?.headline;
    // a link ad needs a link, without one it opens the Page; a lead form
    // ad's link can only be fb.me
    const link = setup.leadFormId
      ? MetaAdsProvider.leadFormLink
      : creative.link || single?.link || `https://www.facebook.com/${pageId}`;
    const button = (to: string) =>
      creative.callToAction
        ? {
            type: creative.callToAction,
            value: setup.leadFormId
              ? { lead_gen_form_id: setup.leadFormId, link: to }
              : { link: to },
          }
        : undefined;
    const callToAction = button(link);

    const base = {
      page_id: pageId,
      ...(instagramId ? { instagram_user_id: instagramId } : {}),
    };

    if (media.length > 1) {
      // every card has its picture (a video card its video and a frame of
      // it), headline and link; the ad's own headline and link are used for
      // the cards that have none
      const cards = await Promise.all(
        media.map(async (item) => {
          const to = setup.leadFormId
            ? MetaAdsProvider.leadFormLink
            : item.link || link;
          const name = item.headline || creative.headline;
          const cardButton = button(to);
          return {
            link: to,
            ...(name ? { name } : {}),
            ...(creative.description
              ? { description: creative.description }
              : {}),
            ...(await this.mediaAsset(
              accessToken,
              path,
              item,
              name || 'Postiz'
            )),
            ...(cardButton ? { call_to_action: cardButton } : {}),
          };
        })
      );
      return {
        object_story_spec: {
          ...base,
          link_data: {
            link,
            message: creative.text,
            child_attachments: cards,
            // the cards are shown in the order chosen, Meta doesn't reorder
            // them by performance
            multi_share_optimized: false,
            ...(callToAction ? { call_to_action: callToAction } : {}),
          },
        },
      };
    }

    const item = media[0];
    if (item.type === 'video') {
      const asset = await this.mediaAsset(
        accessToken,
        path,
        item,
        headline || 'Postiz'
      );
      return {
        object_story_spec: {
          ...base,
          video_data: {
            video_id: asset.video_id,
            message: creative.text,
            ...(headline ? { title: headline } : {}),
            image_url: asset.picture,
            ...(callToAction ? { call_to_action: callToAction } : {}),
          },
        },
      };
    }

    const hash = await this.uploadImage(path, item.url, accessToken);
    return {
      object_story_spec: {
        ...base,
        link_data: {
          link,
          message: creative.text,
          image_hash: hash,
          ...(headline ? { name: headline } : {}),
          ...(creative.description
            ? { description: creative.description }
            : {}),
          ...(callToAction ? { call_to_action: callToAction } : {}),
        },
      },
    };
  }

  // a picture or a video of an ad, uploaded to the ad account: an image is
  // used by its hash, a video by its id with a frame of it (its thumbnail,
  // or the one Meta prefers)
  private async mediaAsset(
    accessToken: string,
    path: string,
    item: AdsCreativeMedia,
    name: string
  ): Promise<{ image_hash?: string; video_id?: string; picture?: string }> {
    if (item.type !== 'video') {
      return {
        image_hash: await this.uploadImage(path, item.url, accessToken),
      };
    }
    const video = await this.request(
      `/${path}/advideos`,
      { file_url: item.url, name },
      accessToken,
      'POST'
    );
    await this.waitForVideo(video.id, accessToken);
    return {
      video_id: video.id,
      picture:
        item.thumbnail || (await this.videoThumbnail(video.id, accessToken)),
    };
  }

  // Meta's copies edge: a PAUSED copy next to the original, a campaign or an
  // ad set with what is under it (deep_copy)
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-campaign-group/copies
  async duplicate(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string,
    spec: AdsDuplicateSpec
  ): Promise<AdsCreated> {
    const name = MetaAdsProvider.cleanName(spec?.name);
    await this.read(accessToken, account, level, id);

    if (level !== 'AD') {
      // a copy made in one call takes up to 3 ads
      const ads = await this.request(
        `/${id}/ads`,
        { fields: 'id', limit: '4' },
        accessToken
      );
      if ((ads?.data || []).length > 3) {
        throw new AdsProviderError(
          `Meta copies a ${this.capabilities().levels[
            level
          ].toLowerCase()} with up to 3 ads at once, copy its ${
            level === 'CAMPAIGN' ? 'ad sets' : 'ads'
          } one by one`,
          'INVALID'
        );
      }
    }

    const copy = await this.request(
      `/${id}/copies`,
      {
        ...(level !== 'AD' ? { deep_copy: 'true' } : {}),
        status_option: 'PAUSED',
      },
      accessToken,
      'POST'
    );
    const copiedId: string | undefined =
      copy?.copied_campaign_id || copy?.copied_adset_id || copy?.copied_ad_id;
    if (!copiedId) {
      throw new AdsProviderError('Meta did not return the copy');
    }

    const levels: Record<string, AdsLevel> = {
      campaign: 'CAMPAIGN',
      ad_set: 'ADSET',
      ad: 'AD',
    };
    const entities: AdsCreated['entities'] = [{ level, id: String(copiedId) }];
    for (const object of copy.ad_object_ids || []) {
      const copied = levels[object?.ad_object_type];
      const copiedObject = String(object?.copied_id || '');
      if (
        copied &&
        copiedObject &&
        !entities.some((e) => e.id === copiedObject)
      ) {
        entities.push({ level: copied, id: copiedObject });
      }
    }

    // Meta names the copy "<name> - Copy", it is given its own name next; a
    // copy that can't be renamed is removed again
    try {
      await this.request(`/${copiedId}`, { name }, accessToken, 'POST');
    } catch (err) {
      await this.request(
        `/${copiedId}`,
        { status: 'DELETED' },
        accessToken,
        'POST'
      ).catch(() => undefined);
      throw err;
    }

    const order: AdsLevel[] = ['CAMPAIGN', 'ADSET', 'AD'];
    return {
      entities: entities.sort(
        (a, b) => order.indexOf(a.level) - order.indexOf(b.level)
      ),
    };
  }

  // the campaign (with its ad sets and ads) or the ad a create made, by its
  // exact name, created since `since`; the newest when there are more
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const from = Date.parse(since);
    if (!Number.isFinite(from)) {
      throw new AdsProviderError('Invalid date', 'INVALID');
    }

    // filtered by name on Meta, the exact name and the time checked here
    const rows = await this.paginate(
      `/${path}/${level === 'CAMPAIGN' ? 'campaigns' : 'ads'}`,
      {
        fields: 'id,name,created_time',
        filtering: JSON.stringify([
          { field: 'name', operator: 'CONTAIN', value: name },
        ]),
        limit: '200',
      },
      accessToken
    );
    const found = rows
      .map((row: any) => ({
        id: String(row.id),
        name: row.name,
        created: Date.parse(MetaAdsProvider.iso(row.created_time) || ''),
      }))
      .filter((row) => row.name === name && row.created >= from)
      .sort((a, b) => b.created - a.created)[0];
    if (!found) {
      return null;
    }
    if (level === 'AD') {
      return { entities: [{ level: 'AD', id: found.id }] };
    }

    const [adSets, ads] = await Promise.all([
      this.paginate(
        `/${found.id}/adsets`,
        { fields: 'id', limit: '200' },
        accessToken
      ),
      this.paginate(
        `/${found.id}/ads`,
        { fields: 'id', limit: '200' },
        accessToken
      ),
    ]);
    return {
      entities: [
        { level: 'CAMPAIGN', id: found.id },
        ...adSets.map((row: any) => ({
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

  // the ad account's activity log: what changed on campaigns, ad sets and
  // ads, by whom (billing and account events are left out)
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-activity
  async history(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsHistoryEvent[]> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const since = MetaAdsProvider.instant(range.from, account.timezoneName);
    const until = MetaAdsProvider.instant(range.to, account.timezoneName, true);

    const rows = await this.paginate(
      `/${path}/activities`,
      {
        fields:
          'event_time,event_type,translated_event_type,object_id,object_name,actor_name,application_name,extra_data',
        since: String(since),
        until: String(until),
        limit: '100',
      },
      accessToken
    );

    const events: AdsHistoryEvent[] = [];
    for (const row of rows) {
      const level = MetaAdsProvider.historyLevel(row.event_type);
      const time = MetaAdsProvider.iso(row.event_time);
      const seconds = Date.parse(time || '') / 1000;
      if (
        !level ||
        !time ||
        !row.object_id ||
        seconds < since ||
        seconds > until
      ) {
        continue;
      }
      events.push({
        time,
        level,
        entityId: String(row.object_id),
        ...(row.object_name ? { entityName: row.object_name } : {}),
        event:
          row.translated_event_type ||
          MetaAdsProvider.objective(String(row.event_type)) ||
          'Changed',
        ...MetaAdsProvider.historyChange(row, account.currency),
        ...(row.actor_name || row.application_name
          ? { actor: row.actor_name || row.application_name }
          : {}),
      });
    }

    return events.sort((a, b) => b.time.localeCompare(a.time));
  }

  // the level an activity is about, from its event_type (create_campaign_group,
  // update_ad_set_budget, update_ad_run_status...)
  static historyLevel(eventType: string): AdsLevel | undefined {
    const type = String(eventType || '');
    if (/ad_set|adset/.test(type)) {
      return 'ADSET';
    }
    if (/campaign/.test(type)) {
      return 'CAMPAIGN';
    }
    if (
      /^(create_ad$|update_ad_|edit_and_update_ad_creative|ad_review_|update_adgroup_)/.test(
        type
      )
    ) {
      return 'AD';
    }
    return undefined;
  }

  // extra_data is a JSON string Meta documents no shape for: its old and new
  // values are kept when they are plain words or numbers, amounts of money
  // (budgets, bids, spend caps) are in the currency's smallest unit like
  // every amount of the Marketing API
  static historyChange(
    row: any,
    currency: string
  ): { from?: string; to?: string } {
    let data: any;
    try {
      data = JSON.parse(row?.extra_data || '{}');
    } catch (err) {
      return {};
    }
    const money = /budget|bid|spend_cap/.test(String(row?.event_type || ''));
    const plain = (value: any): string | undefined => {
      if (typeof value === 'number' || /^\d+$/.test(String(value ?? ''))) {
        if (money) {
          const amount = MetaAdsProvider.money(String(value), currency);
          return amount ? `${amount.amount} ${currency}` : undefined;
        }
        return String(value);
      }
      return typeof value === 'string' && value ? value : undefined;
    };
    const from = plain(data?.old_value);
    const to = plain(data?.new_value);
    return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  }

  // Meta's own drawing of an ad in one placement: an existing ad, or a new
  // one from its creative (its media are uploaded to the ad account like for
  // a new ad). The iframe is valid for 24 hours.
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account/generatepreviews
  async preview(
    accessToken: string,
    account: AdsAccountReference,
    request: { adId?: string; creative?: AdsCreativeSpec; placement: string }
  ): Promise<AdsPreview> {
    if (
      !MetaAdsProvider.previewFormats.some((f) => f.id === request.placement)
    ) {
      throw new AdsProviderError(
        'Meta can not draw a preview for this placement',
        'INVALID'
      );
    }
    if (!!request.adId === !!request.creative) {
      throw new AdsProviderError(
        'Choose an ad, or the content of a new one, to preview',
        'INVALID'
      );
    }

    let response: any;
    if (request.adId) {
      await this.read(accessToken, account, 'AD', request.adId);
      response = await this.request(
        `/${request.adId}/previews`,
        { ad_format: request.placement },
        accessToken
      );
    } else {
      const { pageId, instagramId } = MetaAdsProvider.identity(
        request.creative!.identityId
      );
      const creative = await this.storySpec(
        accessToken,
        account,
        request.creative!,
        pageId,
        instagramId
      );
      response = await this.request(
        `/${MetaAdsProvider.accountPath(account.externalId)}/generatepreviews`,
        { ad_format: request.placement, creative: JSON.stringify(creative) },
        accessToken
      );
    }

    // Meta sends an iframe of its preview page (read here, never run)
    const frame = new JSDOM(
      response?.data?.[0]?.body || ''
    ).window.document.querySelector('iframe');
    const url = frame?.getAttribute('src');
    if (!url) {
      throw new AdsProviderError(
        'Meta did not draw a preview for this placement'
      );
    }
    return { url, height: Number(frame?.getAttribute('height')) || undefined };
  }

  // the people the targeting could reach in a month, as Meta's range.
  // Meta's daily curve gives one number per spend rather than a range, and
  // documents no unit for its spend, so no daily results are given.
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/audiences/reference/estimated-daily-results
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    const goal = MetaAdsProvider.goals[request.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    const response = await this.request(
      `/${MetaAdsProvider.accountPath(account.externalId)}/delivery_estimate`,
      {
        // the size of the audience doesn't depend on what it is optimized
        // for; leads and sales would need their form or pixel to be
        // estimated with their own optimization
        optimization_goal: ['LEADS', 'SALES'].includes(request.goal)
          ? 'REACH'
          : goal.optimization,
        targeting_spec: MetaAdsProvider.targetingSpec(request.targeting),
      },
      accessToken
    );
    const estimate = response?.data?.[0] || {};
    // -1: Meta has no estimate (a new lookalike without a country)
    const bound = (value: any) =>
      Number(value) > 0 ? Number(value) : undefined;
    return {
      min: bound(estimate.estimate_mau_lower_bound),
      max: bound(estimate.estimate_mau_upper_bound),
    };
  }

  // the custom audiences of the ad account (customer lists, website
  // visitors, engagement, lookalikes)
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/custom-audience
  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    const rows = await this.paginate(
      `/${MetaAdsProvider.accountPath(account.externalId)}/customaudiences`,
      {
        fields:
          'id,name,subtype,approximate_count_lower_bound,operation_status,delivery_status',
        limit: '200',
      },
      accessToken
    );
    return rows.map((row: any) => {
      const delivery = Number(row.delivery_status?.code);
      const operation = Number(row.operation_status?.code);
      // -1 for lookalikes made without a country
      const size = Number(row.approximate_count_lower_bound);
      return {
        id: String(row.id),
        name: row.name || String(row.id),
        type:
          MetaAdsProvider.audienceTypes[row.subtype] ||
          String(row.subtype || 'custom').toLowerCase(),
        ...(size > 0 ? { size } : {}),
        // delivery_status 200 is usable in ads; without one, operation_status
        // 200 (normal) or 441 (still filling, ads can already use it)
        ready: delivery ? delivery === 200 : [200, 441].includes(operation),
      };
    });
  }

  // Since v27.0 lookalike_spec takes no country (the ad set's locations
  // decide where it delivers): a lookalike asked for in one country is
  // refused rather than made for every country. capabilities.audiences
  // .lookalike stays off until the request can come without one.
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/audiences/guides/lookalike-audiences
  async createLookalike(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsLookalikeSpec
  ): Promise<AdsAudience> {
    if (spec.country) {
      throw new AdsProviderError(
        'Meta lookalikes have no country of their own anymore: they reach the locations of the ad set that uses them',
        'INVALID'
      );
    }
    const name = MetaAdsProvider.cleanName(spec.name);
    if (
      !Number.isInteger(spec.percent) ||
      spec.percent < 1 ||
      spec.percent > 10
    ) {
      throw new AdsProviderError(
        'A lookalike is 1% to 10% of the people most like the source',
        'INVALID'
      );
    }
    if (
      !(await this.audiences(accessToken, account)).some(
        (audience) => audience.id === spec.sourceAudienceId
      )
    ) {
      throw new AdsProviderError(
        'The source audience is not part of the ad account',
        'INVALID'
      );
    }

    const created = await this.request(
      `/${MetaAdsProvider.accountPath(account.externalId)}/customaudiences`,
      {
        name,
        subtype: 'LOOKALIKE',
        origin_audience_id: spec.sourceAudienceId,
        lookalike_spec: JSON.stringify({ ratio: spec.percent / 100 }),
      },
      accessToken,
      'POST'
    );
    return { id: String(created.id), name, type: 'lookalike', ready: false };
  }

  // the lead forms of the Pages the ad account can promote
  async leadForms(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsLeadForm[]> {
    return (await this.pageForms(accessToken, account)).flatMap(
      ({ pageId, forms }) =>
        forms.map((form: any) => ({
          id: String(form.id),
          name: form.name || String(form.id),
          status: form.status || '',
          identityId: `page:${pageId}`,
          ...(form.leads_count !== undefined &&
          Number.isFinite(Number(form.leads_count))
            ? { leads: Number(form.leads_count) }
            : {}),
        }))
    );
  }

  // the filled forms of one lead form in the range, read with its Page's
  // token; reading leads needs the leads_retrieval permission
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/guides/lead-ads/retrieving
  async leads(
    accessToken: string,
    account: AdsAccountReference,
    formId: string,
    range: AdsDateRange
  ): Promise<AdsLead[]> {
    if (!/^\d+$/.test(String(formId || ''))) {
      throw new AdsProviderError('Invalid lead form', 'INVALID');
    }
    // only a form of one of the ad account's Pages
    const page = (await this.pageForms(accessToken, account)).find((p) =>
      p.forms.some((form: any) => String(form.id) === formId)
    );
    if (!page) {
      throw new AdsProviderError(
        'This lead form is not one of the ad account Pages',
        'INVALID'
      );
    }

    const since = MetaAdsProvider.instant(range.from, account.timezoneName);
    const until = MetaAdsProvider.instant(range.to, account.timezoneName, true);
    const rows = await this.paginate(
      `/${formId}/leads`,
      {
        fields: 'id,created_time,field_data',
        filtering: JSON.stringify([
          { field: 'time_created', operator: 'GREATER_THAN', value: since - 1 },
          { field: 'time_created', operator: 'LESS_THAN', value: until + 1 },
        ]),
        limit: '100',
      },
      page.token
    );

    const leads: AdsLead[] = [];
    for (const row of rows) {
      const createdAt = MetaAdsProvider.iso(row.created_time);
      const seconds = Date.parse(createdAt || '') / 1000;
      if (!createdAt || seconds < since || seconds > until) {
        continue;
      }
      const lead: AdsLead = { id: String(row.id), createdAt };
      for (const field of row.field_data || []) {
        // a question named like the lead's own keys keeps its answer apart
        const key = ['id', 'createdAt'].includes(field?.name)
          ? `${field.name} (form)`
          : String(field?.name || '');
        if (key) {
          lead[key] = (field.values || []).map(String).join(', ');
        }
      }
      leads.push(lead);
    }
    return leads;
  }

  // the forms of every Page the ad account can promote, each read with the
  // Page's own token (Lead Ads, "Create": forms are read with a Page access
  // token). A Page whose forms the login can't read is left out, unless no
  // Page can be read.
  private async pageForms(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<Array<{ pageId: string; token: string; forms: any[] }>> {
    const pages = (await this.identities(accessToken, account))
      .filter((identity) => identity.type === 'page')
      .map((identity) => identity.id.split(':')[1]);

    const read = await Promise.all(
      pages.map(async (pageId) => {
        try {
          const page = await this.request(
            `/${pageId}`,
            { fields: 'access_token' },
            accessToken
          );
          if (!page?.access_token) {
            throw new AdsProviderError(
              'The login can not manage this Page',
              'PERMISSION'
            );
          }
          const forms = await this.paginate(
            `/${pageId}/leadgen_forms`,
            { fields: 'id,name,status,leads_count', limit: '100' },
            page.access_token
          );
          return { pageId, token: page.access_token as string, forms };
        } catch (err) {
          if (err instanceof AdsTokenError) {
            throw err;
          }
          return err as Error;
        }
      })
    );

    const readable = read.filter(
      (r): r is { pageId: string; token: string; forms: any[] } =>
        !(r instanceof Error)
    );
    if (pages.length && !readable.length) {
      throw read[0];
    }
    return readable;
  }

  // the website events an ad set can optimize for: the standard events of
  // each pixel (active: received in the last 7 days, all the pixel stats
  // keep) and the custom conversions
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ads-pixel/stats
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const path = MetaAdsProvider.accountPath(account.externalId);
    const [pixels, customs] = await Promise.all([
      this.paginate(
        `/${path}/adspixels`,
        { fields: 'id,name', limit: '100' },
        accessToken
      ),
      this.paginate(
        `/${path}/customconversions`,
        {
          fields:
            'id,name,custom_event_type,pixel{id},last_fired_time,is_archived,is_unavailable',
          limit: '200',
        },
        accessToken
      ),
    ]);

    const week = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const seen = await Promise.all(
      pixels.map((pixel: any) =>
        this.request(
          `/${pixel.id}/stats`,
          { aggregation: 'event', start_time: String(Math.floor(week / 1000)) },
          accessToken
        )
          .then(
            (stats) =>
              new Set<string>(
                (stats?.data || []).flatMap((bucket: any) =>
                  (bucket?.data || []).map((event: any) => String(event?.value))
                )
              )
          )
          .catch((err) => {
            if (err instanceof AdsTokenError) {
              throw err;
            }
            // whether the event was received is then unknown
            return undefined;
          })
      )
    );

    const pixelName = (id: string) =>
      pixels.find((pixel: any) => pixel.id === id)?.name || id;

    return [
      ...pixels.flatMap((pixel: any, index: number) =>
        Object.entries(MetaAdsProvider.pixelEvents).map(([type, event]) => ({
          id: `pixel:${pixel.id}:${type}`,
          name: `${event.label} (${pixel.name || pixel.id})`,
          type: event.type,
          source: pixel.name || pixel.id,
          ...(seen[index] ? { active: seen[index]!.has(event.event) } : {}),
        }))
      ),
      ...customs
        .filter((custom: any) => !custom.is_archived && !custom.is_unavailable)
        .map((custom: any) => {
          const fired = Date.parse(
            MetaAdsProvider.iso(custom.last_fired_time) || ''
          );
          return {
            id: `custom:${custom.id}`,
            name: custom.name || String(custom.id),
            type:
              MetaAdsProvider.pixelEvents[custom.custom_event_type]?.type ||
              ('CONVERSION' as const),
            ...(custom.pixel?.id ? { source: pixelName(custom.pixel.id) } : {}),
            active: Number.isFinite(fired) && fired >= week,
          };
        }),
    ];
  }

  // Meta's Ad Library API. The login has to have confirmed its identity
  // (facebook.com/ID) and the app needs Ad Library API access; it covers
  // ads about social issues, elections or politics everywhere and other ads
  // only where they reached the EU. Its refusals are a missing access.
  // https://developers.facebook.com/docs/graph-api/reference/ads_archive/
  async adLibrary(
    accessToken: string,
    query: { q: string; country: string }
  ): Promise<AdsLibraryAd[]> {
    const q = String(query?.q || '').trim();
    const country = String(query?.country || '').toUpperCase();
    if (!q || q.length > 100) {
      throw new AdsProviderError(
        'Search the Ad Library with 1 to 100 characters',
        'INVALID'
      );
    }
    if (!/^([A-Z]{2}|ALL)$/.test(country)) {
      throw new AdsProviderError('Invalid country', 'INVALID');
    }

    let response: any;
    try {
      response = await this.request(
        '/ads_archive',
        {
          search_terms: q,
          ad_reached_countries: JSON.stringify([country]),
          ad_type: 'ALL',
          ad_active_status: 'ALL',
          fields:
            'id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_delivery_start_time,ad_delivery_stop_time,publisher_platforms',
          limit: '50',
        },
        accessToken
      );
    } catch (err) {
      if (
        err instanceof AdsTokenError ||
        (err instanceof AdsProviderError && err.code === 'RATE_LIMITED')
      ) {
        throw err;
      }
      throw new AdsProviderError(
        `Meta's Ad Library refused the search (${
          err instanceof Error ? err.message : 'unknown error'
        }): the Meta login needs a confirmed identity (facebook.com/ID) and the app access to the Ad Library API`,
        'PERMISSION'
      );
    }

    return (response?.data || []).map((ad: any) => ({
      id: String(ad.id),
      advertiser: ad.page_name || '',
      text: ad.ad_creative_bodies?.[0] || undefined,
      headline: ad.ad_creative_link_titles?.[0] || undefined,
      startTime: MetaAdsProvider.iso(ad.ad_delivery_start_time),
      endTime: MetaAdsProvider.iso(ad.ad_delivery_stop_time),
      // ad_snapshot_url carries the access token, the library's own page
      // doesn't
      url: `https://www.facebook.com/ads/library/?id=${ad.id}`,
      platforms: (ad.publisher_platforms || []).map(String),
    }));
  }

  private async uploadImage(path: string, url: string, accessToken: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid image', 'INVALID');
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
      throw new AdsProviderError(
        'The image of the ad could not be loaded',
        'INVALID'
      );
    }

    const upload = await this.request(
      `/${path}/adimages`,
      { bytes },
      accessToken,
      'POST'
    );
    const image: any = Object.values(upload.images || {})[0];
    if (!image?.hash) {
      throw new AdsProviderError('Meta did not accept the image', 'INVALID');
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
        throw new AdsProviderError(
          'Meta could not process the video',
          'INVALID'
        );
      }
      await new Promise((resolve) =>
        setTimeout(resolve, MetaAdsProvider.videoInterval)
      );
    }
    throw new AdsProviderError(
      'Meta is still processing the video, please try again in a few minutes',
      'OTHER',
      true
    );
  }

  private async videoThumbnail(id: string, accessToken: string) {
    const thumbnails = await this.request(`/${id}/thumbnails`, {}, accessToken);
    const list: any[] = thumbnails.data || [];
    const thumbnail = list.find((t) => t.is_preferred) || list[0];
    if (!thumbnail?.uri) {
      throw new AdsProviderError('Add a thumbnail to the video', 'INVALID');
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
    if (response.paging?.next && response.paging?.cursors?.after) {
      throw AdsProviderAbstract.incompleteList();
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
      throw new AdsProviderError(
        'Meta did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok && !body?.error) {
      return body;
    }

    throw MetaAdsProvider.error(response, body);
  }
}
