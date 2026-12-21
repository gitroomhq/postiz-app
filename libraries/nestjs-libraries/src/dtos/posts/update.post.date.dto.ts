import { IsDateString, IsDefined } from 'class-validator';

export class UpdatePostDateDto {
  @IsDefined()
  @IsDateString()
  date: string;
}
