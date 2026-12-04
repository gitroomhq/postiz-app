import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';
import {
  AutomationActivationDto,
  AutomationDto,
} from '@gitroom/nestjs-libraries/dtos/automations/automation.dto';

@ApiTags('Automations')
@Controller('/automations')
export class AutomationsController {
  constructor(private _automationService: AutomationService) {}

  // the platforms that can run automations and their actions
  @Get('/types')
  getAutomationTypes() {
    return this._automationService.getAutomationTypes();
  }

  @Get('/')
  getAutomations(@GetOrgFromRequest() org: Organization) {
    return this._automationService.getAutomations(org.id);
  }

  // the people a post's automation reached
  @Get('/post/:id')
  getPostRuns(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this._automationService.getPostRuns(org.id, id);
  }

  @Get('/:id')
  getAutomation(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._automationService.getAutomation(org.id, id);
  }

  @Post('/')
  createAutomation(
    @GetOrgFromRequest() org: Organization,
    @Body() body: AutomationDto
  ) {
    return this._automationService.createOrUpdateAutomation(org.id, body);
  }

  @Put('/:id')
  updateAutomation(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: AutomationDto
  ) {
    return this._automationService.createOrUpdateAutomation(org.id, body, id);
  }

  @Put('/:id/activate')
  changeActivation(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: AutomationActivationDto
  ) {
    return this._automationService.changeActivation(org.id, id, body.status);
  }

  @Delete('/:id')
  deleteAutomation(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._automationService.deleteAutomation(org.id, id);
  }
}
