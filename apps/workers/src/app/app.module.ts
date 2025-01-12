import { Module } from '@nestjs/common';

import { StarsController } from './stars.controller';
import { DatabaseModule } from '@gitroom/nestjs-libraries/database/prisma/database.module';
import { TrendingService } from '@gitroom/nestjs-libraries/services/trending.service';
import { PostsController } from '@gitroom/workers/app/posts.controller';
import { BullMqModule } from '@gitroom/nestjs-libraries/bull-mq-transport-new/bull.mq.module';
import { PlugsController } from '@gitroom/workers/app/plugs.controller';
import { ToolsController } from '@gitroom/workers/app/tools.controller';
import { ToolsModule } from '@gitroom/nestjs-libraries/tools/tools.module';

@Module({
  imports: [DatabaseModule, BullMqModule, ToolsModule],
  controllers: [
    ...(!process.env.IS_GENERAL ? [StarsController] : []),
    PostsController,
    PlugsController,
    ToolsController,
  ],
  providers: [TrendingService],
  get exports() {
    return [...this.imports, ...this.providers];
  }
})
export class AppModule {}
