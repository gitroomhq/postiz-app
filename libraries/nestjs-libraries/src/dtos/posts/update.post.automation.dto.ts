import { IsOptional, IsString } from 'class-validator';

export class UpdatePostAutomationDto {
  // empty or left out removes the automation of the post
  @IsOptional()
  @IsString()
  automationId?: string | null;
}
