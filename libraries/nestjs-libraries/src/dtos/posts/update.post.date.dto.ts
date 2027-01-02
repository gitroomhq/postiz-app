import {
  IsDateString,
  IsDefined,
  IsOptional,
  IsTimeZone,
} from 'class-validator';

export class UpdatePostDateDto {
  @IsDefined()
  @IsDateString()
  date: string;

  // empty means the date is in UTC
  @IsOptional()
  @IsTimeZone()
  timezone?: string;
}
