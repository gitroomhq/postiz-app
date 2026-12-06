import { JSDOM } from 'jsdom';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { isAllowedUploadPath } from '@gitroom/helpers/utils/valid.url.path';
import { timer } from '@gitroom/helpers/utils/timer';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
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
  AdsCreativeMedia,
  AdsCreativePreview,
  AdsCreativeSpec,
  AdsDateRange,
  AdsDelivery,
  AdsEntity,
  AdsEntityChange,
  AdsEntityStatus,
  AdsGoal,
  AdsIdentity,
  AdsLead,
  AdsLeadForm,
  AdsLevel,
  AdsMetrics,
  AdsMoney,
  AdsPreview,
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

// LinkedIn's Advertising API (Marketing API, versioned REST):
// https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/getting-started
// It uses its own app, LINKEDIN_ADS_CLIENT_ID / LINKEDIN_ADS_CLIENT_SECRET, and
// is off without it. The app needs the "Advertising API" product and
// <FRONTEND_URL>/ads/connect/linkedin as a redirect URL. Never the channels'
// LinkedIn app: connecting ads with it would sign the same member's LinkedIn
// channels out (and the other way around): "If you request a different scope
// than the previously granted scope, all the previous access tokens are
// invalidated"
// (https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow). Reading leads also needs the "Lead Sync API"
// product, asked for only when LINKEDIN_ADS_LEAD_SYNC is set (asking for a
// scope the app doesn't have fails the whole connect).
// Levels: LinkedIn's campaign group is the campaign, its campaign the ad set
// (budget, schedule, audience) and its creative the ad.
@AdsProvider({ provider: 'linkedin', maxConcurrentJob: 3, perSecond: 2 })
export class LinkedinAdsProvider extends AdsProviderAbstract {
  identifier = 'linkedin';
  name = 'LinkedIn';

  static readonly api = 'https://api.linkedin.com/rest';
  // the LinkedIn-Version header, each version is served for at least a year
  // (https://learn.microsoft.com/en-us/linkedin/marketing/versioning)
  static readonly version = '202611';
  static readonly timeout = 30_000;
  // r_ads shows the ad accounts, r_ads_reporting their numbers
  static readonly requiredScopes = ['r_ads', 'r_ads_reporting'];
  // all part of the Advertising API product: rw_ads changes campaigns and
  // creatives, r_basicprofile reads the member who connects, the organization
  // ones read the Pages the member can advertise for, read their posts and
  // write the posts made only as ads
  static readonly scopes = [
    'r_basicprofile',
    'r_ads',
    'rw_ads',
    'r_ads_reporting',
    'r_organization_admin',
    'r_organization_social',
    'w_organization_social',
  ];
  // the lead form answers (Lead Sync API product)
  static readonly leadScope = 'r_marketing_leadgen_automation';
  // following the pages stops there (a list with more is refused, see
  // AdsProviderAbstract.incompleteList), an ad account with more is very
  // unusual
  static readonly maxPages = 100;
  // search finders page with a cursor: up to 1000 a page, creatives up to 100
  static readonly pageSize = 1000;
  static readonly creativesPageSize = 100;
  // the start/count finders (Page roles, lead forms, segments, conversions)
  static readonly listPageSize = 100;
  // ids sent in one query, the URL has a length limit
  static readonly idsPerRequest = 50;
  static readonly day = 86_400_000;
  // approximateMemberReach is only given for ranges up to 92 days
  // (Ads Reporting schema, "Metrics available")
  static readonly reachDays = 92;
  // professional demographics (country, region) are kept two years, by day
  // for six months, older ranges are rounded to whole months (Ads Reporting,
  // "Data retention")
  static readonly demographicDays = 182;
  // the most rows one analytics query returns, there are no pages
  static readonly maxRows = 15_000;
  // where an image or a video waits for LinkedIn to process it
  static readonly mediaChecks = 36;
  static readonly mediaInterval = 5_000;
  // single image ads: JPG, PNG or GIF up to 5 MB; video ads: MP4 from 75 KB
  // to 500 MB (https://www.linkedin.com/help/lms/answer/a426534, Videos API)
  static readonly maxImageBytes = 5 * 1024 * 1024;
  static readonly minVideoBytes = 75 * 1024;
  static readonly maxVideoBytes = 500 * 1024 * 1024;
  // introductory text up to 3,000 characters, headline up to 200
  // (https://www.linkedin.com/help/lms/answer/a426534)
  static readonly textLimit = 3000;
  static readonly headlineLimit = 200;

  // what each goal is on a LinkedIn campaign: the objective, what maximum
  // delivery optimizes for and how it is charged ("Ad Budget Pricing Type
  // Combinations": CPM for most, CPV for video views)
  static readonly goals: Record<
    AdsGoal,
    { objective: string; optimization: string; costType: string }
  > = {
    AWARENESS: {
      objective: 'BRAND_AWARENESS',
      optimization: 'MAX_IMPRESSION',
      costType: 'CPM',
    },
    TRAFFIC: {
      objective: 'WEBSITE_VISIT',
      optimization: 'MAX_CLICK',
      costType: 'CPM',
    },
    ENGAGEMENT: {
      objective: 'ENGAGEMENT',
      optimization: 'MAX_CLICK',
      costType: 'CPM',
    },
    VIDEO_VIEWS: {
      objective: 'VIDEO_VIEW',
      optimization: 'MAX_VIDEO_VIEW',
      costType: 'CPV',
    },
    LEADS: {
      objective: 'LEAD_GENERATION',
      optimization: 'MAX_LEAD',
      costType: 'CPM',
    },
    SALES: {
      objective: 'WEBSITE_CONVERSION',
      optimization: 'MAX_CONVERSION',
      costType: 'CPM',
    },
  };

  // objectives read back; the docs spell some in the plural, and older
  // campaigns have the legacy ones
  static readonly objectiveGoals: Record<string, AdsGoal> = {
    BRAND_AWARENESS: 'AWARENESS',
    WEBSITE_VISIT: 'TRAFFIC',
    WEBSITE_VISITS: 'TRAFFIC',
    WEBSITE_TRAFFIC: 'TRAFFIC',
    ENGAGEMENT: 'ENGAGEMENT',
    CREATIVE_ENGAGEMENT: 'ENGAGEMENT',
    VIDEO_VIEW: 'VIDEO_VIEWS',
    VIDEO_VIEWS: 'VIDEO_VIEWS',
    LEAD_GENERATION: 'LEADS',
    WEBSITE_CONVERSION: 'SALES',
    WEBSITE_CONVERSIONS: 'SALES',
  };

  // what a campaign of each goal counts as its result: what LinkedIn
  // optimizes it for ("Optimizes for reach or impressions", "destination URL
  // clicks", "engagement", "video views", "lead gen submissions",
  // "conversions")
  // the goals as LinkedIn names its objectives in Campaign Manager
  static readonly goalLabels: Record<AdsGoal, string> = {
    AWARENESS: 'Brand awareness',
    TRAFFIC: 'Website visits',
    ENGAGEMENT: 'Engagement',
    VIDEO_VIEWS: 'Video views',
    LEADS: 'Lead generation',
    SALES: 'Website conversions',
  };

  static readonly goalResults: Record<
    AdsGoal,
    NonNullable<AdsMetrics['resultType']>
  > = {
    AWARENESS: 'IMPRESSION',
    TRAFFIC: 'LINK_CLICK',
    ENGAGEMENT: 'ENGAGEMENT',
    VIDEO_VIEWS: 'VIDEO_VIEW',
    LEADS: 'LEAD',
    SALES: 'CONVERSION',
  };

  // the analytics field of each result
  static readonly resultFields: Record<string, string> = {
    IMPRESSION: 'impressions',
    REACH: 'approximateMemberReach',
    LINK_CLICK: 'landingPageClicks',
    ENGAGEMENT: 'totalEngagements',
    VIDEO_VIEW: 'videoViews',
    LEAD: 'oneClickLeads',
    CONVERSION: 'externalWebsiteConversions',
  };

  // the actions LinkedIn counts, by analytics field
  static readonly actionFields: Array<[string, AdsActionType]> = [
    ['landingPageClicks', 'LINK_CLICK'],
    ['totalEngagements', 'ENGAGEMENT'],
    ['videoViews', 'VIDEO_VIEW'],
    ['oneClickLeads', 'LEAD'],
    ['externalWebsiteConversions', 'CONVERSION'],
  ];

  // asked for on every analytics query (20 fields at most)
  static readonly metricFields = [
    'dateRange',
    'pivotValues',
    'costInLocalCurrency',
    'impressions',
    'clicks',
    'landingPageClicks',
    'totalEngagements',
    'videoViews',
    'oneClickLeads',
    'externalWebsiteConversions',
    'conversionValueInLocalCurrency',
  ];

  // conversions are counted with each conversion's own window, 30 days after
  // a click and 7 after a view unless the advertiser changed it ("Conversion
  // Tracking", postClickAttributionWindowSize / viewThroughAttributionWindowSize)
  static readonly attribution: AdsAttribution = {
    clickDays: 30,
    viewDays: 7,
    label:
      "Each conversion's own window (LinkedIn's default: 30-day click, 7-day view)",
  };

  // the pivot of each breakdown. Country and region are professional
  // demographics (approximate, values under 3 events are left out); the
  // device pivot has no conversions
  static readonly breakdowns: Partial<Record<AdsBreakdown, string>> = {
    COUNTRY: 'MEMBER_COUNTRY_V2',
    REGION: 'MEMBER_REGION_V2',
    DEVICE: 'IMPRESSION_DEVICE_TYPE',
    PLACEMENT: 'PLACEMENT_NAME',
  };

  static readonly placementLabels: Record<string, string> = {
    LINKEDIN: 'LinkedIn',
    OFFSITE: 'LinkedIn Audience Network',
    OFFSITE_IN_STREAM: 'LinkedIn Audience Network (in-stream)',
    UNKNOWN: 'Unknown',
  };

  static readonly levelPaths: Record<AdsLevel, string> = {
    CAMPAIGN: 'adCampaignGroups',
    ADSET: 'adCampaigns',
    AD: 'creatives',
  };

  static readonly levelUrns: Record<AdsLevel, string> = {
    CAMPAIGN: 'urn:li:sponsoredCampaignGroup:',
    ADSET: 'urn:li:sponsoredCampaign:',
    AD: 'urn:li:sponsoredCreative:',
  };

  // every status but the ones being deleted, for the search finders
  static readonly listedStatuses = [
    'ACTIVE',
    'PAUSED',
    'DRAFT',
    'ARCHIVED',
    'COMPLETED',
    'CANCELED',
  ];
  // campaign groups have no COMPLETED
  static readonly groupStatuses = [
    'ACTIVE',
    'PAUSED',
    'DRAFT',
    'ARCHIVED',
    'CANCELED',
  ];
  static readonly creativeStatuses = ['ACTIVE', 'PAUSED', 'DRAFT', 'ARCHIVED'];

  // status of campaign groups and campaigns, intendedStatus of creatives
  static readonly entityStatuses: Record<string, AdsEntityStatus> = {
    ACTIVE: 'ACTIVE',
    PAUSED: 'PAUSED',
    DRAFT: 'PAUSED',
    // over, not deleted
    COMPLETED: 'PAUSED',
    ARCHIVED: 'ARCHIVED',
    CANCELED: 'ARCHIVED',
    CANCELLED: 'ARCHIVED',
    PENDING_DELETION: 'ARCHIVED',
    REMOVED: 'ARCHIVED',
  };

  // what the advertiser's own status means for delivery when it is not ACTIVE
  static readonly ownStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    PAUSED: { state: 'OFF' },
    DRAFT: { state: 'DRAFT' },
    COMPLETED: { state: 'COMPLETED', reason: 'ENDED' },
    ARCHIVED: { state: 'ARCHIVED' },
    CANCELED: { state: 'ARCHIVED' },
    CANCELLED: { state: 'ARCHIVED' },
    PENDING_DELETION: { state: 'DELETED' },
    REMOVED: { state: 'DELETED' },
  };

  // servingStatuses (campaign groups, campaigns) and servingHoldReasons
  // (creatives) that stop an ACTIVE one, the first one found is shown
  static readonly holdStates: Record<
    string,
    Pick<AdsDelivery, 'state' | 'reason'>
  > = {
    REJECTED: { state: 'REJECTED', reason: 'POLICY' },
    UNDER_REVIEW: { state: 'IN_REVIEW' },
    REFERRED_CONTENT_QUALITY_HOLD: {
      state: 'NOT_DELIVERING',
      reason: 'POLICY',
    },
    BILLING_HOLD: { state: 'NOT_DELIVERING', reason: 'BILLING' },
    RESTRICTED_HOLD: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    INTERNAL_HOLD: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ACCOUNT_SERVING_HOLD: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    ACCOUNT_TOTAL_BUDGET_HOLD: {
      state: 'NOT_DELIVERING',
      reason: 'BUDGET_SPENT',
    },
    ACCOUNT_END_DATE_HOLD: { state: 'NOT_DELIVERING', reason: 'ACCOUNT' },
    CAMPAIGN_GROUP_STATUS_HOLD: {
      state: 'NOT_DELIVERING',
      reason: 'PARENT_OFF',
    },
    CAMPAIGN_STOPPED: { state: 'NOT_DELIVERING', reason: 'PARENT_OFF' },
    CAMPAIGN_GROUP_TOTAL_BUDGET_HOLD: {
      state: 'NOT_DELIVERING',
      reason: 'BUDGET_SPENT',
    },
    CAMPAIGN_TOTAL_BUDGET_HOLD: {
      state: 'NOT_DELIVERING',
      reason: 'BUDGET_SPENT',
    },
    CAMPAIGN_GROUP_END_DATE_HOLD: { state: 'COMPLETED', reason: 'ENDED' },
    CAMPAIGN_END_DATE_HOLD: { state: 'COMPLETED', reason: 'ENDED' },
    CAMPAIGN_GROUP_START_DATE_HOLD: { state: 'SCHEDULED' },
    CAMPAIGN_START_DATE_HOLD: { state: 'SCHEDULED' },
    CAMPAIGN_AUDIENCE_COUNT_HOLD: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    FORM_HOLD: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    PROCESSING: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    PROCESSING_FAILED: { state: 'NOT_DELIVERING', reason: 'OTHER' },
    STOPPED: { state: 'NOT_DELIVERING', reason: 'OTHER' },
  };

  static readonly holdTexts: Record<string, string> = {
    CAMPAIGN_AUDIENCE_COUNT_HOLD:
      'The audience is smaller than the 300 members LinkedIn needs',
    FORM_HOLD: 'The lead form is not ready',
    PROCESSING: 'LinkedIn is still processing the media',
    PROCESSING_FAILED: 'LinkedIn could not process the media',
  };

  // the buttons of a post ad (contentCallToActionLabel) and of a lead form
  // (leadgenCallToAction.label) both take these
  static readonly callToActions = [
    'LEARN_MORE',
    'SIGN_UP',
    'REGISTER',
    'DOWNLOAD',
    'SUBSCRIBE',
    'REQUEST_DEMO',
    'APPLY',
    'JOIN',
    'ATTEND',
    'VIEW_QUOTE',
    'SEE_MORE',
    'BUY_NOW',
    'SHOP_NOW',
  ];

  // the age ranges LinkedIn targets (Targeting Criteria Facet URNs), the
  // oldest one is 55 and over
  static readonly ageRanges = [
    { min: 18, max: 24, urn: 'urn:li:ageRange:(18,24)' },
    { min: 25, max: 34, urn: 'urn:li:ageRange:(25,34)' },
    { min: 35, max: 54, urn: 'urn:li:ageRange:(35,54)' },
    { min: 55, max: 55, urn: 'urn:li:ageRange:(55,2147483647)' },
  ];

  // the campaign's locale, which is also the members' profile language it
  // targets (interfaceLocales), from LinkedIn's supported locales
  // (https://learn.microsoft.com/en-us/linkedin/shared/references/reference-tables/language-codes)
  static readonly locales: Array<{ id: string; label: string }> = [
    { id: 'en_US', label: 'English' },
    { id: 'ar_AE', label: 'Arabic' },
    { id: 'zh_CN', label: 'Chinese (Simplified)' },
    { id: 'zh_TW', label: 'Chinese (Traditional)' },
    { id: 'cs_CZ', label: 'Czech' },
    { id: 'da_DK', label: 'Danish' },
    { id: 'nl_NL', label: 'Dutch' },
    { id: 'tl_PH', label: 'Filipino' },
    { id: 'fi_FI', label: 'Finnish' },
    { id: 'fr_FR', label: 'French' },
    { id: 'de_DE', label: 'German' },
    { id: 'in_ID', label: 'Indonesian' },
    { id: 'it_IT', label: 'Italian' },
    { id: 'ja_JP', label: 'Japanese' },
    { id: 'ko_KR', label: 'Korean' },
    { id: 'ms_MY', label: 'Malay' },
    { id: 'no_NO', label: 'Norwegian' },
    { id: 'pl_PL', label: 'Polish' },
    { id: 'pt_BR', label: 'Portuguese' },
    { id: 'ro_RO', label: 'Romanian' },
    { id: 'ru_RU', label: 'Russian' },
    { id: 'es_ES', label: 'Spanish' },
    { id: 'sv_SE', label: 'Swedish' },
    { id: 'th_TH', label: 'Thai' },
    { id: 'tr_TR', label: 'Turkish' },
  ];

  // the Page roles that can sponsor the Page's posts and write the posts made
  // only as ads ("Organization users with DIRECT_SPONSORED_CONTENT_POSTER or
  // ADMINISTRATOR roles")
  static readonly sponsorRoles = [
    'ADMINISTRATOR',
    'DIRECT_SPONSORED_CONTENT_POSTER',
  ];

  // matched audiences: lists go in audienceMatchingSegments, website and
  // engagement retargeting in dynamicSegments (Matched Audiences FAQ)
  static readonly segmentFacets: Record<string, string> = {
    RETARGETING: 'dynamicSegments',
  };
  static readonly segmentTypes: Record<string, string> = {
    BULK: 'customer_list',
    RETARGETING: 'retargeting',
    MARKET_AUTOMATION: 'customer_list',
    BUSINESS_OBJECTIVE_BASED_AUDIENCE: 'predictive',
  };
  // segments that can be targeted ("Segments with BUILDING, UPDATING, READY
  // or ARCHIVED are allowed")
  static readonly segmentStatuses = [
    'BUILDING',
    'UPDATING',
    'READY',
    'ARCHIVED',
  ];

  // conversion types (Conversions API schema) as the actions Postiz knows
  static readonly conversionTypes: Record<string, AdsActionType> = {
    PURCHASE: 'PURCHASE',
    LEAD: 'LEAD',
    QUALIFIED_LEAD: 'LEAD',
    MARKETING_QUALIFIED_LEAD: 'LEAD',
    SALES_QUALIFIED_LEAD: 'LEAD',
    SUBMIT_APPLICATION: 'LEAD',
    SIGN_UP: 'REGISTRATION',
    COMPLETE_SIGNUP: 'REGISTRATION',
    ADD_TO_CART: 'ADD_TO_CART',
    START_CHECKOUT: 'CHECKOUT',
    INSTALL: 'APP_INSTALL',
    KEY_PAGE_VIEW: 'LANDING_PAGE_VIEW',
  };

  static readonly facets = {
    locations: 'urn:li:adTargetingFacet:locations',
    interfaceLocales: 'urn:li:adTargetingFacet:interfaceLocales',
    ageRanges: 'urn:li:adTargetingFacet:ageRanges',
    genders: 'urn:li:adTargetingFacet:genders',
    interests: 'urn:li:adTargetingFacet:interests',
  };

  static clientId() {
    return process.env.LINKEDIN_ADS_CLIENT_ID || '';
  }

  static clientSecret() {
    return process.env.LINKEDIN_ADS_CLIENT_SECRET || '';
  }

  static redirectUri() {
    return `${process.env.FRONTEND_URL}/ads/connect/linkedin`;
  }

  static requestedScopes() {
    return process.env.LINKEDIN_ADS_LEAD_SYNC
      ? [...LinkedinAdsProvider.scopes, LinkedinAdsProvider.leadScope]
      : LinkedinAdsProvider.scopes;
  }

  // a value inside a Rest.li 2.0 query: encoded, with the characters Rest.li
  // uses for its own structure ( ) , : ' encoded too
  static encode(value: string) {
    let encoded: string;
    try {
      encoded = encodeURIComponent(value);
    } catch (err) {
      // a broken character (a lone surrogate) can't be sent at all
      throw new AdsProviderError(
        'The text has an invalid character',
        'INVALID'
      );
    }
    return encoded.replace(
      /[()'!*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    );
  }

  // an object, a list or a value in Rest.li 2.0 query syntax:
  // (key:value,...), List(...), with keys and values encoded
  static restli(value: any): string {
    if (Array.isArray(value)) {
      return `List(${value
        .map((v) => LinkedinAdsProvider.restli(v))
        .join(',')})`;
    }
    if (value && typeof value === 'object') {
      return `(${Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(
          ([key, v]) =>
            `${LinkedinAdsProvider.encode(key)}:${LinkedinAdsProvider.restli(
              v
            )}`
        )
        .join(',')})`;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return LinkedinAdsProvider.encode(String(value ?? ''));
  }

  // a URL with one of these protocols, parsed (a regex lets
  // https://x.com?linkedin.com/ through)
  static url(value: string, protocols: string[]) {
    try {
      const url = new URL(value);
      return protocols.includes(url.protocol) ? url : undefined;
    } catch (err) {
      return undefined;
    }
  }

  static accountUrn(externalId: string) {
    if (!/^\d+$/.test(externalId || '')) {
      throw new AdsProviderError('Invalid ad account', 'INVALID');
    }
    return `urn:li:sponsoredAccount:${externalId}`;
  }

  static checkId(id: string) {
    if (!/^\d+$/.test(id || '')) {
      throw new AdsProviderError('Invalid id', 'INVALID');
    }
    return id;
  }

  // the number at the end of a URN (urn:li:sponsoredCreative:123)
  static idOf(urn: any) {
    const id = String(urn ?? '')
      .split(':')
      .pop();
    return id && /^\d+$/.test(id) ? id : '';
  }

  // the path of a campaign group, campaign or creative of the ad account; a
  // creative is addressed by its URN
  static entityPath(account: AdsAccountReference, level: AdsLevel, id: string) {
    LinkedinAdsProvider.checkId(id);
    LinkedinAdsProvider.accountUrn(account.externalId);
    return `/adAccounts/${account.externalId}/${
      LinkedinAdsProvider.levelPaths[level]
    }/${
      level === 'AD'
        ? LinkedinAdsProvider.encode(`${LinkedinAdsProvider.levelUrns.AD}${id}`)
        : id
    }`;
  }

  // the digits of the currency's main unit (2 for USD, 0 for JPY)
  static digits(currency: string) {
    try {
      return (
        new Intl.NumberFormat('en', {
          style: 'currency',
          currency,
        }).resolvedOptions().maximumFractionDigits ?? 2
      );
    } catch (err) {
      return 2;
    }
  }

  // amounts are strings in the main unit ({amount: "18.50", currencyCode})
  static money(value: any, currency: string): AdsMoney | undefined {
    const amount = Number(value?.amount);
    if (!value || !Number.isFinite(amount) || amount <= 0) {
      return undefined;
    }
    return { amount, currency };
  }

  // the opposite of money(): an amount the currency can hold, never rounded
  // into another one
  static amount(amount: number, currency: string) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AdsProviderError('The budget must be more than 0', 'INVALID');
    }
    const digits = LinkedinAdsProvider.digits(currency);
    const fixed = amount.toFixed(digits);
    if (Math.abs(Number(fixed) - amount) > 1e-9) {
      throw new AdsProviderError(
        `${currency} amounts take up to ${digits} decimals`,
        'INVALID'
      );
    }
    return { amount: fixed, currencyCode: currency };
  }

  // epoch milliseconds as ISO 8601
  static time(value: any) {
    const ms = Number(value);
    return value && Number.isFinite(ms) && ms > 0
      ? new Date(ms).toISOString()
      : undefined;
  }

  // ISO 8601 as the epoch milliseconds LinkedIn takes
  static millis(value: string) {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) {
      throw new AdsProviderError('Invalid schedule', 'INVALID');
    }
    return time;
  }

  // CAMPAIGN_TOTAL_BUDGET_HOLD as a label: Campaign total budget hold
  static humanize(value?: string) {
    if (!value) {
      return undefined;
    }
    const label = value.toLowerCase().split('_').join(' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  static objectiveLabel(value?: string) {
    const goal = value ? LinkedinAdsProvider.objectiveGoals[value] : undefined;
    return goal
      ? LinkedinAdsProvider.goalLabels[goal]
      : LinkedinAdsProvider.humanize(value);
  }

  // what a campaign (or its group) counts as a result
  static resultType(
    objective?: string,
    optimization?: string
  ): AdsMetrics['resultType'] {
    if (optimization === 'MAX_REACH') {
      return 'REACH';
    }
    const goal = objective
      ? LinkedinAdsProvider.objectiveGoals[objective]
      : undefined;
    return goal ? LinkedinAdsProvider.goalResults[goal] : undefined;
  }

  // the analytics date range, both days included, in UTC
  static dateRange(range: AdsDateRange) {
    const part = (date: string) => {
      const [year, month, day] = date.split('-').map(Number);
      if (!year || !month || !day) {
        throw new AdsProviderError('Invalid date range', 'INVALID');
      }
      return { year, month, day };
    };
    return LinkedinAdsProvider.restli({
      start: part(range.from),
      end: part(range.to),
    });
  }

  static days(range: AdsDateRange) {
    return (
      (Date.parse(`${range.to}T00:00:00Z`) -
        Date.parse(`${range.from}T00:00:00Z`)) /
        LinkedinAdsProvider.day +
      1
    );
  }

  // the day of an analytics row, YYYY-MM-DD
  static rowDate(row: any) {
    const start = row?.dateRange?.start;
    if (!start?.year) {
      return '';
    }
    return `${start.year}-${String(start.month).padStart(2, '0')}-${String(
      start.day
    ).padStart(2, '0')}`;
  }

  // analytics rows added up (money and counts add up, reach doesn't)
  static sum(rows: any[]) {
    const total: Record<string, number> = {};
    for (const row of rows) {
      for (const field of LinkedinAdsProvider.metricFields) {
        const value = Number(row?.[field]);
        if (row?.[field] !== undefined && Number.isFinite(value)) {
          total[field] = (total[field] || 0) + value;
        }
      }
    }
    return total;
  }

  // the numbers of one analytics row. Cost is in the ad account's currency,
  // ctr, cpc and cpm are worked out so they read like the other networks'
  // (ctr in percent). The result is what the campaign optimizes for.
  static metrics(row: any, resultType?: AdsMetrics['resultType']): AdsMetrics {
    const number = (value: any) => {
      const parsed = Number(value);
      return value !== undefined && value !== null && Number.isFinite(parsed)
        ? parsed
        : undefined;
    };

    const spend = number(row?.costInLocalCurrency) || 0;
    const impressions = number(row?.impressions) || 0;
    const clicks = number(row?.clicks) || 0;
    const reach = number(row?.approximateMemberReach);
    const conversionValue = number(row?.conversionValueInLocalCurrency);

    const actions: AdsActionCount[] = LinkedinAdsProvider.actionFields
      .map(([field, type]) => ({
        type,
        count: number(row?.[field]) || 0,
        ...(type === 'CONVERSION' && conversionValue
          ? { value: conversionValue }
          : {}),
      }))
      .filter((action) => action.count > 0);

    const resultField = resultType
      ? LinkedinAdsProvider.resultFields[resultType]
      : undefined;
    const results = resultField ? number(row?.[resultField]) : undefined;

    const counted =
      actions.length > 0 || results !== undefined || !!conversionValue;

    return {
      spend,
      impressions,
      clicks,
      ...(reach !== undefined ? { reach } : {}),
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      cpm: impressions ? (spend / impressions) * 1000 : undefined,
      ...(reach ? { frequency: impressions / reach } : {}),
      linkClicks: number(row?.landingPageClicks),
      videoViews: number(row?.videoViews),
      ...(actions.length ? { actions } : {}),
      ...(resultType && results !== undefined
        ? {
            results,
            resultType,
            costPerResult: results ? spend / results : undefined,
          }
        : {}),
      ...(conversionValue
        ? {
            conversionValue,
            roas: spend ? conversionValue / spend : undefined,
          }
        : {}),
      ...(counted ? { attribution: LinkedinAdsProvider.attribution } : {}),
    };
  }

  // a campaign group's or campaign's own status, or a creative's
  // intendedStatus, with what stops it (servingStatuses / servingHoldReasons)
  // and, for creatives, LinkedIn's review
  static holds(level: AdsLevel, row: any): string[] {
    return (
      (level === 'AD' ? row?.servingHoldReasons : row?.servingStatuses) || []
    )
      .map(String)
      .filter((hold: string) => hold !== 'RUNNABLE');
  }

  static own(level: AdsLevel, row: any) {
    return String((level === 'AD' ? row?.intendedStatus : row?.status) || '');
  }

  static status(level: AdsLevel, row: any): AdsEntityStatus {
    const own = LinkedinAdsProvider.own(level, row);
    const holds = LinkedinAdsProvider.holds(level, row);
    const review = row?.review?.status;
    if (review === 'REJECTED' || holds.includes('REJECTED')) {
      return 'REJECTED';
    }
    if (own === 'ACTIVE') {
      if (
        review === 'PENDING' ||
        review === 'NEEDS_REVIEW' ||
        holds.includes('UNDER_REVIEW')
      ) {
        return 'IN_REVIEW';
      }
      if (
        holds.some((hold) =>
          [
            'BILLING_HOLD',
            'RESTRICTED_HOLD',
            'ACCOUNT_SERVING_HOLD',
            'PROCESSING_FAILED',
          ].includes(hold)
        )
      ) {
        return 'ISSUES';
      }
    }
    return LinkedinAdsProvider.entityStatuses[own] || 'ISSUES';
  }

  static delivery(level: AdsLevel, row: any): AdsDelivery {
    const own = LinkedinAdsProvider.own(level, row);
    const holds = LinkedinAdsProvider.holds(level, row);
    // a draft is turned on the same way a paused one is
    const switched =
      own === 'ACTIVE'
        ? ('ON' as const)
        : own === 'PAUSED' || own === 'DRAFT'
        ? ('OFF' as const)
        : null;

    if (own !== 'ACTIVE') {
      const known = LinkedinAdsProvider.ownStates[own] || {
        state: 'NOT_DELIVERING' as const,
        reason: 'OTHER' as const,
      };
      return {
        switch: switched,
        ...known,
        ...(known.reason === 'OTHER' && own ? { text: own } : {}),
      };
    }

    const review = row?.review;
    if (review?.status === 'REJECTED') {
      const reasons = (review.rejectionReasons || [])
        .map((reason: any) => LinkedinAdsProvider.humanize(String(reason)))
        .filter(Boolean)
        .join(', ');
      return {
        switch: switched,
        state: 'REJECTED',
        reason: 'POLICY',
        ...(reasons ? { text: reasons } : {}),
      };
    }
    if (review?.status === 'PENDING' || review?.status === 'NEEDS_REVIEW') {
      return { switch: switched, state: 'IN_REVIEW' };
    }

    const hold =
      Object.keys(LinkedinAdsProvider.holdStates).find((h) =>
        holds.includes(h)
      ) || holds[0];
    if (!hold) {
      return { switch: switched, state: 'ACTIVE' };
    }
    const known = LinkedinAdsProvider.holdStates[hold] || {
      state: 'NOT_DELIVERING' as const,
      reason: 'OTHER' as const,
    };
    return {
      switch: switched,
      ...known,
      text:
        LinkedinAdsProvider.holdTexts[hold] ||
        LinkedinAdsProvider.humanize(hold),
    };
  }

  // budgets: a campaign group can have a total budget (and a daily one with
  // dynamic budget optimization), a campaign a daily and a total one
  static budgets(level: AdsLevel, row: any, currency: string) {
    if (level === 'AD') {
      return {};
    }
    return {
      dailyBudget: LinkedinAdsProvider.money(row?.dailyBudget, currency),
      lifetimeBudget: LinkedinAdsProvider.money(row?.totalBudget, currency),
    };
  }

  static entityFrom(
    level: AdsLevel,
    row: any,
    currency: string,
    metrics?: AdsMetrics,
    creative?: AdsCreativePreview
  ): AdsEntity {
    const id = LinkedinAdsProvider.idOf(row?.id) || String(row?.id ?? '');
    const objective =
      level === 'AD' ? undefined : (row?.objectiveType as string | undefined);
    return {
      id,
      level,
      parentId:
        level === 'ADSET'
          ? LinkedinAdsProvider.idOf(row?.campaignGroup) || undefined
          : level === 'AD'
          ? LinkedinAdsProvider.idOf(row?.campaign) || undefined
          : undefined,
      name: row?.name || (level === 'AD' ? `Ad ${id}` : id),
      status: LinkedinAdsProvider.status(level, row),
      platformStatus: LinkedinAdsProvider.own(level, row),
      delivery: LinkedinAdsProvider.delivery(level, row),
      ...LinkedinAdsProvider.budgets(level, row, currency),
      startTime: LinkedinAdsProvider.time(row?.runSchedule?.start),
      stopTime: LinkedinAdsProvider.time(row?.runSchedule?.end),
      ...(objective
        ? {
            objective: LinkedinAdsProvider.objectiveLabel(objective),
            goal: LinkedinAdsProvider.objectiveGoals[objective],
          }
        : {}),
      ...(level === 'ADSET' && row?.optimizationTargetType
        ? {
            optimization: LinkedinAdsProvider.humanize(
              String(row.optimizationTargetType)
            ),
          }
        : {}),
      metrics,
      ...(creative ? { creative } : {}),
    };
  }

  // the post a creative sponsors; from 202610 a read can return it in a
  // format-specific record instead of content.reference
  static reference(creative: any): string {
    const content = creative?.content || {};
    return String(
      content.reference ||
        content.standardUpdateAd?.reference ||
        content.videoAd?.reference ||
        content.eventAd?.reference ||
        ''
    );
  }

  static postUrl(reference: string) {
    return /^urn:li:(share|ugcPost):\d+$/.test(reference)
      ? `https://www.linkedin.com/feed/update/${reference}`
      : undefined;
  }

  // the text of a post in LinkedIn's "little text" format, where these
  // characters are markup unless escaped (Posts API, commentary)
  static littleText(text: string) {
    return (text || '').replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
  }

  // locations (urn:li:geo), interests (urn:li:interest) and the ad account's
  // segments (facet:urn:li:adSegment) as LinkedIn's targeting criteria. The
  // profile language is part of it (interfaceLocales), LinkedIn needs it to
  // change the targeting later.
  static targetingCriteria(targeting: AdsTargeting, locale?: string) {
    const geo = (options: AdsTargetingOption[] = []) =>
      options.map((option) => {
        if (!/^urn:li:geo:\d+$/.test(option.id || '')) {
          throw new AdsProviderError(
            `LinkedIn can't target ${option.name}`,
            'INVALID'
          );
        }
        return option.id;
      });
    const segments = (options: AdsTargetingOption[] = []) => {
      const byFacet: Record<string, string[]> = {};
      for (const option of options) {
        const separator = option.id.indexOf(':');
        const facet = option.id.slice(0, separator);
        const urn = option.id.slice(separator + 1);
        if (
          !['audienceMatchingSegments', 'dynamicSegments'].includes(facet) ||
          !/^urn:li:adSegment:\d+$/.test(urn)
        ) {
          throw new AdsProviderError(
            `LinkedIn can't target ${option.name}`,
            'INVALID'
          );
        }
        const key = `urn:li:adTargetingFacet:${facet}`;
        byFacet[key] = [...(byFacet[key] || []), urn];
      }
      return byFacet;
    };

    const locations = geo(targeting.locations);
    if (!locations.length) {
      throw new AdsProviderError('Choose at least one location', 'INVALID');
    }

    const include: Array<{ or: Record<string, string[]> }> = [
      { or: { [LinkedinAdsProvider.facets.locations]: locations } },
    ];
    if (locale) {
      include.push({
        or: {
          [LinkedinAdsProvider.facets.interfaceLocales]: [
            `urn:li:locale:${locale}`,
          ],
        },
      });
    }

    const ages = LinkedinAdsProvider.ageUrns(targeting);
    if (ages.length) {
      include.push({ or: { [LinkedinAdsProvider.facets.ageRanges]: ages } });
    }

    // both, or none: everyone
    if (targeting.genders?.length === 1) {
      include.push({
        or: {
          [LinkedinAdsProvider.facets.genders]: [
            `urn:li:gender:${targeting.genders[0].toUpperCase()}`,
          ],
        },
      });
    }

    const interests = (targeting.interests || []).map((option) => {
      if (!/^urn:li:interest:\d+$/.test(option.id || '')) {
        throw new AdsProviderError(
          `LinkedIn can't target ${option.name}`,
          'INVALID'
        );
      }
      return option.id;
    });
    if (interests.length) {
      include.push({
        or: { [LinkedinAdsProvider.facets.interests]: interests },
      });
    }

    const audiences = segments(targeting.audiences);
    if (Object.keys(audiences).length) {
      include.push({ or: audiences });
    }

    const excludedLocations = geo(targeting.excludedLocations);
    const exclude: Record<string, string[]> = {
      ...(excludedLocations.length
        ? { [LinkedinAdsProvider.facets.locations]: excludedLocations }
        : {}),
      ...segments(targeting.excludedAudiences),
    };

    return {
      include: { and: include },
      ...(Object.keys(exclude).length ? { exclude: { or: exclude } } : {}),
    };
  }

  // the ages asked for as LinkedIn's ranges: they have to start and end where
  // a range does (18, 25, 35, 55 / 24, 34, 54, 55 and over)
  static ageUrns(targeting: AdsTargeting) {
    if (targeting.ageMin === undefined && targeting.ageMax === undefined) {
      return [];
    }
    const ranges = LinkedinAdsProvider.ageRanges;
    const min = targeting.ageMin ?? ranges[0].min;
    const max = targeting.ageMax ?? ranges[ranges.length - 1].max;
    if (
      !ranges.some((range) => range.min === min) ||
      !ranges.some((range) => range.max === max) ||
      max < min
    ) {
      throw new AdsProviderError(
        'LinkedIn targets the ages 18-24, 25-34, 35-54 and 55+: start at 18, 25, 35 or 55 and end at 24, 34, 54 or 55 (55 and over)',
        'INVALID'
      );
    }
    const chosen = ranges.filter(
      (range) => range.min >= min && range.max <= max
    );
    // every range is everyone
    return chosen.length === ranges.length ? [] : chosen.map((r) => r.urn);
  }

  // the answers to the declarations: the profile language (the campaign's
  // locale) and the political advertising declaration, both required
  static declared(declarations?: Record<string, string[]>) {
    const locale = declarations?.locale?.[0];
    if (
      !locale ||
      !LinkedinAdsProvider.locales.some((option) => option.id === locale)
    ) {
      throw new AdsProviderError(
        'Choose the profile language of the people to reach',
        'INVALID'
      );
    }
    const political = declarations?.politicalIntent?.[0];
    if (!political || !['NOT_POLITICAL', 'POLITICAL'].includes(political)) {
      throw new AdsProviderError(
        'Answer whether this is political advertising',
        'INVALID'
      );
    }
    // LinkedIn prohibits political ads
    // (https://www.linkedin.com/legal/ads-policy#political), such a campaign
    // would only be rejected
    if (political === 'POLITICAL') {
      throw new AdsProviderError(
        'LinkedIn does not allow political advertising',
        'POLICY'
      );
    }
    const [language, country] = locale.split('_');
    return { locale, language, country, political };
  }

  isEnabled() {
    return (
      !!LinkedinAdsProvider.clientId() && !!LinkedinAdsProvider.clientSecret()
    );
  }

  async generateAuthUrl() {
    const state = makeSecureId(32);
    return {
      url:
        'https://www.linkedin.com/oauth/v2/authorization' +
        '?response_type=code' +
        `&client_id=${LinkedinAdsProvider.clientId()}` +
        `&redirect_uri=${encodeURIComponent(
          LinkedinAdsProvider.redirectUri()
        )}` +
        `&state=${state}` +
        // space separated
        `&scope=${encodeURIComponent(
          LinkedinAdsProvider.requestedScopes().join(' ')
        )}`,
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
      redirect_uri: LinkedinAdsProvider.redirectUri(),
    });

    const details = await this.details(token, '');
    if (
      LinkedinAdsProvider.requiredScopes.some(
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

  // the access token lasts 60 days; the refresh token (Marketing partners'
  // programmatic refresh tokens) a year from the first connect, refreshing
  // doesn't extend it ("Programmatic Refresh Tokens")
  async refreshToken(refreshToken: string): Promise<AdsAuthDetails> {
    const token = await this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return this.details(token, refreshToken);
  }

  // every ad account the member has a role on
  async adAccounts(accessToken: string): Promise<AdsAccountDetails[]> {
    const accounts = await this.search(
      '/adAccounts',
      'q=search',
      accessToken,
      LinkedinAdsProvider.pageSize
    );

    return accounts
      .filter((account: any) => /^\d+$/.test(String(account?.id ?? '')))
      .map((account: any) => {
        const status = String(account.status || '');
        const holds: string[] = (account.servingStatuses || [])
          .map(String)
          .filter((hold: string) => hold !== 'RUNNABLE');
        return {
          id: String(account.id),
          name: account.name || String(account.id),
          currency: String(account.currency || '').toUpperCase(),
          // LinkedIn's results are days in UTC (Ads Reporting schema,
          // dateRange: "Date is specified in UTC"), an ad account has no
          // time zone of its own
          timezoneName: 'UTC',
          status: LinkedinAdsProvider.accountStatus(status, holds),
          platformStatus: [status, ...holds].filter(Boolean).join(', '),
        };
      });
  }

  static accountStatus(status: string, holds: string[]): AdsAccountStatus {
    if (status === 'ACTIVE') {
      if (holds.includes('BILLING_HOLD')) {
        return 'UNSETTLED';
      }
      if (holds.includes('RESTRICTED_HOLD')) {
        return 'DISABLED';
      }
      return 'ACTIVE';
    }
    if (['CANCELED', 'PENDING_DELETION', 'REMOVED'].includes(status)) {
      return 'CLOSED';
    }
    // DRAFT: not set up yet, it can't run ads
    return 'DISABLED';
  }

  // the campaign groups, with their numbers
  async campaigns(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange
  ): Promise<AdsCampaign[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const [groups, rows] = await Promise.all([
      this.search(
        `/adAccounts/${account.externalId}/adCampaignGroups`,
        `q=search&search=${LinkedinAdsProvider.restli({
          status: { values: LinkedinAdsProvider.groupStatuses },
        })}`,
        accessToken,
        LinkedinAdsProvider.pageSize
      ),
      this.analytics(accessToken, {
        pivot: 'CAMPAIGN_GROUP',
        granularity: 'ALL',
        range,
        facet: `accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
        reach: true,
      }),
    ]);

    const byGroup = new Map(
      rows.map((row) => [LinkedinAdsProvider.idOf(row?.pivotValues?.[0]), row])
    );

    return groups.map((group: any) => {
      const entity = LinkedinAdsProvider.entityFrom(
        'CAMPAIGN',
        group,
        account.currency
      );
      const row = byGroup.get(entity.id);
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
        createdAt: LinkedinAdsProvider.time(
          group?.changeAuditStamps?.created?.time
        ),
        metrics: row
          ? LinkedinAdsProvider.metrics(
              row,
              LinkedinAdsProvider.resultType(group?.objectiveType)
            )
          : undefined,
      };
    });
  }

  // The ad account's numbers, or one campaign group's, campaign's or
  // creative's. The totals are the days added up; reach (which can't be
  // added) is asked for the whole range, LinkedIn gives it for campaign
  // groups, campaigns and creatives over at most 92 days.
  async results(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    options: AdsResultsOptions = {}
  ): Promise<AdsResults> {
    const scope = await this.scope(accessToken, account, options);

    const [daily, whole] = await Promise.all([
      this.analytics(accessToken, {
        pivot: scope.pivot,
        granularity: 'DAILY',
        range,
        facet: scope.facet,
      }),
      scope.pivot !== 'ACCOUNT' &&
      LinkedinAdsProvider.days(range) <= LinkedinAdsProvider.reachDays
        ? this.analytics(accessToken, {
            pivot: scope.pivot,
            granularity: 'ALL',
            range,
            facet: scope.facet,
            reach: true,
          })
        : Promise.resolve([] as any[]),
    ]);

    const own = (row: any) =>
      !scope.urn || (row?.pivotValues || []).includes(scope.urn);
    const days = new Map<string, any[]>();
    for (const row of daily.filter(own)) {
      const date = LinkedinAdsProvider.rowDate(row);
      if (date) {
        days.set(date, [...(days.get(date) || []), row]);
      }
    }

    const reach = whole.find(own)?.approximateMemberReach;
    const totals = {
      ...LinkedinAdsProvider.sum([...days.values()].flat()),
      ...(reach !== undefined ? { approximateMemberReach: reach } : {}),
    };

    const breakdown = options.breakdown
      ? await this.breakdown(accessToken, range, scope, options.breakdown)
      : undefined;

    return {
      currency: account.currency,
      totals: LinkedinAdsProvider.metrics(totals, scope.resultType),
      daily: [...days.keys()].sort().map((date) => ({
        date,
        ...LinkedinAdsProvider.metrics(
          LinkedinAdsProvider.sum(days.get(date)!),
          scope.resultType
        ),
      })),
      ...(breakdown ? { breakdown } : {}),
    };
  }

  capabilities(): AdsCapabilities {
    return {
      levels: { CAMPAIGN: 'Campaign group', ADSET: 'Campaign', AD: 'Ad' },
      // LinkedIn's budgets are on the campaign; a campaign group can have a
      // total budget of its own, Postiz never sets one
      budgetLevel: 'ADSET',
      goals: [
        'AWARENESS',
        'TRAFFIC',
        'ENGAGEMENT',
        'VIDEO_VIEWS',
        'LEADS',
        'SALES',
      ],
      // a boosted post keeps its own text, link and button; a lead form needs
      // a button, so lead generation is for new ads only
      boost: {
        sources: ['linkedin_post'],
        goals: ['AWARENESS', 'TRAFFIC', 'ENGAGEMENT', 'VIDEO_VIEWS', 'SALES'],
        link: false,
      },
      createCampaign: true,
      createAd: true,
      adStatus: true,
      media: { required: true, types: ['image', 'video'], max: 1 },
      metrics: {
        actions: [
          'LINK_CLICK',
          'ENGAGEMENT',
          'VIDEO_VIEW',
          'LEAD',
          'CONVERSION',
        ],
        attribution: LinkedinAdsProvider.attribution,
        entityResults: true,
        breakdowns: ['COUNTRY', 'REGION', 'DEVICE', 'PLACEMENT'],
        // performance data is kept ten years (Ads Reporting, "Data retention")
        maxDaysBack: 3650,
      },
      conversions: { leadForms: true, events: true },
      edit: {
        CAMPAIGN: { name: true, endTime: true, excludeLocations: false },
        ADSET: { name: true, endTime: true, excludeLocations: true },
        AD: { name: true, endTime: false, excludeLocations: false },
      },
      duplicate: false,
      listWithoutParent: true,
      history: false,
      // the Ad Preview API draws an existing ad on desktop and mobile
      previews: [
        { id: 'DESKTOP_WEBSITE', label: 'Desktop feed' },
        { id: 'MOBILE_WEBSITE', label: 'Mobile feed' },
      ],
      previewNewAds: false,
      reachEstimate: true,
      // LinkedIn stopped making lookalike audiences on February 29, 2024
      audiences: { read: true, lookalike: false },
      adLibrary: false,
      // "LinkedIn can charge you up to 150% of your daily budget" on a day
      budgetPacing: 'average',
      // a campaign's daily and total budgets can both be set and changed
      // later ("Update a Campaign" sets both, and deletes totalBudget)
      budgetTypeLocked: false,
      textLimits: {
        text: LinkedinAdsProvider.textLimit,
        headline: LinkedinAdsProvider.headlineLimit,
      },
      preview: 'feed',
      // archived campaign groups and campaigns are "hidden in the UI until
      // un-archived"
      remove: { verb: 'archive', reversible: true },
      callToActions: LinkedinAdsProvider.callToActions,
      targeting: {
        // countries, regions and cities are all one locations facet
        // (urn:li:geo), the typeahead doesn't say which one a result is
        locationTypes: ['location'],
        excludeLocations: true,
        age: true,
        // 55 means 55 and over
        ageRange: { min: 18, max: 55 },
        genders: true,
        interests: true,
        audiences: true,
      },
      declarations: [
        {
          id: 'locale',
          label:
            'Which profile language do the people you want to reach use? LinkedIn shows the ad only to members with this language',
          options: LinkedinAdsProvider.locales,
        },
        {
          // the declaration LinkedIn requires for campaigns that reach the EU
          // (Create and Manage Campaigns, politicalIntent)
          id: 'politicalIntent',
          label: 'Is this political advertising?',
          options: [
            {
              id: 'NOT_POLITICAL',
              label:
                'I confirm this is not political advertising. None of my ads qualify as political advertising under the law of the targeted countries, including EU law for ads targeted to the EU.',
            },
            {
              id: 'POLITICAL',
              label:
                'This is political advertising (LinkedIn does not allow political ads)',
            },
          ],
        },
      ],
      // the smallest daily budget LinkedIn gives for Sponsored Content
      // (adBudgetPricing dailyBudgetLimits.min, 10.00 USD in the docs)
      minimumDailyBudgetUsd: 10,
      notes: [
        'Postiz creates everything paused; LinkedIn reviews the ad when it is turned on.',
        'The budget and the schedule are set on the campaign, inside a new campaign group without a budget of its own.',
        'LinkedIn can spend up to 50% more than the daily budget on a good day.',
        'The ad runs on LinkedIn only, to the audience chosen: Postiz turns off the LinkedIn Audience Network and audience expansion.',
        'LinkedIn shows the ad only to members whose profile language is the one chosen, and needs an audience of at least 300 members.',
        'A boosted Page post stays on the Page as it is; a new ad is a post shown only as an ad, never on the Page.',
        'Website conversion campaigns need a conversion of the ad account, lead generation campaigns a published lead form.',
        'Results are counted by UTC day; country and region results are approximate and reach six months back by day.',
        // the notice LinkedIn requires wherever its targeting is offered
        // ("Targeting Discrimination Notice", Create and Manage Campaigns)
        'LinkedIn tools may not be used to discriminate based on personal characteristics such as gender, age, race, or ethnicity (https://www.linkedin.com/help/lms/answer/86856).',
      ],
    };
  }

  // the campaigns of a campaign group (ADSET) or the creatives of a campaign
  // (AD), or every one of the ad account without a parent
  async entities(
    accessToken: string,
    account: AdsAccountReference,
    level: 'ADSET' | 'AD',
    parentId: string | undefined,
    range: AdsDateRange
  ): Promise<AdsEntity[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);

    // the parent has to be one of this ad account's
    const parent = parentId
      ? await this.row(
          accessToken,
          account,
          level === 'ADSET' ? 'CAMPAIGN' : 'ADSET',
          parentId
        )
      : undefined;

    if (level === 'ADSET') {
      const [rows, analytics] = await Promise.all([
        this.campaignRows(accessToken, account, {
          status: { values: LinkedinAdsProvider.listedStatuses },
          ...(parent
            ? {
                campaignGroup: {
                  values: [
                    `${LinkedinAdsProvider.levelUrns.CAMPAIGN}${parentId}`,
                  ],
                },
              }
            : {}),
        }),
        this.analytics(accessToken, {
          pivot: 'CAMPAIGN',
          granularity: 'ALL',
          range,
          facet: parent
            ? `campaignGroups=${LinkedinAdsProvider.restli([
                `${LinkedinAdsProvider.levelUrns.CAMPAIGN}${parentId}`,
              ])}`
            : `accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
          reach: true,
        }),
      ]);

      const metrics = new Map(
        analytics.map((row) => [
          LinkedinAdsProvider.idOf(row?.pivotValues?.[0]),
          row,
        ])
      );
      return rows.map((row: any) => {
        const id = LinkedinAdsProvider.idOf(row?.id) || String(row?.id);
        const found = metrics.get(id);
        return LinkedinAdsProvider.entityFrom(
          'ADSET',
          row,
          account.currency,
          found
            ? LinkedinAdsProvider.metrics(
                found,
                LinkedinAdsProvider.resultType(
                  row?.objectiveType,
                  row?.optimizationTargetType
                )
              )
            : undefined
        );
      });
    }

    const campaignUrn = parent
      ? `${LinkedinAdsProvider.levelUrns.ADSET}${parentId}`
      : '';
    const [rows, analytics] = await Promise.all([
      this.search(
        `/adAccounts/${account.externalId}/creatives`,
        `q=criteria&sortOrder=DESCENDING&intendedStatuses=${LinkedinAdsProvider.restli(
          LinkedinAdsProvider.creativeStatuses
        )}${
          campaignUrn
            ? `&campaigns=${LinkedinAdsProvider.restli([campaignUrn])}`
            : ''
        }`,
        accessToken,
        LinkedinAdsProvider.creativesPageSize,
        'FINDER'
      ),
      this.analytics(accessToken, {
        pivot: 'CREATIVE',
        granularity: 'ALL',
        range,
        facet: campaignUrn
          ? `campaigns=${LinkedinAdsProvider.restli([campaignUrn])}`
          : `accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
        reach: true,
      }),
    ]);

    return this.adEntities(
      accessToken,
      account,
      rows,
      new Map(
        analytics.map((row) => [
          LinkedinAdsProvider.idOf(row?.pivotValues?.[0]),
          row,
        ])
      ),
      parent ? [parent] : undefined
    );
  }

  // the creatives' numbers sorted by spend (one row each), then the most
  // spent creatives themselves
  async topAds(
    accessToken: string,
    account: AdsAccountReference,
    range: AdsDateRange,
    limit: number
  ): Promise<AdsEntity[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const analytics = await this.analytics(accessToken, {
      pivot: 'CREATIVE',
      granularity: 'ALL',
      range,
      facet: `accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
    });

    const top = analytics
      .filter(
        (row) =>
          !!LinkedinAdsProvider.idOf(row?.pivotValues?.[0]) &&
          (Number(row?.impressions) > 0 || Number(row?.costInLocalCurrency) > 0)
      )
      .sort(
        (a, b) =>
          Number(b?.costInLocalCurrency || 0) -
          Number(a?.costInLocalCurrency || 0)
      )
      .slice(0, Math.max(0, limit));
    if (!top.length) {
      return [];
    }

    const ids = top.map((row) => LinkedinAdsProvider.idOf(row.pivotValues[0]));
    const rows: any[] = [];
    for (let i = 0; i < ids.length; i += LinkedinAdsProvider.idsPerRequest) {
      rows.push(
        ...(await this.search(
          `/adAccounts/${account.externalId}/creatives`,
          `q=criteria&creatives=${LinkedinAdsProvider.restli(
            ids
              .slice(i, i + LinkedinAdsProvider.idsPerRequest)
              .map((id) => `${LinkedinAdsProvider.levelUrns.AD}${id}`)
          )}`,
          accessToken,
          LinkedinAdsProvider.creativesPageSize,
          'FINDER'
        ))
      );
    }

    const byId = new Map(
      rows.map((row) => [LinkedinAdsProvider.idOf(row?.id), row])
    );
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean);

    return this.adEntities(
      accessToken,
      account,
      ordered,
      new Map(
        top.map((row) => [LinkedinAdsProvider.idOf(row.pivotValues[0]), row])
      )
    );
  }

  async entity(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ): Promise<AdsEntity> {
    return LinkedinAdsProvider.entityFrom(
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
    const set: Record<string, any> = {};

    if (change.status) {
      if (level === 'AD') {
        if (change.status === 'ACTIVE' && row?.review?.status === 'REJECTED') {
          throw new AdsProviderError(
            'LinkedIn rejected this ad, it can not be turned on',
            'POLICY'
          );
        }
        set.intendedStatus = change.status;
      } else {
        set.status = change.status;
      }
    }

    if (change.name !== undefined) {
      if (!change.name.trim()) {
        throw new AdsProviderError('The name can not be empty', 'INVALID');
      }
      set.name = change.name;
    }

    const daily = change.dailyBudget !== undefined;
    const lifetime = change.lifetimeBudget !== undefined;
    if ((daily || lifetime) && level === 'AD') {
      throw new AdsProviderError(
        'An ad has no budget on LinkedIn, change the budget of its campaign',
        'INVALID'
      );
    }
    if (daily) {
      // a campaign group has a daily budget only with dynamic budget
      // optimization, otherwise the daily budgets are its campaigns'
      if (level === 'CAMPAIGN' && !row?.dailyBudget) {
        throw new AdsProviderError(
          'This campaign group has no daily budget, the daily budgets are on its campaigns',
          'INVALID'
        );
      }
      set.dailyBudget = LinkedinAdsProvider.amount(
        change.dailyBudget!,
        account.currency
      );
    }
    if (lifetime) {
      // a campaign group's total budget needs an end date
      if (level === 'CAMPAIGN' && !row?.runSchedule?.end) {
        throw new AdsProviderError(
          'A total budget on a campaign group needs an end date',
          'INVALID'
        );
      }
      set.totalBudget = LinkedinAdsProvider.amount(
        change.lifetimeBudget!,
        account.currency
      );
    }

    if (change.endTime !== undefined) {
      if (level === 'AD') {
        throw new AdsProviderError(
          'An ad has no end date on LinkedIn, change the end date of its campaign',
          'INVALID'
        );
      }
      const start = Number(row?.runSchedule?.start);
      if (change.endTime === null) {
        // a total budget alone runs on a fixed schedule; only a campaign with
        // a daily budget too can run without an end ("Lifetime Pacing")
        if (row?.totalBudget && !(level === 'ADSET' && row?.dailyBudget)) {
          throw new AdsProviderError(
            `A ${
              level === 'CAMPAIGN' ? 'campaign group' : 'campaign'
            } with a total budget needs an end date`,
            'INVALID'
          );
        }
        // the schedule is replaced as a whole: without an end, it runs until
        // it is paused. Nothing to do when it has no end already.
        if (row?.runSchedule?.end) {
          set.runSchedule = { start };
        }
      } else {
        const end = LinkedinAdsProvider.millis(change.endTime);
        if (end <= Date.now() || (start && end <= start)) {
          throw new AdsProviderError(
            'The end date must be in the future and after the start',
            'INVALID'
          );
        }
        // the start is required and can't change, it is sent as it is
        set.runSchedule = { ...(start ? { start } : {}), end };
      }
    }

    if (change.excludeLocations?.length) {
      if (level !== 'ADSET') {
        throw new AdsProviderError(
          'Locations are left out on a LinkedIn campaign',
          'INVALID'
        );
      }
      const current = row?.targetingCriteria || {};
      const facet = LinkedinAdsProvider.facets.locations;
      const added = LinkedinAdsProvider.targetingCriteria({
        locations: change.excludeLocations,
      }).include.and[0].or[facet];
      const excluded: string[] = current?.exclude?.or?.[facet] || [];
      set.targetingCriteria = {
        ...current,
        exclude: {
          or: {
            ...(current?.exclude?.or || {}),
            [facet]: [...new Set([...excluded, ...added])],
          },
        },
      };
    }

    if (!Object.keys(set).length) {
      return;
    }

    await this.request(
      LinkedinAdsProvider.entityPath(account, level, id),
      accessToken,
      {
        method: 'POST',
        restliMethod: 'PARTIAL_UPDATE',
        body: { patch: { $set: set } },
      }
    );
  }

  // the Pages the member can advertise for: Super admins and Sponsored
  // Content posters of a Page. The member's Page roles, with the names and
  // logos, the same read the LinkedIn Page channel makes.
  async identities(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsIdentity[]> {
    LinkedinAdsProvider.accountUrn(account.externalId);
    const rows: any[] = [];
    const count = LinkedinAdsProvider.listPageSize;
    for (let page = 0; page < LinkedinAdsProvider.maxPages; page++) {
      const body = await this.request(
        'https://api.linkedin.com/v2/organizationalEntityAcls',
        accessToken,
        {
          query:
            'q=roleAssignee&state=APPROVED' +
            `&start=${page * count}&count=${count}` +
            '&projection=(paging,elements*(role,organizationalTarget,organizationalTarget~(localizedName,vanityName,logoV2(original~:playableStreams))))',
        }
      );
      const elements = body?.elements || [];
      rows.push(...elements);
      if (elements.length < count) {
        break;
      }
    }

    const pages = new Map<string, AdsIdentity>();
    for (const row of rows) {
      const id = LinkedinAdsProvider.idOf(row?.organizationalTarget);
      if (
        !id ||
        pages.has(id) ||
        !LinkedinAdsProvider.sponsorRoles.includes(row?.role)
      ) {
        continue;
      }
      const organization = row['organizationalTarget~'] || {};
      pages.set(id, {
        id,
        name: organization.localizedName || organization.vanityName || id,
        picture:
          organization.logoV2?.['original~']?.elements?.[0]?.identifiers?.[0]
            ?.identifier || undefined,
        type: 'linkedin',
      });
    }
    return [...pages.values()];
  }

  async searchTargeting(
    accessToken: string,
    account: AdsAccountReference,
    type: 'location' | 'interest' | 'audience',
    query: string
  ): Promise<AdsTargetingOption[]> {
    if (type === 'audience') {
      const search = query.trim().toLowerCase();
      return (await this.segments(accessToken, account))
        .filter(
          (segment) =>
            LinkedinAdsProvider.segmentStatuses.includes(segment.status) &&
            (!search || segment.name.toLowerCase().includes(search))
        )
        .slice(0, 50)
        .map((segment) => ({
          id: segment.id,
          name: segment.name,
          type: segment.type,
          ...(segment.size ? { description: `${segment.size}+ members` } : {}),
        }));
    }

    LinkedinAdsProvider.accountUrn(account.externalId);
    if (!query.trim()) {
      return [];
    }
    const facet =
      type === 'interest'
        ? LinkedinAdsProvider.facets.interests
        : LinkedinAdsProvider.facets.locations;
    const body = await this.request('/adTargetingEntities', accessToken, {
      query:
        'q=typeahead&queryVersion=QUERY_USES_URNS' +
        `&facet=${LinkedinAdsProvider.encode(facet)}` +
        `&query=${LinkedinAdsProvider.encode(query.trim())}` +
        '&locale=(language:en,country:US)',
    });

    // the typeahead doesn't say whether a location is a country, a region or
    // a city
    return (body?.elements || [])
      .filter((row: any) => row?.urn && row?.name)
      .slice(0, 25)
      .map((row: any) => ({
        id: String(row.urn),
        name: String(row.name),
        type,
      }));
  }

  // a campaign group, a campaign and a creative that sponsors a Page post
  // as it is, all PAUSED
  async boost(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsBoostSpec
  ): Promise<AdsCreated> {
    if (
      spec.source.network !== 'linkedin' ||
      spec.source.type !== 'linkedin_post' ||
      !/^urn:li:(share|ugcPost):\d+$/.test(spec.source.id) ||
      !/^\d+$/.test(spec.source.accountId)
    ) {
      throw new AdsProviderError(
        'This post can not be promoted on LinkedIn',
        'INVALID'
      );
    }
    if (!this.capabilities().boost.goals.includes(spec.goal)) {
      throw new AdsProviderError(
        'This goal is not available for a boost',
        'INVALID'
      );
    }
    if (spec.link || spec.callToAction) {
      throw new AdsProviderError(
        'A boosted LinkedIn post keeps its own link and button',
        'INVALID'
      );
    }

    const organization = spec.source.accountId;
    await this.checkIdentity(accessToken, account, organization);

    const post = await this.request(
      `/posts/${LinkedinAdsProvider.encode(spec.source.id)}`,
      accessToken
    );
    if (post?.author !== `urn:li:organization:${organization}`) {
      throw new AdsProviderError(
        'This post was not published by the Page',
        'INVALID'
      );
    }
    if (post?.visibility !== 'PUBLIC' || post?.lifecycleState !== 'PUBLISHED') {
      throw new AdsProviderError(
        'Only a public, published post can be promoted',
        'INVALID'
      );
    }

    const video = String(post?.content?.media?.id || '').startsWith(
      'urn:li:video:'
    );
    if (spec.goal === 'VIDEO_VIEWS' && !video) {
      throw new AdsProviderError(
        'A video views campaign promotes a video post',
        'INVALID'
      );
    }
    // a website visit (or conversion) ad sends people to the post's link
    if (
      (spec.goal === 'TRAFFIC' || spec.goal === 'SALES') &&
      !post?.contentLandingPage &&
      !post?.content?.article?.source
    ) {
      throw new AdsProviderError(
        'This post has no link to send people to, promote it for engagement or brand awareness instead',
        'INVALID'
      );
    }

    const plan = await this.prepare(accessToken, account, {
      ...spec,
      organization,
      video,
    });

    return this.createTree(accessToken, account, plan, (campaign) =>
      this.create(`/adAccounts/${account.externalId}/creatives`, accessToken, {
        campaign,
        name: spec.name,
        intendedStatus: 'PAUSED',
        content: { reference: spec.source.id },
      })
    );
  }

  // a campaign group, a campaign and a creative with a new post shown only
  // as an ad (it never appears on the Page), all PAUSED
  async createCampaign(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsCampaignSpec
  ): Promise<AdsCreated> {
    const organization = spec.creative.identityId;
    await this.checkIdentity(accessToken, account, organization);
    const creative = LinkedinAdsProvider.creativeOf(spec.creative, spec.goal);

    const plan = await this.prepare(accessToken, account, {
      ...spec,
      organization,
      video: creative.media.type === 'video',
    });

    // the media is uploaded before anything is created: a picture LinkedIn
    // refuses leaves nothing half made in the ad account
    const media = await this.uploadMedia(
      accessToken,
      account,
      organization,
      creative.media
    );

    return this.createTree(accessToken, account, plan, (campaign) =>
      this.inlineCreative(accessToken, account, {
        campaign,
        name: spec.name,
        organization,
        creative,
        media,
        leadForm: plan.leadForm,
      })
    );
  }

  // a new ad (a new post shown only as an ad) in a campaign that exists,
  // PAUSED
  async createAd(
    accessToken: string,
    account: AdsAccountReference,
    spec: AdsAdSpec
  ): Promise<AdsCreated> {
    const campaign = await this.row(
      accessToken,
      account,
      'ADSET',
      spec.adSetId
    );
    const status = LinkedinAdsProvider.status('ADSET', campaign);
    if (status === 'ARCHIVED') {
      throw new AdsProviderError('This campaign is archived', 'INVALID');
    }

    const goal = LinkedinAdsProvider.objectiveGoals[campaign?.objectiveType];
    if (!goal) {
      throw new AdsProviderError(
        "Postiz can't add ads to a campaign with this objective",
        'INVALID'
      );
    }
    // a lead generation ad needs its lead form, which a new ad doesn't name
    if (goal === 'LEADS') {
      throw new AdsProviderError(
        'Add ads to a lead generation campaign in LinkedIn Campaign Manager, a new ad needs its lead form',
        'INVALID'
      );
    }

    const organization = spec.creative.identityId;
    await this.checkIdentity(accessToken, account, organization);
    // the campaign's ads are all shown as its Page
    const associated = LinkedinAdsProvider.idOf(campaign?.associatedEntity);
    if (associated && associated !== organization) {
      throw new AdsProviderError(
        "This campaign's ads are shown as another Page, choose that Page",
        'INVALID'
      );
    }

    const creative = LinkedinAdsProvider.creativeOf(spec.creative, goal);
    if (
      campaign?.format === 'SINGLE_VIDEO' &&
      creative.media.type !== 'video'
    ) {
      throw new AdsProviderError('This campaign takes video ads', 'INVALID');
    }

    const media = await this.uploadMedia(
      accessToken,
      account,
      organization,
      creative.media
    );
    const urn = await this.inlineCreative(accessToken, account, {
      campaign: `${LinkedinAdsProvider.levelUrns.ADSET}${spec.adSetId}`,
      name: spec.name,
      organization,
      creative,
      media,
    });
    const id = LinkedinAdsProvider.idOf(urn);
    if (!id) {
      throw new AdsProviderError('LinkedIn did not create the ad');
    }
    return { entities: [{ level: 'AD', id }] };
  }

  // After a create whose answer was lost: the campaign group (with its
  // campaigns and creatives) or the creative of exactly this name created
  // since `since`
  async findCreated(
    accessToken: string,
    account: AdsAccountReference,
    level: 'CAMPAIGN' | 'AD',
    name: string,
    since: string
  ): Promise<AdsCreated | null> {
    const from = LinkedinAdsProvider.millis(since);
    const created = (row: any) =>
      Number(row?.changeAuditStamps?.created?.time ?? row?.createdAt) >= from;

    if (level === 'AD') {
      // newest first, until they are older than `since`
      const path = `/adAccounts/${account.externalId}/creatives`;
      LinkedinAdsProvider.accountUrn(account.externalId);
      let token = '';
      for (let page = 0; page < LinkedinAdsProvider.maxPages; page++) {
        const body = await this.request(path, accessToken, {
          restliMethod: 'FINDER',
          query: `q=criteria&sortOrder=DESCENDING&intendedStatuses=${LinkedinAdsProvider.restli(
            LinkedinAdsProvider.creativeStatuses
          )}&pageSize=${LinkedinAdsProvider.creativesPageSize}${
            token ? `&pageToken=${LinkedinAdsProvider.encode(token)}` : ''
          }`,
        });
        const rows: any[] = body?.elements || [];
        const found = rows.find((row) => row?.name === name && created(row));
        if (found) {
          return {
            entities: [{ level: 'AD', id: LinkedinAdsProvider.idOf(found.id) }],
          };
        }
        token = body?.metadata?.nextPageToken || '';
        if (!token || rows.every((row) => !created(row))) {
          return null;
        }
      }
      return null;
    }

    // what a failed create cleaned up (PENDING_DELETION) is never found again
    const groups = (
      await this.search(
        `/adAccounts/${LinkedinAdsProvider.checkId(
          account.externalId
        )}/adCampaignGroups`,
        `q=search&search=${LinkedinAdsProvider.restli({
          name: { values: [name] },
          status: { values: LinkedinAdsProvider.groupStatuses },
        })}`,
        accessToken,
        LinkedinAdsProvider.pageSize
      )
    )
      .filter((group: any) => group?.name === name && created(group))
      .sort(
        (a: any, b: any) =>
          Number(b?.changeAuditStamps?.created?.time) -
          Number(a?.changeAuditStamps?.created?.time)
      );
    const group = groups[0];
    if (!group) {
      return null;
    }

    const groupId = LinkedinAdsProvider.idOf(group.id) || String(group.id);
    const campaigns = await this.campaignRows(accessToken, account, {
      campaignGroup: {
        values: [`${LinkedinAdsProvider.levelUrns.CAMPAIGN}${groupId}`],
      },
      status: { values: LinkedinAdsProvider.listedStatuses },
    });
    const campaignIds = campaigns
      .map(
        (campaign: any) =>
          LinkedinAdsProvider.idOf(campaign.id) || String(campaign.id)
      )
      .filter(Boolean);
    const creatives = campaignIds.length
      ? await this.search(
          `/adAccounts/${account.externalId}/creatives`,
          `q=criteria&intendedStatuses=${LinkedinAdsProvider.restli(
            LinkedinAdsProvider.creativeStatuses
          )}&campaigns=${LinkedinAdsProvider.restli(
            campaignIds.map(
              (id: string) => `${LinkedinAdsProvider.levelUrns.ADSET}${id}`
            )
          )}`,
          accessToken,
          LinkedinAdsProvider.creativesPageSize,
          'FINDER'
        )
      : [];

    return {
      entities: [
        { level: 'CAMPAIGN', id: groupId },
        ...campaignIds.map((id: string) => ({ level: 'ADSET' as const, id })),
        ...creatives.map((creative: any) => ({
          level: 'AD' as const,
          id: LinkedinAdsProvider.idOf(creative.id),
        })),
      ],
    };
  }

  // LinkedIn's own drawing of an existing ad (Ad Preview API, "Accurate
  // Preview"); a new ad can only be drawn inside a campaign, which a preview
  // doesn't create
  async preview(
    accessToken: string,
    account: AdsAccountReference,
    request: { adId?: string; creative?: AdsCreativeSpec; placement: string }
  ): Promise<AdsPreview> {
    if (!request.adId) {
      throw new AdsProviderError(
        'LinkedIn draws the preview of an ad once it is created',
        'INVALID'
      );
    }
    // only an ad of this ad account
    await this.row(accessToken, account, 'AD', request.adId);

    const body = await this.request('/adPreviews', accessToken, {
      query:
        'q=creative' +
        `&creative=${LinkedinAdsProvider.encode(
          `${LinkedinAdsProvider.levelUrns.AD}${request.adId}`
        )}` +
        `&account=${LinkedinAdsProvider.encode(
          LinkedinAdsProvider.accountUrn(account.externalId)
        )}`,
    });
    const preview = (body?.elements || []).find(
      (element: any) =>
        element?.placement?.linkedin?.contentPresentationType ===
        request.placement
    );
    // LinkedIn sends an iframe of its preview page, valid for 3 hours (read
    // here, never run)
    const frame = new JSDOM(
      String(preview?.preview || '')
    ).window.document.querySelector('iframe');
    const url = frame?.getAttribute('src');
    if (!url) {
      throw new AdsProviderError(
        'LinkedIn has no preview of this ad for this placement',
        'INVALID'
      );
    }
    return { url, height: Number(frame?.getAttribute('height')) || undefined };
  }

  // the members the targeting reaches (Audience Counts API); the profile
  // language chosen with the campaign narrows it further
  async reachEstimate(
    accessToken: string,
    account: AdsAccountReference,
    request: { targeting: AdsTargeting; goal: AdsGoal; budget?: AdsBudget }
  ): Promise<AdsReachEstimate> {
    LinkedinAdsProvider.accountUrn(account.externalId);
    const body = await this.request('/audienceCounts', accessToken, {
      query: `q=targetingCriteriaV2&targetingCriteria=${LinkedinAdsProvider.restli(
        LinkedinAdsProvider.targetingCriteria(request.targeting)
      )}`,
    });
    const total = Number(body?.elements?.[0]?.total);
    if (!Number.isFinite(total)) {
      return {};
    }
    // "this value is 0 when the audience size is less than 300"
    return total > 0 ? { min: total, max: total } : { min: 0, max: 299 };
  }

  async audiences(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsAudience[]> {
    return (await this.segments(accessToken, account)).map((segment) => ({
      id: segment.id,
      name: segment.name,
      type: segment.type,
      ...(segment.size ? { size: segment.size } : {}),
      ready: segment.status === 'READY',
    }));
  }

  // the lead forms of the ad account and of the Pages the member advertises
  // for
  async leadForms(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsLeadForm[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const pages = await this.identities(accessToken, account);

    const owners = [
      { sponsoredAccount: accountUrn },
      ...pages.map((page) => ({
        organization: `urn:li:organization:${page.id}`,
      })),
    ];

    const forms = new Map<string, AdsLeadForm>();
    for (const owner of owners) {
      const rows = await this.pages(
        '/leadForms',
        `q=owner&owner=${LinkedinAdsProvider.restli(owner)}`,
        accessToken,
        LinkedinAdsProvider.listPageSize
      ).catch((err) => {
        // a Page whose forms the member can't read (403, or 404 for what the
        // login can't see) is left out, any other failure is the answer
        if (
          'organization' in owner &&
          err instanceof AdsProviderError &&
          (err.code === 'PERMISSION' || err.code === 'INVALID')
        ) {
          return [] as any[];
        }
        throw err;
      });
      for (const form of rows) {
        const id = String(form?.id ?? '');
        if (!/^\d+$/.test(id) || forms.has(id)) {
          continue;
        }
        forms.set(id, {
          id,
          name: form.name || id,
          status: String(form.state || ''),
          ...(form.owner?.organization
            ? { identityId: LinkedinAdsProvider.idOf(form.owner.organization) }
            : {}),
        });
      }
    }
    return [...forms.values()];
  }

  // the filled forms of one lead form, needs the Lead Sync API product
  // (r_marketing_leadgen_automation). Personal data: never logged.
  async leads(
    accessToken: string,
    account: AdsAccountReference,
    formId: string,
    range: AdsDateRange
  ): Promise<AdsLead[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    LinkedinAdsProvider.checkId(formId);
    if (
      !(await this.leadForms(accessToken, account)).some((f) => f.id === formId)
    ) {
      throw new AdsProviderError(
        'This lead form is not one of the ad account',
        'INVALID'
      );
    }

    const form = await this.request(`/leadForms/${formId}`, accessToken);
    const questions = new Map<string, any>(
      (form?.content?.questions || []).map((question: any) => [
        String(question?.questionId),
        question,
      ])
    );
    const text = (value: any) =>
      typeof value === 'string'
        ? value
        : value?.localized
        ? String(Object.values(value.localized)[0] ?? '')
        : '';

    const start = Date.parse(`${range.from}T00:00:00Z`);
    const end = Date.parse(`${range.to}T00:00:00Z`) + LinkedinAdsProvider.day;
    let rows: any[];
    try {
      rows = await this.pages(
        '/leadFormResponses',
        'q=owner' +
          `&owner=${LinkedinAdsProvider.restli({
            sponsoredAccount: accountUrn,
          })}` +
          '&leadType=(leadType:SPONSORED)' +
          '&limitedToTestLeads=false' +
          `&submittedAtTimeRange=${LinkedinAdsProvider.restli({ start, end })}`,
        accessToken,
        LinkedinAdsProvider.listPageSize
      );
    } catch (err) {
      if (err instanceof AdsProviderError && err.code === 'PERMISSION') {
        throw new AdsProviderError(
          "Reading leads needs LinkedIn's Lead Sync API on the app, and a role on the Page of the form",
          'PERMISSION'
        );
      }
      throw err;
    }

    return rows
      .filter((row) =>
        String(row?.versionedLeadGenFormUrn || '').includes(
          `urn:li:leadGenForm:${formId},`
        )
      )
      .map((row) => {
        const answers: Record<string, string> = {};
        for (const answer of row?.formResponse?.answers || []) {
          const question = questions.get(String(answer?.questionId));
          const key =
            question?.name ||
            text(question?.question) ||
            `question_${answer?.questionId}`;
          const details = answer?.answerDetails || answer?.accepted || {};
          const options =
            question?.questionDetails?.multipleChoiceQuestionDetails?.options ||
            [];
          answers[key] = details.textQuestionAnswer
            ? String(details.textQuestionAnswer.answer ?? '')
            : (details.multipleChoiceAnswer?.options || [])
                .map(
                  (id: any) =>
                    text(options.find((o: any) => o?.id === id)?.text) ||
                    String(id)
                )
                .join(', ');
        }
        return {
          ...answers,
          id: String(row?.id ?? ''),
          createdAt: LinkedinAdsProvider.time(row?.submittedAt) || '',
        };
      });
  }

  // the ad account's conversions (Insight Tag and Conversions API rules)
  async conversionEvents(
    accessToken: string,
    account: AdsAccountReference
  ): Promise<AdsConversionEvent[]> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const rows = await this.pages(
      '/conversions',
      `q=account&account=${LinkedinAdsProvider.encode(accountUrn)}`,
      accessToken,
      LinkedinAdsProvider.listPageSize
    );
    const recent = Date.now() - 30 * LinkedinAdsProvider.day;
    return rows
      .filter((row) => /^\d+$/.test(String(row?.id ?? '')))
      .map((row) => ({
        id: String(row.id),
        name: row.name || String(row.id),
        type: LinkedinAdsProvider.conversionTypes[row.type] || 'CONVERSION',
        ...(row.conversionMethod
          ? {
              source: LinkedinAdsProvider.humanize(
                String(row.conversionMethod)
              ),
            }
          : {}),
        active:
          row.enabled !== false &&
          Math.max(
            Number(row.lastCallbackAt) || 0,
            Number(row.latestFirstPartyCallbackAt) || 0
          ) >= recent,
      }));
  }

  // what is checked before anything is created: the campaign group and
  // campaign of a boost or a new campaign, and what LEADS and SALES count
  private async prepare(
    accessToken: string,
    account: AdsAccountReference,
    launch: {
      name: string;
      goal: AdsGoal;
      budget: AdsBudget;
      schedule: AdsSchedule;
      targeting: AdsTargeting;
      conversion?: AdsConversionSpec;
      declarations?: Record<string, string[]>;
      organization: string;
      video: boolean;
    }
  ) {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const goal = LinkedinAdsProvider.goals[launch.goal];
    if (!goal) {
      throw new AdsProviderError('This goal is not available', 'INVALID');
    }
    if (launch.goal === 'VIDEO_VIEWS' && !launch.video) {
      throw new AdsProviderError(
        'A video views campaign needs a video',
        'INVALID'
      );
    }
    if (!launch.name?.trim()) {
      throw new AdsProviderError('The campaign needs a name', 'INVALID');
    }

    const { locale, language, country, political } =
      LinkedinAdsProvider.declared(launch.declarations);

    // no start: the moment the campaign is created (createTree), after the
    // media is uploaded
    const start = launch.schedule.startTime
      ? LinkedinAdsProvider.millis(launch.schedule.startTime)
      : undefined;
    const end = launch.schedule.endTime
      ? LinkedinAdsProvider.millis(launch.schedule.endTime)
      : undefined;
    if (
      end !== undefined &&
      ((start !== undefined && end <= start) || end <= Date.now())
    ) {
      throw new AdsProviderError(
        'The end date must be in the future and after the start',
        'INVALID'
      );
    }
    if (launch.budget.type === 'LIFETIME' && !end) {
      throw new AdsProviderError(
        'A lifetime budget needs an end date',
        'INVALID'
      );
    }
    const budget = LinkedinAdsProvider.amount(
      launch.budget.amount,
      account.currency
    );

    // a lead generation campaign counts a lead form, a website conversion
    // campaign one of the ad account's conversions
    let leadForm: string | undefined;
    let conversion: string | undefined;
    if (launch.goal === 'LEADS') {
      const formId = launch.conversion?.leadFormId;
      if (!formId) {
        throw new AdsProviderError('Choose the lead form', 'INVALID');
      }
      const form = (await this.leadForms(accessToken, account)).find(
        (f) => f.id === formId
      );
      if (!form || form.status !== 'PUBLISHED') {
        throw new AdsProviderError(
          'Choose a published lead form of the ad account',
          'INVALID'
        );
      }
      // a Page's form only goes with that Page's ads
      if (form.identityId && form.identityId !== launch.organization) {
        throw new AdsProviderError(
          'This lead form belongs to another LinkedIn Page, choose one of the Page the ad is shown as',
          'INVALID'
        );
      }
      leadForm = `urn:li:adForm:${formId}`;
    } else if (launch.goal === 'SALES') {
      const eventId = launch.conversion?.eventId;
      if (!eventId) {
        throw new AdsProviderError('Choose the conversion to count', 'INVALID');
      }
      if (
        !(await this.conversionEvents(accessToken, account)).some(
          (event) => event.id === eventId
        )
      ) {
        throw new AdsProviderError(
          'This conversion is not one of the ad account',
          'INVALID'
        );
      }
      conversion = `urn:lla:llaPartnerConversion:${eventId}`;
    } else if (launch.conversion?.leadFormId || launch.conversion?.eventId) {
      throw new AdsProviderError(
        'Only lead generation and website conversion campaigns count a form or a conversion',
        'INVALID'
      );
    }

    return {
      name: launch.name,
      start,
      end,
      leadForm,
      conversion,
      campaign: {
        account: accountUrn,
        name: launch.name,
        type: 'SPONSORED_UPDATES',
        objectiveType: goal.objective,
        optimizationTargetType: goal.optimization,
        costType: goal.costType,
        // maximum delivery: LinkedIn sets the bids, the unit cost stays at the
        // 0 the docs default it to (a bid is only needed for manual, target
        // or capped bidding)
        unitCost: { amount: '0', currencyCode: account.currency },
        ...(launch.budget.type === 'DAILY'
          ? { dailyBudget: budget }
          : { totalBudget: budget, pacingStrategy: 'LIFETIME' }),
        targetingCriteria: LinkedinAdsProvider.targetingCriteria(
          launch.targeting,
          locale
        ),
        locale: { country, language },
        // on LinkedIn only, to the audience chosen
        offsiteDeliveryEnabled: false,
        audienceExpansionEnabled: false,
        // the Page the ads are shown as
        associatedEntity: `urn:li:organization:${launch.organization}`,
        politicalIntent: political,
        // video campaigns must have their format set when they are created
        ...(launch.video ? { format: 'SINGLE_VIDEO' } : {}),
        status: 'PAUSED',
      },
    };
  }

  // campaign group (no budget) > campaign (budget, schedule, audience) >
  // creative, all PAUSED. A campaign group can only be created ACTIVE or
  // DRAFT ("Create a Campaign Group"); only ACTIVE to PAUSED is a documented
  // change and nothing says a draft group takes paused campaigns, so it is
  // created ACTIVE while still empty (nothing in it can serve) and paused
  // right after. What was created is deleted again when a later step fails.
  private async createTree(
    accessToken: string,
    account: AdsAccountReference,
    plan: Awaited<ReturnType<LinkedinAdsProvider['prepare']>>,
    creative: (campaignUrn: string) => Promise<string>
  ): Promise<AdsCreated> {
    const base = `/adAccounts/${account.externalId}`;
    const created: AdsCreated['entities'] = [];
    // a start is required, no start chosen is now
    const runSchedule = {
      start: plan.start ?? Date.now(),
      ...(plan.end ? { end: plan.end } : {}),
    };

    try {
      const group = LinkedinAdsProvider.idOf(
        await this.create(`${base}/adCampaignGroups`, accessToken, {
          account: plan.campaign.account,
          name: plan.name,
          status: 'ACTIVE',
          runSchedule: { start: runSchedule.start },
        })
      );
      if (!group) {
        throw new AdsProviderError(
          'LinkedIn did not create the campaign group'
        );
      }
      created.push({ level: 'CAMPAIGN', id: group });
      await this.request(`${base}/adCampaignGroups/${group}`, accessToken, {
        method: 'POST',
        restliMethod: 'PARTIAL_UPDATE',
        body: { patch: { $set: { status: 'PAUSED' } } },
      });

      const campaign = LinkedinAdsProvider.idOf(
        await this.create(`${base}/adCampaigns`, accessToken, {
          ...plan.campaign,
          runSchedule,
          campaignGroup: `${LinkedinAdsProvider.levelUrns.CAMPAIGN}${group}`,
        })
      );
      if (!campaign) {
        throw new AdsProviderError('LinkedIn did not create the campaign');
      }
      created.push({ level: 'ADSET', id: campaign });
      const campaignUrn = `${LinkedinAdsProvider.levelUrns.ADSET}${campaign}`;

      // a campaign optimizing for conversions can't be turned on without one
      if (plan.conversion) {
        await this.request(
          `/campaignConversions/${LinkedinAdsProvider.restli({
            campaign: campaignUrn,
            conversion: plan.conversion,
          })}`,
          accessToken,
          {
            method: 'PUT',
            body: { campaign: campaignUrn, conversion: plan.conversion },
          }
        );
      }

      const ad = LinkedinAdsProvider.idOf(await creative(campaignUrn));
      if (!ad) {
        throw new AdsProviderError('LinkedIn did not create the ad');
      }
      created.push({ level: 'AD', id: ad });

      return { entities: created };
    } catch (err) {
      // what isn't a draft is deleted by moving it to PENDING_DELETION
      for (const entity of [...created].reverse()) {
        if (entity.level === 'AD') {
          continue;
        }
        await this.request(
          `${base}/${LinkedinAdsProvider.levelPaths[entity.level]}/${
            entity.id
          }`,
          accessToken,
          {
            method: 'POST',
            restliMethod: 'PARTIAL_UPDATE',
            body: { patch: { $set: { status: 'PENDING_DELETION' } } },
          }
        ).catch(() => undefined);
      }
      throw err;
    }
  }

  // what a new ad shows, checked against what the goal needs
  static creativeOf(spec: AdsCreativeSpec, goal: AdsGoal) {
    if (!spec.media?.length) {
      throw new AdsProviderError(
        'Add an image or a video to the ad',
        'INVALID'
      );
    }
    if (spec.media.length > 1) {
      throw new AdsProviderError(
        'A LinkedIn ad takes one image or one video',
        'INVALID'
      );
    }
    const media = spec.media[0];
    if (!['image', 'video'].includes(media.type)) {
      throw new AdsProviderError(
        'Add an image or a video to the ad',
        'INVALID'
      );
    }
    if (media.thumbnail && media.type !== 'video') {
      throw new AdsProviderError('Only a video takes a thumbnail', 'INVALID');
    }
    if (spec.description?.trim()) {
      throw new AdsProviderError(
        'A LinkedIn ad has no description, only a text and a headline',
        'INVALID'
      );
    }

    // one picture: its headline and link are the ad's
    const pick = (ad?: string, card?: string, label = '') => {
      if (ad?.trim() && card?.trim() && ad.trim() !== card.trim()) {
        throw new AdsProviderError(
          `The ad and its picture have different ${label}s`,
          'INVALID'
        );
      }
      return (ad || card || '').trim();
    };
    const headline = pick(spec.headline, media.headline, 'headline');
    const link = pick(spec.link, media.link, 'link');
    const text = (spec.text || '').trim();

    if (text.length > LinkedinAdsProvider.textLimit) {
      throw new AdsProviderError(
        'The text of a LinkedIn ad is up to 3,000 characters',
        'INVALID'
      );
    }
    if (headline.length > LinkedinAdsProvider.headlineLimit) {
      throw new AdsProviderError(
        'The headline of a LinkedIn ad is up to 200 characters',
        'INVALID'
      );
    }
    if (link && !LinkedinAdsProvider.url(link, ['http:', 'https:'])) {
      throw new AdsProviderError('Invalid link', 'INVALID');
    }
    const callToAction = spec.callToAction || '';
    if (
      callToAction &&
      !LinkedinAdsProvider.callToActions.includes(callToAction)
    ) {
      throw new AdsProviderError(
        'This call to action is not available',
        'INVALID'
      );
    }

    if (goal === 'LEADS') {
      // the button opens the lead form, there is no link
      if (link) {
        throw new AdsProviderError(
          'A lead generation ad opens its lead form, it has no link',
          'INVALID'
        );
      }
      if (!callToAction) {
        throw new AdsProviderError(
          'Choose the button that opens the lead form',
          'INVALID'
        );
      }
    } else {
      // "Required if the campaign creative has the WEBSITE_VISIT objective"
      if ((goal === 'TRAFFIC' || goal === 'SALES') && !link) {
        throw new AdsProviderError(
          'Add the link people are sent to',
          'INVALID'
        );
      }
      if (callToAction && !link) {
        throw new AdsProviderError('A button needs a link', 'INVALID');
      }
    }
    if (goal === 'VIDEO_VIEWS' && media.type !== 'video') {
      throw new AdsProviderError(
        'A video views campaign needs a video',
        'INVALID'
      );
    }

    return { text, headline, link, callToAction, media };
  }

  // a creative with a new post shown only as an ad (Creatives API,
  // action=createInline), PAUSED
  private async inlineCreative(
    accessToken: string,
    account: AdsAccountReference,
    ad: {
      campaign: string;
      name: string;
      organization: string;
      creative: ReturnType<typeof LinkedinAdsProvider.creativeOf>;
      media: string;
      leadForm?: string;
    }
  ) {
    const { creative } = ad;
    return this.create(
      `/adAccounts/${account.externalId}/creatives`,
      accessToken,
      {
        creative: {
          inlineContent: {
            post: {
              adContext: {
                dscAdAccount: LinkedinAdsProvider.accountUrn(
                  account.externalId
                ),
                dscStatus: 'ACTIVE',
              },
              author: `urn:li:organization:${ad.organization}`,
              commentary: LinkedinAdsProvider.littleText(creative.text),
              visibility: 'PUBLIC',
              lifecycleState: 'PUBLISHED',
              isReshareDisabledByAuthor: false,
              ...(creative.link && !ad.leadForm
                ? { contentLandingPage: creative.link }
                : {}),
              ...(creative.callToAction && !ad.leadForm
                ? { contentCallToActionLabel: creative.callToAction }
                : {}),
              content: {
                media: {
                  id: ad.media,
                  ...(creative.headline ? { title: creative.headline } : {}),
                },
              },
            },
          },
          campaign: ad.campaign,
          name: ad.name,
          intendedStatus: 'PAUSED',
          ...(ad.leadForm
            ? {
                leadgenCallToAction: {
                  destination: ad.leadForm,
                  label: creative.callToAction,
                },
              }
            : {}),
        },
      },
      'action=createInline'
    );
  }

  // the image or video of a new ad, uploaded as the Page that shows it, once
  // LinkedIn finished processing it
  private async uploadMedia(
    accessToken: string,
    account: AdsAccountReference,
    organization: string,
    media: AdsCreativeMedia
  ) {
    if (
      !/^https?:\/\//.test(media.url || '') ||
      !isAllowedUploadPath(media.url)
    ) {
      throw new AdsProviderError('Invalid media', 'INVALID');
    }
    const owner = `urn:li:organization:${organization}`;
    const library = {
      associatedAccount: LinkedinAdsProvider.accountUrn(account.externalId),
      assetName: 'Postiz',
    };

    if (media.type === 'image') {
      const bytes = await this.download(
        media.url,
        LinkedinAdsProvider.maxImageBytes,
        'LinkedIn takes images up to 5 MB'
      );
      const init = await this.request('/images', accessToken, {
        method: 'POST',
        query: 'action=initializeUpload',
        body: {
          initializeUploadRequest: { owner, mediaLibraryMetadata: library },
        },
      });
      const image = String(init?.value?.image || '');
      if (!image || !init?.value?.uploadUrl) {
        throw new AdsProviderError('LinkedIn did not accept the image');
      }
      await this.upload(init.value.uploadUrl, accessToken, bytes);
      await this.waitForMedia(accessToken, 'images', image);
      return image;
    }

    const size = await this.mediaSize(media.url);
    if (
      size < LinkedinAdsProvider.minVideoBytes ||
      size > LinkedinAdsProvider.maxVideoBytes
    ) {
      throw new AdsProviderError(
        'LinkedIn takes MP4 videos from 75 KB to 500 MB',
        'INVALID'
      );
    }
    const thumbnail = media.thumbnail
      ? await this.download(
          media.thumbnail,
          LinkedinAdsProvider.maxImageBytes,
          'The thumbnail of the video is up to 5 MB'
        )
      : undefined;

    const init = await this.request('/videos', accessToken, {
      method: 'POST',
      query: 'action=initializeUpload',
      body: {
        initializeUploadRequest: {
          owner,
          fileSizeBytes: size,
          uploadCaptions: false,
          uploadThumbnail: !!thumbnail,
        },
      },
    });
    const video = String(init?.value?.video || '');
    const parts: any[] = init?.value?.uploadInstructions || [];
    if (!video || !parts.length) {
      throw new AdsProviderError('LinkedIn did not accept the video');
    }
    // the thumbnail chosen is never dropped
    if (thumbnail && !init?.value?.thumbnailUploadUrl) {
      throw new AdsProviderError(
        'LinkedIn did not accept the thumbnail of the video'
      );
    }

    // the parts LinkedIn asks for (4 MB each), read one at a time so the
    // video is never held in memory whole
    const etags: string[] = [];
    for (const part of parts) {
      const first = Number(part.firstByte);
      const last = Number(part.lastByte);
      const bytes = await this.mediaPart(media.url, first, last, size);
      const etag = await this.upload(part.uploadUrl, accessToken, bytes);
      // finalizeUpload needs every part's etag
      if (!etag) {
        throw new AdsProviderError('LinkedIn did not accept the video');
      }
      etags.push(etag);
    }
    if (thumbnail) {
      await this.upload(init.value.thumbnailUploadUrl, accessToken, thumbnail);
    }
    await this.request('/videos', accessToken, {
      method: 'POST',
      query: 'action=finalizeUpload',
      body: {
        finalizeUploadRequest: {
          video,
          uploadToken: init?.value?.uploadToken || '',
          uploadedPartIds: etags,
        },
      },
    });
    await this.waitForMedia(accessToken, 'videos', video);
    return video;
  }

  // an image or a video can be used once LinkedIn says it is AVAILABLE
  private async waitForMedia(
    accessToken: string,
    kind: 'images' | 'videos',
    urn: string
  ) {
    const label = kind === 'images' ? 'image' : 'video';
    for (let check = 0; check < LinkedinAdsProvider.mediaChecks; check++) {
      const media = await this.request(
        `/${kind}/${LinkedinAdsProvider.encode(urn)}`,
        accessToken
      );
      if (media?.status === 'AVAILABLE') {
        return;
      }
      if (media?.status === 'PROCESSING_FAILED') {
        throw new AdsProviderError(
          `LinkedIn could not process the ${label}${
            media?.processingFailureReason
              ? `: ${media.processingFailureReason}`
              : ''
          }`,
          'INVALID'
        );
      }
      await timer(LinkedinAdsProvider.mediaInterval);
    }
    throw new AdsProviderError(
      `LinkedIn is still processing the ${label}, please try again in a few minutes`,
      'OTHER',
      true
    );
  }

  // a whole file of the media library, up to `max` bytes. The url is
  // user-influenced, it goes through the SSRF-safe dispatcher.
  private async download(url: string, max: number, tooLarge: string) {
    if (!/^https?:\/\//.test(url || '') || !isAllowedUploadPath(url)) {
      throw new AdsProviderError('Invalid media', 'INVALID');
    }
    let bytes: Buffer;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      if (!response.ok) {
        throw new Error('unreadable');
      }
      if (Number(response.headers.get('content-length')) > max) {
        await response.body?.cancel().catch(() => undefined);
        throw new AdsProviderError(tooLarge, 'INVALID');
      }
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (err) {
      if (err instanceof AdsProviderError) {
        throw err;
      }
      throw new AdsProviderError(
        'The media of the ad could not be loaded',
        'OTHER',
        true
      );
    }
    if (bytes.length > max) {
      throw new AdsProviderError(tooLarge, 'INVALID');
    }
    return bytes;
  }

  private async mediaSize(url: string) {
    try {
      const head = await fetch(url, {
        method: 'HEAD',
        headers: { 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      const size = Number(head.headers.get('content-length'));
      if (!head.ok || !Number.isFinite(size) || size <= 0) {
        throw new Error('no size');
      }
      return size;
    } catch (err) {
      throw new AdsProviderError(
        'The video of the ad could not be loaded',
        'OTHER',
        true
      );
    }
  }

  // bytes first to last of the video; a server that ignores the range would
  // send the whole file, that is refused
  private async mediaPart(
    url: string,
    first: number,
    last: number,
    size: number
  ) {
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) {
      throw new AdsProviderError('LinkedIn did not accept the video');
    }
    try {
      const response = await fetch(url, {
        headers: {
          Range: `bytes=${first}-${last}`,
          'accept-encoding': 'identity',
        },
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout),
        dispatcher: getSsrfSafeDispatcher(),
      } as any);
      const whole = response.status === 200 && first === 0 && last === size - 1;
      if (response.status !== 206 && !whole) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('no range');
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length !== last - first + 1) {
        throw new Error('short read');
      }
      return bytes;
    } catch (err) {
      throw new AdsProviderError(
        'The video of the ad could not be read, please try again',
        'OTHER',
        true
      );
    }
  }

  // PUT to an upload URL LinkedIn gave, the etag identifies a video part
  private async upload(url: string, accessToken: string, bytes: Buffer) {
    const host = LinkedinAdsProvider.url(url, ['https:'])?.hostname || '';
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
      throw new AdsProviderError('LinkedIn did not accept the media');
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
        },
        body: bytes,
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout * 4),
      });
    } catch (err) {
      throw new AdsProviderError(
        'LinkedIn did not answer, please try again',
        'OTHER',
        true
      );
    }
    if (!response.ok) {
      throw LinkedinAdsProvider.error(
        response.status,
        await response.json().catch(() => ({}))
      );
    }
    return response.headers.get('etag') || '';
  }

  // the creatives as entities, with their numbers (the result is their
  // campaign's) and what they show
  private async adEntities(
    accessToken: string,
    account: AdsAccountReference,
    rows: any[],
    metrics: Map<string, any>,
    campaigns?: any[]
  ) {
    const parents =
      campaigns ||
      (await this.campaignsById(
        accessToken,
        account,
        rows.map((row) => LinkedinAdsProvider.idOf(row?.campaign))
      ));
    const byCampaign = new Map(
      parents.map((campaign: any) => [
        LinkedinAdsProvider.idOf(campaign?.id) || String(campaign?.id),
        campaign,
      ])
    );
    const previews = await this.creativePreviews(accessToken, rows);

    return rows.map((row) => {
      const id = LinkedinAdsProvider.idOf(row?.id);
      const campaign = byCampaign.get(LinkedinAdsProvider.idOf(row?.campaign));
      const found = metrics.get(id);
      return LinkedinAdsProvider.entityFrom(
        'AD',
        row,
        account.currency,
        found
          ? LinkedinAdsProvider.metrics(
              found,
              LinkedinAdsProvider.resultType(
                campaign?.objectiveType,
                campaign?.optimizationTargetType
              )
            )
          : undefined,
        previews.get(id) || {
          url: LinkedinAdsProvider.postUrl(LinkedinAdsProvider.reference(row)),
        }
      );
    });
  }

  // what the creatives show: their posts (text, headline, link, button) and
  // the picture of each post's image or video
  private async creativePreviews(accessToken: string, creatives: any[]) {
    const previews = new Map<string, AdsCreativePreview>();
    const references = [
      ...new Set(
        creatives
          .map((creative) => LinkedinAdsProvider.reference(creative))
          .filter((reference) => /^urn:li:(share|ugcPost):\d+$/.test(reference))
      ),
    ];

    const posts = await this.batch(accessToken, '/posts', references);
    const media = Object.values(posts)
      .map((post: any) => String(post?.content?.media?.id || ''))
      .filter(Boolean);
    const [images, videos] = await Promise.all([
      this.batch(
        accessToken,
        '/images',
        media.filter((id) => id.startsWith('urn:li:image:'))
      ),
      this.batch(
        accessToken,
        '/videos',
        media.filter((id) => id.startsWith('urn:li:video:'))
      ),
    ]);

    for (const creative of creatives) {
      const reference = LinkedinAdsProvider.reference(creative);
      const post: any = posts[reference];
      const mediaId = String(post?.content?.media?.id || '');
      const video = mediaId.startsWith('urn:li:video:');
      const picture = video
        ? videos[mediaId]?.thumbnail
        : images[mediaId]?.downloadUrl;
      const article = post?.content?.article;
      previews.set(LinkedinAdsProvider.idOf(creative?.id), {
        thumbnail: picture || article?.thumbnail || undefined,
        image: picture || undefined,
        video,
        text: post?.commentary || undefined,
        headline: post?.content?.media?.title || article?.title || undefined,
        url: LinkedinAdsProvider.postUrl(reference),
        link: post?.contentLandingPage || article?.source || undefined,
        callToAction: post?.contentCallToActionLabel || undefined,
        ...(post?.content?.multiImage?.images?.length
          ? { cards: post.content.multiImage.images.length }
          : {}),
      });
    }
    return previews;
  }

  // several posts, images or videos by URN (BATCH_GET); one LinkedIn can't
  // read leaves the others
  private async batch(accessToken: string, path: string, urns: string[]) {
    const results: Record<string, any> = {};
    for (let i = 0; i < urns.length; i += LinkedinAdsProvider.idsPerRequest) {
      try {
        const body = await this.request(path, accessToken, {
          query: `ids=${LinkedinAdsProvider.restli(
            urns.slice(i, i + LinkedinAdsProvider.idsPerRequest)
          )}`,
        });
        Object.assign(results, body?.results || {});
      } catch (err) {
        if (err instanceof AdsTokenError) {
          throw err;
        }
      }
    }
    return results;
  }

  // the campaigns of the ad account matching a search
  private async campaignRows(
    accessToken: string,
    account: AdsAccountReference,
    search: Record<string, any>
  ) {
    LinkedinAdsProvider.accountUrn(account.externalId);
    return this.search(
      `/adAccounts/${account.externalId}/adCampaigns`,
      `q=search&search=${LinkedinAdsProvider.restli(search)}`,
      accessToken,
      LinkedinAdsProvider.pageSize
    );
  }

  private async campaignsById(
    accessToken: string,
    account: AdsAccountReference,
    ids: string[]
  ) {
    const unique = [...new Set(ids.filter(Boolean))];
    const rows: any[] = [];
    for (let i = 0; i < unique.length; i += LinkedinAdsProvider.idsPerRequest) {
      rows.push(
        ...(await this.campaignRows(accessToken, account, {
          id: {
            values: unique
              .slice(i, i + LinkedinAdsProvider.idsPerRequest)
              .map((id) => `${LinkedinAdsProvider.levelUrns.ADSET}${id}`),
          },
        }))
      );
    }
    return rows;
  }

  // the ad account's matched audiences (adSegments, readable with r_ads), the
  // targeting facet in the id
  private async segments(accessToken: string, account: AdsAccountReference) {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    const rows = await this.pages(
      '/adSegments',
      `q=accounts&accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
      accessToken,
      LinkedinAdsProvider.listPageSize
    );
    return rows
      .filter((row) => /^\d+$/.test(String(row?.id ?? '')))
      .map((row) => {
        const type = String(row.type || '');
        const facet =
          LinkedinAdsProvider.segmentFacets[type] || 'audienceMatchingSegments';
        return {
          id: `${facet}:urn:li:adSegment:${row.id}`,
          name: String(row.name || row.id),
          type:
            LinkedinAdsProvider.segmentTypes[type] ||
            type.toLowerCase() ||
            'audience',
          status: String(row.status || ''),
          size: Number(row.approximateMemberCount) || undefined,
        };
      });
  }

  // the member can show ads as the Page
  private async checkIdentity(
    accessToken: string,
    account: AdsAccountReference,
    organization: string
  ) {
    if (!/^\d+$/.test(organization || '')) {
      throw new AdsProviderError(
        'Choose the LinkedIn Page to post as',
        'INVALID'
      );
    }
    const pages = await this.identities(accessToken, account);
    if (!pages.some((page) => page.id === organization)) {
      throw new AdsProviderError(
        "Your LinkedIn login can't advertise for this Page, it needs the Page's Super admin or Sponsored Content poster role",
        'PERMISSION'
      );
    }
  }

  // which rows a results() call reads: the pivot and the facet, the creative
  // to keep (there is no creative facet: a creative is read with its
  // campaign's) and what its campaign counts as a result
  private async scope(
    accessToken: string,
    account: AdsAccountReference,
    options: AdsResultsOptions
  ): Promise<{
    pivot: string;
    facet: string;
    urn?: string;
    resultType?: AdsMetrics['resultType'];
  }> {
    const accountUrn = LinkedinAdsProvider.accountUrn(account.externalId);
    if (!options.level || !options.entityId) {
      return {
        pivot: 'ACCOUNT',
        facet: `accounts=${LinkedinAdsProvider.restli([accountUrn])}`,
      };
    }

    const row = await this.row(
      accessToken,
      account,
      options.level,
      options.entityId
    );
    if (options.level === 'CAMPAIGN') {
      const urn = `${LinkedinAdsProvider.levelUrns.CAMPAIGN}${options.entityId}`;
      return {
        pivot: 'CAMPAIGN_GROUP',
        facet: `campaignGroups=${LinkedinAdsProvider.restli([urn])}`,
        urn,
        resultType: LinkedinAdsProvider.resultType(row?.objectiveType),
      };
    }
    if (options.level === 'ADSET') {
      const urn = `${LinkedinAdsProvider.levelUrns.ADSET}${options.entityId}`;
      return {
        pivot: 'CAMPAIGN',
        facet: `campaigns=${LinkedinAdsProvider.restli([urn])}`,
        urn,
        resultType: LinkedinAdsProvider.resultType(
          row?.objectiveType,
          row?.optimizationTargetType
        ),
      };
    }

    const campaignId = LinkedinAdsProvider.idOf(row?.campaign);
    const campaign = campaignId
      ? await this.row(accessToken, account, 'ADSET', campaignId)
      : undefined;
    return {
      pivot: 'CREATIVE',
      facet: `campaigns=${LinkedinAdsProvider.restli([
        `${LinkedinAdsProvider.levelUrns.ADSET}${campaignId}`,
      ])}`,
      urn: `${LinkedinAdsProvider.levelUrns.AD}${options.entityId}`,
      resultType: LinkedinAdsProvider.resultType(
        campaign?.objectiveType,
        campaign?.optimizationTargetType
      ),
    };
  }

  // The numbers split by one breakdown, for the whole range. An ad is split
  // with its campaign's statistics (creative and the breakdown together),
  // which take device and placement only. Country and region are kept by day
  // for six months.
  private async breakdown(
    accessToken: string,
    range: AdsDateRange,
    scope: Awaited<ReturnType<LinkedinAdsProvider['scope']>>,
    by: AdsBreakdown
  ): Promise<AdsResults['breakdown']> {
    const pivot = LinkedinAdsProvider.breakdowns[by];
    if (!pivot) {
      throw new AdsProviderError(
        "LinkedIn can't split results this way",
        'INVALID'
      );
    }
    const demographic = pivot.startsWith('MEMBER_');
    if (
      demographic &&
      Date.parse(`${range.from}T00:00:00Z`) <
        Date.now() -
          LinkedinAdsProvider.demographicDays * LinkedinAdsProvider.day
    ) {
      throw new AdsProviderError(
        'LinkedIn splits results by country and region for the last six months',
        'INVALID'
      );
    }
    if (scope.pivot === 'CREATIVE' && demographic) {
      throw new AdsProviderError(
        "LinkedIn splits an ad's results by device or placement only",
        'INVALID'
      );
    }

    const rows = await this.analytics(accessToken, {
      pivot: scope.pivot === 'CREATIVE' ? ['CREATIVE', pivot] : pivot,
      granularity: 'ALL',
      range,
      facet: scope.facet,
      // conversions aren't given with the device pivot, their value not with
      // demographics
      without:
        pivot === 'IMPRESSION_DEVICE_TYPE'
          ? ['externalWebsiteConversions', 'conversionValueInLocalCurrency']
          : demographic
          ? ['conversionValueInLocalCurrency']
          : [],
    });

    const values = rows
      .filter(
        (row) =>
          scope.pivot !== 'CREATIVE' || row?.pivotValues?.[0] === scope.urn
      )
      .map((row) => ({
        key: String(
          row?.pivotValues?.[scope.pivot === 'CREATIVE' ? 1 : 0] ?? ''
        ),
        row,
      }))
      .filter((value) => value.key);

    const names = demographic
      ? await this.names(
          accessToken,
          values.map((value) => value.key)
        )
      : {};

    return {
      by,
      rows: values
        .map(({ key, row }) => ({
          key,
          label:
            names[key] ||
            (pivot === 'PLACEMENT_NAME'
              ? LinkedinAdsProvider.placementLabels[key]
              : undefined) ||
            LinkedinAdsProvider.humanize(key) ||
            key,
          ...LinkedinAdsProvider.metrics(row, scope.resultType),
        }))
        .sort((a, b) => b.spend - a.spend),
    };
  }

  // the names of geo URNs (Ad Targeting Entities, q=urns)
  private async names(accessToken: string, urns: string[]) {
    const names: Record<string, string> = {};
    const unique = [
      ...new Set(urns.filter((urn) => urn.startsWith('urn:li:geo:'))),
    ];
    for (let i = 0; i < unique.length; i += LinkedinAdsProvider.idsPerRequest) {
      try {
        const body = await this.request('/adTargetingEntities', accessToken, {
          query:
            'q=urns&queryVersion=QUERY_USES_URNS' +
            `&urns=${LinkedinAdsProvider.restli(
              unique.slice(i, i + LinkedinAdsProvider.idsPerRequest)
            )}` +
            '&locale=(language:en,country:US)',
        });
        for (const element of body?.elements || []) {
          if (element?.urn && element?.name) {
            names[String(element.urn)] = String(element.name);
          }
        }
      } catch (err) {
        if (err instanceof AdsTokenError) {
          throw err;
        }
        // shown by their URN
      }
    }
    return names;
  }

  // One Ad Analytics query (analytics finder, or the statistics finder for
  // two pivots). There are no pages: a query returns up to 15,000 rows.
  private async analytics(
    accessToken: string,
    query: {
      pivot: string | string[];
      granularity: 'ALL' | 'DAILY';
      range: AdsDateRange;
      facet: string;
      reach?: boolean;
      without?: string[];
    }
  ): Promise<any[]> {
    const fields = [
      ...LinkedinAdsProvider.metricFields.filter(
        (field) => !(query.without || []).includes(field)
      ),
      ...(query.reach &&
      LinkedinAdsProvider.days(query.range) <= LinkedinAdsProvider.reachDays
        ? ['approximateMemberReach']
        : []),
    ];
    const pivot = Array.isArray(query.pivot)
      ? `q=statistics&pivots=${LinkedinAdsProvider.restli(query.pivot)}`
      : `q=analytics&pivot=${query.pivot}`;

    const body = await this.request('/adAnalytics', accessToken, {
      query:
        `${pivot}&timeGranularity=${query.granularity}` +
        `&dateRange=${LinkedinAdsProvider.dateRange(query.range)}` +
        `&${query.facet}&fields=${fields.join(',')}`,
    });
    const rows: any[] = body?.elements || [];
    if (rows.length >= LinkedinAdsProvider.maxRows) {
      throw new AdsProviderError(
        'LinkedIn has too many results for this range, choose a shorter one',
        'INVALID'
      );
    }
    return rows;
  }

  // a campaign group, campaign or creative of the ad account as LinkedIn
  // returns it
  private async row(
    accessToken: string,
    account: AdsAccountReference,
    level: AdsLevel,
    id: string
  ) {
    const row = await this.request(
      LinkedinAdsProvider.entityPath(account, level, id),
      accessToken
    );
    // the login may reach other ad accounts, a change only ever touches the
    // one it was made for
    if (
      row?.account &&
      row.account !== LinkedinAdsProvider.accountUrn(account.externalId)
    ) {
      throw new AdsProviderError(
        'This is not part of the ad account',
        'INVALID'
      );
    }
    return row;
  }

  // the member behind a token (Profile API, r_basicprofile)
  private async details(
    token: any,
    refreshToken: string
  ): Promise<AdsAuthDetails> {
    const accessToken = String(token?.access_token || '');
    if (!accessToken) {
      throw new AdsProviderError('LinkedIn did not return a token');
    }
    const me = await this.request(
      'https://api.linkedin.com/v2/me',
      accessToken,
      {
        query:
          'projection=(id,localizedFirstName,localizedLastName,profilePicture(displayImage~:playableStreams))',
      }
    );
    if (!me?.id) {
      throw new AdsProviderError('Could not load the LinkedIn profile');
    }
    const pictures: any[] =
      me.profilePicture?.['displayImage~']?.elements || [];

    return {
      id: String(me.id),
      name:
        [me.localizedFirstName, me.localizedLastName]
          .filter(Boolean)
          .join(' ') || String(me.id),
      picture:
        pictures[pictures.length - 1]?.identifiers?.[0]?.identifier || '',
      accessToken,
      // a refresh returns the same refresh token, the old one is kept
      // otherwise
      refreshToken: token.refresh_token || refreshToken,
      expiresIn: Number(token.expires_in) || 60 * 24 * 60 * 60,
      // space separated
      scopes: String(token.scope || '')
        .split(/[\s,]+/)
        .filter(Boolean),
    };
  }

  private async token(params: Record<string, string>) {
    let response: Response;
    try {
      response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          ...params,
          client_id: LinkedinAdsProvider.clientId(),
          client_secret: LinkedinAdsProvider.clientSecret(),
        }),
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'LinkedIn did not answer, please try again',
        'OTHER',
        true
      );
    }

    const body = await response.json().catch(() => ({}));
    if (response.ok && body?.access_token) {
      return body;
    }
    // an expired or revoked refresh token ("The provided authorization grant
    // or refresh token is invalid, expired or revoked") means connecting again
    if (
      params.grant_type === 'refresh_token' &&
      [400, 401].includes(response.status)
    ) {
      throw new AdsTokenError(
        LinkedinAdsProvider.message(body) || 'Invalid refresh token'
      );
    }
    throw LinkedinAdsProvider.error(response.status, body);
  }

  // search finders page with a cursor (pageSize, metadata.nextPageToken)
  private async search(
    path: string,
    query: string,
    accessToken: string,
    pageSize: number,
    restliMethod?: string
  ) {
    const rows: any[] = [];
    let token = '';
    for (let page = 0; page < LinkedinAdsProvider.maxPages; page++) {
      const body = await this.request(path, accessToken, {
        restliMethod,
        query: `${query}&pageSize=${pageSize}${
          token ? `&pageToken=${LinkedinAdsProvider.encode(token)}` : ''
        }`,
      });
      rows.push(...(body?.elements || []));
      token = body?.metadata?.nextPageToken || '';
      if (!token) {
        break;
      }
    }
    if (token) {
      throw AdsProviderAbstract.incompleteList();
    }
    return rows;
  }

  // the other finders page with start and count
  private async pages(
    path: string,
    query: string,
    accessToken: string,
    count: number
  ) {
    const rows: any[] = [];
    for (let page = 0; page < LinkedinAdsProvider.maxPages; page++) {
      const body = await this.request(path, accessToken, {
        query: `${query}&start=${page * count}&count=${count}`,
      });
      const elements: any[] = body?.elements || [];
      rows.push(...elements);
      const total = Number(body?.paging?.total);
      if (
        elements.length < count ||
        (Number.isFinite(total) && total > 0 && rows.length >= total)
      ) {
        return rows;
      }
    }
    throw AdsProviderAbstract.incompleteList();
  }

  // a create answers 201 with the new id in the x-restli-id header
  private async create(
    path: string,
    accessToken: string,
    body: any,
    query?: string
  ): Promise<string> {
    const { body: answer, id } = await this.send(
      `${LinkedinAdsProvider.api}${path}${query ? `?${query}` : ''}`,
      accessToken,
      { method: 'POST', body }
    );
    return String(id || answer?.id || answer?.value?.id || answer?.value || '');
  }

  private async request(
    path: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      // already in Rest.li 2.0 syntax, encoded
      query?: string;
      body?: any;
      restliMethod?: string;
    } = {}
  ) {
    const url = path.startsWith('https://')
      ? path
      : `${LinkedinAdsProvider.api}${path}`;
    const { body } = await this.send(
      `${url}${options.query ? `?${options.query}` : ''}`,
      accessToken,
      options
    );
    return body;
  }

  // One attempt per call, the retries are the caller's
  private async send(
    url: string,
    accessToken: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      body?: any;
      restliMethod?: string;
    }
  ): Promise<{ body: any; id: string }> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'LinkedIn-Version': LinkedinAdsProvider.version,
          'X-Restli-Protocol-Version': '2.0.0',
          ...(options.restliMethod
            ? { 'X-RestLi-Method': options.restliMethod }
            : {}),
          ...(options.body !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
        },
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
        signal: AbortSignal.timeout(LinkedinAdsProvider.timeout),
      });
    } catch (err) {
      throw new AdsProviderError(
        'LinkedIn did not answer, please try again',
        'OTHER',
        true
      );
    }

    // a create or an update can answer without a body
    const body = await response.json().catch(() => ({}));
    if (response.ok) {
      return { body, id: response.headers.get('x-restli-id') || '' };
    }
    throw LinkedinAdsProvider.error(response.status, body);
  }

  // errors come as { message, serviceErrorCode, status } and, for the ads
  // entities, errorDetails.inputErrors with the field that was refused
  static message(body: any): string {
    const input = body?.errorDetails?.inputErrors?.[0];
    return (
      input?.description ||
      body?.message ||
      body?.error_description ||
      (typeof body?.error === 'string' ? body.error : '') ||
      ''
    );
  }

  static error(status: number, body: any) {
    const message = LinkedinAdsProvider.message(body);
    // expired or revoked token
    if (status === 401) {
      return new AdsTokenError(message || 'Invalid token');
    }
    // daily application and member limits, reset at midnight UTC
    if (status === 429) {
      return new AdsProviderError(
        'LinkedIn limits how often ads can be read and changed, please try again later',
        'RATE_LIMITED'
      );
    }
    if (status === 403) {
      return new AdsProviderError(
        `LinkedIn refused${
          message ? ` (${message})` : ''
        }: the login needs a role on the ad account (or the Page), and the app LinkedIn's Advertising API`,
        'PERMISSION'
      );
    }
    // the ads APIs answer 404 for something the login can't see
    if (status === 400 || status === 404 || status === 422) {
      return new AdsProviderError(
        message || 'LinkedIn refused the request',
        'INVALID'
      );
    }
    // LinkedIn's own failures (5xx) pass, the same call can be made again
    return new AdsProviderError(
      message || 'LinkedIn refused the request',
      'OTHER',
      status >= 500
    );
  }
}
