import { IsString } from 'class-validator';

export class DeletionLinkDto {
  @IsString()
  token: string;
}
