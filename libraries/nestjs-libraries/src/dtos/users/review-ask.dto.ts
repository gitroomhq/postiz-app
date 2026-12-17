import { IsIn, IsString } from 'class-validator';

export class ReviewAskDto {
  @IsIn(['review', 'close'])
  action: 'review' | 'close';
}

export class ReviewAskLinkDto {
  @IsString()
  user: string;

  @IsString()
  sig: string;
}
