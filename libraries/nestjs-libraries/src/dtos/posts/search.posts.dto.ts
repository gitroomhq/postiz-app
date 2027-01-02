import {
  IsOptional,
  IsString,
  IsNumber,
  MaxLength,
  Min,
  MinLength,
  IsArray,
  IsDateString,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class SearchPostsDto {
  // keep at 80: includes() in the search is linear only up to 250 UTF-16 units
  // and MaxLength counts up to 3 units (emoji + variation selector) as 1 char
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  keywords: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Transform(({ value }) => parseInt(value, 10))
  cursor?: number = 0;

  @IsOptional()
  @IsString()
  customer?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }) => (value ? value.split(',') : []))
  integrations?: string[];

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}
