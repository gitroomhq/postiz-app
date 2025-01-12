import { Body, Controller, Get, Param, Post } from '@nestjs/common';

import { ApiTags } from '@nestjs/swagger';
import { ToolListService } from '@gitroom/nestjs-libraries/tools/tool.list';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';

@ApiTags('Tools')
@Controller('/tools')
export class ToolsController {
  constructor(private _toolsService: ToolListService) {}

  @Get('/')
  async getList(@GetOrgFromRequest() org: Organization) {
    return {
      list: this._toolsService
        .getAll()
        .map((p) => this._toolsService.getToolInformation(p)),
      available: await this._toolsService.checkAvailability(org.id),
    };
  }

  @Get('/availability')
  checkAvailability(@GetOrgFromRequest() org: Organization) {
    return this._toolsService.checkAvailability(org.id);
  }

  @Get('/list')
  getAllPossibleTools(@GetOrgFromRequest() org: Organization) {
    return this._toolsService.getAllPossibleTools(org.id);
  }

  @Get('/:tool')
  getToolInformation(
    @GetOrgFromRequest() org: Organization,
    @Param('tool') tool: string
  ) {
    return this._toolsService.getToolById(org.id, tool);
  }

  @Post('/:tool')
  createTool(
    @GetOrgFromRequest() org: Organization,
    @Param('tool') tool: string,
    @Body('settings') body: any
  ) {
    return this._toolsService.createTool(org.id, tool, body);
  }
}
