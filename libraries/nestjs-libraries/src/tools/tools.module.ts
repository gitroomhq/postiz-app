import { Global, Module } from '@nestjs/common';
import { ToolListService } from '@gitroom/nestjs-libraries/tools/tool.list';
import { PortraitTool } from '@gitroom/nestjs-libraries/tools/portrait.tool';
import { Replicate } from '@gitroom/nestjs-libraries/replicate/replicate';
import { ToolsRepository } from '@gitroom/nestjs-libraries/database/prisma/tools/tools.repository';

@Global()
@Module({
  providers: [ToolListService, PortraitTool, Replicate, ToolsRepository],
  get exports() {
    return this.providers;
  }
})

export class ToolsModule {}


