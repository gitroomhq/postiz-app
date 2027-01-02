import { IsBoolean } from 'class-validator';

export class AutoLinkPreviewDto {
  @IsBoolean()
  autoLinkPreview: boolean;
}
