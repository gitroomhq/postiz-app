import { IsOptional, IsString } from 'class-validator';
import { JSONSchema } from 'class-validator-jsonschema';

export class LineDto {
  @IsOptional()
  @IsString()
  @JSONSchema({
    description: 'Optional message formatting',
  })
  formatting?: string;
}

