import {
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export const SLIDESHOW_TEXT_POSITIONS = [
  'top',
  'bottom',
  'center',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;

export type SlideshowTextPosition = (typeof SLIDESHOW_TEXT_POSITIONS)[number];

export const SLIDESHOW_ORIENTATIONS = ['landscape', 'portrait'] as const;
export type SlideshowOrientation = (typeof SLIDESHOW_ORIENTATIONS)[number];

export const SLIDESHOW_ORIENTATION_SIZES: Record<
  SlideshowOrientation,
  { width: number; height: number; openai: '1536x1024' | '1024x1536' }
> = {
  landscape: { width: 1536, height: 1024, openai: '1536x1024' },
  portrait: { width: 1024, height: 1536, openai: '1024x1536' },
};

export const SLIDESHOW_TEXT_STYLES = [
  'classic',
  'bold',
  'outlined',
  'shadow',
  'neon',
  'subtitle',
] as const;

export type SlideshowTextStyle = (typeof SLIDESHOW_TEXT_STYLES)[number];

export class SlideshowDto {
  @IsString()
  @IsDefined()
  @MinLength(3)
  @MaxLength(2000)
  prompt: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  numSlides: number;

  @IsString()
  @IsIn(SLIDESHOW_TEXT_POSITIONS as unknown as string[])
  textPosition: SlideshowTextPosition;

  @IsString()
  @IsIn(SLIDESHOW_TEXT_STYLES as unknown as string[])
  textStyle: SlideshowTextStyle;

  @IsString()
  @IsIn(SLIDESHOW_ORIENTATIONS as unknown as string[])
  orientation: SlideshowOrientation;

  @IsOptional()
  @IsBoolean()
  consistentCharacter?: boolean;
}
