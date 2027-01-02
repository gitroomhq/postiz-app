import { IsUrl } from 'class-validator';

export class LinkPreviewDto {
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  url: string;
}
