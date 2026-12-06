import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// What the network sent back to the connect page
export class AdsConnectDto {
  @IsString()
  @IsDefined()
  @MaxLength(2000)
  code: string;

  @IsString()
  @IsDefined()
  @MaxLength(100)
  state: string;
}

// The ad accounts of a connection the organization wants to manage
export class AdsSelectAccountsDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  ids: string[];
}

// Days in the ad account's timezone, both included
export class AdsDateRangeDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDefined()
  from: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDefined()
  to: string;
}

// The numbers of the ad account, or of one campaign, ad set or ad, split
// by a breakdown, per day or per week
export class AdsResultsQueryDto extends AdsDateRangeDto {
  @IsOptional()
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level?: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityId?: string;

  @IsOptional()
  @IsIn([
    'AGE',
    'GENDER',
    'COUNTRY',
    'REGION',
    'PLACEMENT',
    'DEVICE',
    'PLATFORM',
  ])
  breakdown?:
    | 'AGE'
    | 'GENDER'
    | 'COUNTRY'
    | 'REGION'
    | 'PLACEMENT'
    | 'DEVICE'
    | 'PLATFORM';

  @IsOptional()
  @IsIn(['day', 'week'])
  timeIncrement?: 'day' | 'week';
}

// The ad sets of a campaign, the ads of an ad set, or (without a parent)
// every ad set or ad of the ad account
export class AdsEntitiesDto extends AdsDateRangeDto {
  @IsIn(['ADSET', 'AD'])
  level: 'ADSET' | 'AD';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  parentId?: string;
}

export class AdsTargetingSearchDto {
  @IsIn(['location', 'interest', 'audience'])
  type: 'location' | 'interest' | 'audience';

  // may be empty for audiences: all of them
  @IsString()
  @IsDefined()
  @MaxLength(100)
  q: string;
}

export class AdsChangesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  adAccountId?: string;

  // open: still on their way; closed: applied, refused or stopped
  @IsOptional()
  @IsIn(['open', 'closed', 'all'])
  status?: 'open' | 'closed' | 'all';

  // the newest ones up to this many
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  // paging: the changes created before this one's time (the last one of
  // the previous page)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  before?: string;

  // who asked: an agent or a person
  @IsOptional()
  @IsIn(['agent', 'person'])
  actor?: 'agent' | 'person';

  @IsOptional()
  @IsIn([
    'PAUSE',
    'ACTIVATE',
    'SET_BUDGET',
    'ARCHIVE',
    'BOOST_POST',
    'CREATE_CAMPAIGN',
    'CREATE_AD',
    'DUPLICATE',
    'UPDATE',
    'CREATE_AUDIENCE',
  ])
  action?: string;

  @IsOptional()
  @IsIn(['REDUCES_SPEND', 'NO_SPEND', 'ADDS_SPEND', 'DESTRUCTIVE'])
  riskClass?: string;

  // changes proposed together
  @IsOptional()
  @IsString()
  @MaxLength(100)
  groupId?: string;

  // created on or after / before this day (YYYY-MM-DD, UTC)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

// What every proposal may carry besides what it does
export class AdsProposalDto {
  // the same key returns the same change instead of making a second one
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_.:-]+$/)
  @MaxLength(100)
  idempotencyKey?: string;

  // the account check finding it answers (checkId:entityId)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  findingId?: string;

  // why, in one sentence, for whoever approves it
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

// an admin's reason for declining, shown to whoever asked
export class AdsRejectDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Pause, resume or archive a campaign, ad set or ad
export class AdsStatusChangeDto extends AdsProposalDto {
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  entityId: string;

  @IsIn(['ACTIVE', 'PAUSED', 'ARCHIVED'])
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';

  // the applied change this one takes back, refused if the target was
  // changed again since
  @IsOptional()
  @IsString()
  @MaxLength(100)
  undoOf?: string;
}

// In the ad account's currency, main units (the currency's own decimals
// are checked by the service: 2 for most, 0 for JPY, 3 for KWD)
export class AdsBudgetDto {
  @IsIn(['DAILY', 'LIFETIME'])
  type: 'DAILY' | 'LIFETIME';

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100000000)
  amount: number;
}

export class AdsBudgetChangeDto extends AdsBudgetDto {
  // what every proposal may carry (AdsProposalDto)
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_.:-]+$/)
  @MaxLength(100)
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  findingId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsIn(['CAMPAIGN', 'ADSET'])
  level: 'CAMPAIGN' | 'ADSET';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  entityId: string;

  // the budget the amount was worked out from (an account check
  // suggestion's `from`): refused when the budget is another one now
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100000000)
  from?: number;

  // the applied change this one takes back (see AdsStatusChangeDto)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  undoOf?: string;
}

export class AdsScheduleDto {
  @IsOptional()
  @IsDateString()
  startTime?: string;

  @IsOptional()
  @IsDateString()
  endTime?: string;
}

// an option found with the targeting search, kept as the network gave it
export class AdsTargetingOptionDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  id: string;

  @IsString()
  @IsDefined()
  @MaxLength(300)
  name: string;

  @IsString()
  @IsDefined()
  @MaxLength(50)
  type: string;
}

export class AdsTargetingDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  locations: AdsTargetingOptionDto[];

  @IsOptional()
  @IsInt()
  @Min(13)
  @Max(65)
  ageMin?: number;

  @IsOptional()
  @IsInt()
  @Min(13)
  @Max(65)
  ageMax?: number;

  @IsOptional()
  @IsArray()
  @IsIn(['male', 'female'], { each: true })
  genders?: Array<'male' | 'female'>;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  interests?: AdsTargetingOptionDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  excludedLocations?: AdsTargetingOptionDto[];

  // saved audiences, from the targeting search (type audience)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  audiences?: AdsTargetingOptionDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  excludedAudiences?: AdsTargetingOptionDto[];
}

// What LEADS and SALES count: a lead form, or a website conversion event
export class AdsConversionDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  eventId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  leadFormId?: string;
}

// what a new campaign has in common, from a post or from scratch
export class AdsLaunchDto extends AdsProposalDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  name: string;

  @IsIn(['AWARENESS', 'TRAFFIC', 'ENGAGEMENT', 'VIDEO_VIEWS', 'LEADS', 'SALES'])
  goal: string;

  @IsDefined()
  @Type(() => AdsBudgetDto)
  @ValidateNested()
  budget: AdsBudgetDto;

  @IsDefined()
  @Type(() => AdsScheduleDto)
  @ValidateNested()
  schedule: AdsScheduleDto;

  @IsDefined()
  @Type(() => AdsTargetingDto)
  @ValidateNested()
  targeting: AdsTargetingDto;

  // the answers to the network's declarations (capabilities.declarations)
  @IsOptional()
  @IsObject()
  declarations?: Record<string, string[]>;

  // what LEADS and SALES count (capabilities.conversions)
  @IsOptional()
  @Type(() => AdsConversionDto)
  @ValidateNested()
  conversion?: AdsConversionDto;

  // start delivering once created, otherwise it waits paused
  @IsBoolean()
  activate: boolean;
}

export class AdsBoostDto extends AdsLaunchDto {
  // the Postiz post, published or scheduled
  @IsString()
  @IsDefined()
  @MaxLength(100)
  postId: string;

  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(2000)
  link?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  callToAction?: string;
}

export class AdsCardDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  headline?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(2000)
  link?: string;
}

export class AdsCreativeDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  identityId: string;

  @IsString()
  @IsDefined()
  @MaxLength(5000)
  text: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  headline?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true })
  @MaxLength(2000)
  link?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  callToAction?: string;

  // ids of the organization's media library; more than one makes a
  // carousel, up to capabilities.media.max
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  media: string[];

  // a carousel's cards, in the order of media: each card's own headline
  // and link
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @Type(() => AdsCardDto)
  @ValidateNested({ each: true })
  cards?: AdsCardDto[];
}

export class AdsCampaignDto extends AdsLaunchDto {
  @IsDefined()
  @Type(() => AdsCreativeDto)
  @ValidateNested()
  creative: AdsCreativeDto;
}

// A new ad in an ad set that already exists: the ad set keeps its budget,
// schedule and audience
export class AdsAdDto extends AdsProposalDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  name: string;

  // the network's id of the ad set (an X line item, a Pinterest ad group)
  @IsString()
  @IsDefined()
  @Matches(/^[A-Za-z0-9_-]+$/)
  @MaxLength(100)
  adSetId: string;

  @IsDefined()
  @Type(() => AdsCreativeDto)
  @ValidateNested()
  creative: AdsCreativeDto;

  // turn the ad on once created, otherwise it waits paused (networks whose
  // ads have no status ignore it)
  @IsBoolean()
  activate: boolean;
}

// Pause or turn on several campaigns, ad sets or ads at once: one change
// each, proposed together
export class AdsBatchStatusDto {
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  entityIds: string[];

  @IsIn(['ACTIVE', 'PAUSED'])
  status: 'ACTIVE' | 'PAUSED';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  // the first batch's askedAt, for the next ones of the same click: pause
  // everything used since then holds what they turn on for a person
  @IsOptional()
  @IsDateString()
  askedAt?: string;
}

export class AdsApproveManyDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  ids: string[];
}

// Pause everything at once: on one ad account or all of them, only what
// Postiz launched or every running campaign
export class AdsKillSwitchDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  adAccountId?: string;

  @IsIn(['postiz', 'all'])
  scope: 'postiz' | 'all';
}

// A new name, end date or left-out locations of something that exists
export class AdsUpdateDto extends AdsProposalDto {
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  entityId: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  // ISO 8601; null: no end
  @IsOptional()
  @IsDateString()
  endTime?: string | null;

  // true removes the end date (endTime can't be sent as null in a query)
  @IsOptional()
  @IsBoolean()
  removeEndTime?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => AdsTargetingOptionDto)
  @ValidateNested({ each: true })
  excludeLocations?: AdsTargetingOptionDto[];

  // the applied change this one takes back
  @IsOptional()
  @IsString()
  @MaxLength(100)
  undoOf?: string;
}

// A paused copy next to the original
export class AdsDuplicateDto extends AdsProposalDto {
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  entityId: string;

  @IsString()
  @IsDefined()
  @MaxLength(200)
  name: string;
}

// A lookalike of a saved audience in one country
export class AdsLookalikeDto extends AdsProposalDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  name: string;

  @IsString()
  @IsDefined()
  @MaxLength(200)
  sourceAudienceId: string;

  @Matches(/^[A-Z]{2}$/)
  country: string;

  @IsInt()
  @Min(1)
  @Max(10)
  percent: number;
}

// The network's drawing of an existing ad, or of a new one
export class AdsPreviewDto {
  @IsString()
  @IsDefined()
  @MaxLength(100)
  placement: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  adId?: string;

  @IsOptional()
  @Type(() => AdsCreativeDto)
  @ValidateNested()
  creative?: AdsCreativeDto;
}

// How many people a targeting could reach
export class AdsReachDto {
  @IsIn(['AWARENESS', 'TRAFFIC', 'ENGAGEMENT', 'VIDEO_VIEWS', 'LEADS', 'SALES'])
  goal: string;

  @IsDefined()
  @Type(() => AdsTargetingDto)
  @ValidateNested()
  targeting: AdsTargetingDto;

  @IsOptional()
  @Type(() => AdsBudgetDto)
  @ValidateNested()
  budget?: AdsBudgetDto;
}

export class AdsLeadsQueryDto extends AdsDateRangeDto {
  @IsString()
  @IsDefined()
  @MaxLength(200)
  formId: string;
}

export class AdsLibraryQueryDto {
  @IsString()
  @IsDefined()
  @MaxLength(100)
  q: string;

  @Matches(/^[A-Z]{2}$/)
  country: string;
}

// What one AI agent may do with ads
export class AdsAgentAccessDto {
  @IsIn(['STANDARD', 'PROPOSE_ONLY', 'READ_ONLY'])
  level: 'STANDARD' | 'PROPOSE_ONLY' | 'READ_ONLY';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  maxChangesPerDay?: number | null;
}

export class AdsProtectedEntityDto {
  @IsIn(['CAMPAIGN', 'ADSET', 'AD'])
  level: 'CAMPAIGN' | 'ADSET' | 'AD';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  id: string;

  @IsString()
  @IsDefined()
  @MaxLength(300)
  name: string;
}

// Empty fields mean no limit
export class AdsSpendLimitDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  maxDailyBudget?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  maxLifetimeBudget?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  maxIncreasePercent?: number | null;

  @IsBoolean()
  agentApply: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  maxAccountDailyBudget?: number | null;

  // null: the network's own learning phase, 0: never hold
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(720)
  cooldownHours?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Type(() => AdsProtectedEntityDto)
  @ValidateNested({ each: true })
  protectedEntities?: AdsProtectedEntityDto[];

  // the account's goals, the account check measures against them
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  targetCpa?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  targetRoas?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  monthlyBudget?: number | null;

  @IsOptional()
  @IsBoolean()
  monthlyBudgetHard?: boolean;

  @IsOptional()
  @IsIn([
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
  ])
  mainConversion?: string | null;
}
