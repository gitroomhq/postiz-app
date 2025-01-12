import { Controller } from '@nestjs/common';
import { EventPattern, Transport } from '@nestjs/microservices';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { ToolListService } from '@gitroom/nestjs-libraries/tools/tool.list';

@Controller()
export class ToolsController {
  constructor(private _toolList: ToolListService) {}

  @EventPattern('tools', Transport.REDIS)
  async tools(data: { id: string; orgId: string; webhookUrl: string }) {
    return this._toolList.process(data);
  }
}
