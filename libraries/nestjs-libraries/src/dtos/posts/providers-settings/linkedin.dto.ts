import { IsBoolean, IsOptional, IsString, IsUrl, ValidateIf } from 'class-validator';
import { JSONSchema } from 'class-validator-jsonschema';

export class LinkedinDto {
  @IsBoolean()
  @IsOptional()
  post_as_images_carousel: boolean;

  @IsString()
  @IsOptional()
  carousel_name?: string;

  @JSONSchema({
    description:
      'Link to attach as a preview card (image, title, description from the page), used only for posts without media. When the organization turned on automatic link preview cards, a post without url gets the first link of its content; send an empty string for no card',
  })
  @IsOptional()
  @ValidateIf((p) => p.url)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  url?: string;
}
