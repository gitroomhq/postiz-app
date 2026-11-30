import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export const automationMatches = ['any', 'contains', 'word', 'exact'] as const;
export type AutomationMatch = (typeof automationMatches)[number];

export class AutomationTriggerDto {
  // any: every comment, contains: the keyword anywhere, word: the keyword as
  // a whole word, exact: the whole comment is the keyword
  @IsIn(automationMatches)
  @IsDefined()
  match: AutomationMatch;

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  keywords: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  exclude?: string[];
}

export class AutomationDto {
  @IsString()
  @IsDefined()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsString()
  @IsDefined()
  platform: string;

  @Type(() => AutomationTriggerDto)
  @ValidateNested()
  @IsDefined()
  trigger: AutomationTriggerDto;

  // public reply variations, one is picked at random every time
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  reply?: string[];

  // private message variations, one is picked at random every time
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  dm?: string[];

  // runs on every post of these channels that has no automation of its own,
  // empty: only on the posts it is picked for
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  channels?: string[];

  // a new automation is live unless false, an edit keeps its status
  @IsOptional()
  @IsBoolean()
  activated?: boolean;
}

export class AutomationActivationDto {
  @IsBoolean()
  @IsDefined()
  status: boolean;
}
