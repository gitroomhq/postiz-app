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

export class AdsEntitiesDto extends AdsDateRangeDto {
  @IsIn(['ADSET', 'AD'])
  level: 'ADSET' | 'AD';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  parentId: string;
}

export class AdsTargetingSearchDto {
  @IsIn(['location', 'interest'])
  type: 'location' | 'interest';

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
}

// an admin's reason for declining, shown to whoever asked
export class AdsRejectDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Pause, resume or archive a campaign, ad set or ad
export class AdsStatusChangeDto {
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

// In the ad account's currency, main units
export class AdsBudgetDto {
  @IsIn(['DAILY', 'LIFETIME'])
  type: 'DAILY' | 'LIFETIME';

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000000)
  amount: number;
}

export class AdsBudgetChangeDto extends AdsBudgetDto {
  @IsIn(['CAMPAIGN', 'ADSET'])
  level: 'CAMPAIGN' | 'ADSET';

  @IsString()
  @IsDefined()
  @MaxLength(100)
  entityId: string;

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
}

// what a new campaign has in common, from a post or from scratch
export class AdsLaunchDto {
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

  // ids of the organization's media library
  @IsArray()
  @ArrayMaxSize(1)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  media: string[];
}

export class AdsCampaignDto extends AdsLaunchDto {
  @IsDefined()
  @Type(() => AdsCreativeDto)
  @ValidateNested()
  creative: AdsCreativeDto;
}

// A new ad in an ad set that already exists: the ad set keeps its budget,
// schedule and audience
export class AdsAdDto {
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

// Empty fields mean no limit
export class AdsSpendLimitDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  maxDailyBudget?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  maxLifetimeBudget?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  maxIncreasePercent?: number | null;

  @IsBoolean()
  agentApply: boolean;
}
