import { Type } from 'class-transformer';
import { IsInt, IsString, Min } from 'class-validator';

export class SeparatePostsDto {
  @IsString()
  content: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  len: number;
}
