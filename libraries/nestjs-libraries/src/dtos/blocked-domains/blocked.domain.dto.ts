import { IsDefined, IsString, Matches } from 'class-validator';

export class BlockedDomainDto {
  @IsString()
  @IsDefined()
  @Matches(/^\s*@?([a-z0-9-]+\.)+[a-z0-9-]{2,}\s*$/i, {
    message: 'Domain must look like example.com',
  })
  domain: string;
}
