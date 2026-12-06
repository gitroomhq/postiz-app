import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import {
  AdsAuthor,
  AdsService,
} from '@gitroom/nestjs-libraries/database/prisma/ads/ads.service';
import {
  AdsBoostDto,
  AdsBudgetChangeDto,
  AdsAdDto,
  AdsAgentAccessDto,
  AdsApproveManyDto,
  AdsBatchStatusDto,
  AdsCampaignDto,
  AdsChangesQueryDto,
  AdsConnectDto,
  AdsDateRangeDto,
  AdsDuplicateDto,
  AdsEntitiesDto,
  AdsKillSwitchDto,
  AdsLeadsQueryDto,
  AdsLibraryQueryDto,
  AdsLookalikeDto,
  AdsPreviewDto,
  AdsReachDto,
  AdsRejectDto,
  AdsResultsQueryDto,
  AdsSelectAccountsDto,
  AdsSpendLimitDto,
  AdsStatusChangeDto,
  AdsTargetingSearchDto,
  AdsUpdateDto,
} from '@gitroom/nestjs-libraries/dtos/ads/ads.dto';

@ApiTags('Ads')
@Controller('/ads')
export class AdsController {
  constructor(private _adsService: AdsService) {}

  @Get('/providers')
  getProviders(@GetOrgFromRequest() org: Organization) {
    return this._adsService.getProviders(org.id);
  }

  @Get('/providers/:provider/url')
  getAuthUrl(
    @GetOrgFromRequest() org: Organization,
    @Param('provider') provider: string
  ) {
    return this._adsService.generateAuthUrl(org.id, provider);
  }

  @Post('/providers/:provider/connect')
  connect(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('provider') provider: string,
    @Body() body: AdsConnectDto
  ) {
    return this._adsService.connect(
      org.id,
      provider,
      this.author(org, user),
      body
    );
  }

  @Get('/connections')
  getConnections(@GetOrgFromRequest() org: Organization) {
    return this._adsService.getConnections(org.id);
  }

  @Delete('/connections/:id')
  deleteConnection(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    return this._adsService.deleteConnection(
      org.id,
      id,
      this.author(org, user)
    );
  }

  @Get('/connections/:id/accounts')
  getAvailableAccounts(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.availableAccounts(org.id, id);
  }

  @Post('/connections/:id/accounts')
  selectAccounts(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsSelectAccountsDto
  ) {
    return this._adsService.selectAccounts(
      org.id,
      id,
      this.author(org, user),
      body.ids
    );
  }

  @Get('/accounts')
  getAdAccounts(@GetOrgFromRequest() org: Organization) {
    return this._adsService.getAdAccounts(org.id);
  }

  @Delete('/accounts/:id')
  deleteAdAccount(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    return this._adsService.deleteAdAccount(org.id, id, this.author(org, user));
  }

  @Get('/accounts/:id/results')
  getResults(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() query: AdsResultsQueryDto
  ) {
    return this._adsService.results(org.id, id, query);
  }

  @Get('/accounts/:id/check')
  checkAccount(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() range: AdsDateRangeDto
  ) {
    return this._adsService.checkAccount(org.id, id, range);
  }

  @Get('/accounts/:id/history')
  getHistory(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() range: AdsDateRangeDto
  ) {
    return this._adsService.history(org.id, id, range);
  }

  @Post('/accounts/:id/preview')
  preview(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: AdsPreviewDto
  ) {
    return this._adsService.preview(org.id, id, body);
  }

  @Post('/accounts/:id/reach')
  reachEstimate(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: AdsReachDto
  ) {
    return this._adsService.reachEstimate(org.id, id, body);
  }

  @Get('/accounts/:id/audiences')
  getAudiences(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.audiences(org.id, id);
  }

  @Get('/accounts/:id/lead-forms')
  getLeadForms(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.leadForms(org.id, id);
  }

  // what people filled in, for an admin's download only
  @Get('/accounts/:id/leads')
  async getLeads(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Query() query: AdsLeadsQueryDto
  ) {
    return {
      csv: await this._adsService.leadsCsv(
        org.id,
        id,
        this.author(org, user),
        query
      ),
    };
  }

  @Get('/accounts/:id/conversion-events')
  getConversionEvents(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.conversionEvents(org.id, id);
  }

  @Get('/accounts/:id/ad-library')
  searchAdLibrary(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() query: AdsLibraryQueryDto
  ) {
    return this._adsService.adLibrary(org.id, id, query);
  }

  @Get('/accounts/:id/campaigns')
  getCampaigns(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() range: AdsDateRangeDto
  ) {
    return this._adsService.campaigns(org.id, id, range);
  }

  @Get('/accounts/:id/entities')
  getEntities(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() query: AdsEntitiesDto
  ) {
    return this._adsService.entities(org.id, id, query);
  }

  @Get('/accounts/:id/top-ads')
  getTopAds(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() range: AdsDateRangeDto
  ) {
    return this._adsService.topAds(org.id, id, range);
  }

  @Get('/accounts/:id/capabilities')
  getCapabilities(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.capabilities(org.id, id);
  }

  @Get('/accounts/:id/identities')
  getIdentities(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.identities(org.id, id);
  }

  @Get('/accounts/:id/targeting')
  searchTargeting(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Query() query: AdsTargetingSearchDto
  ) {
    return this._adsService.searchTargeting(org.id, id, query);
  }

  @Get('/accounts/:id/posts')
  getBoostablePosts(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.boostablePosts(org.id, id);
  }

  @Get('/accounts/:id/limit')
  getSpendLimit(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._adsService.getSpendLimit(org.id, id);
  }

  @Put('/accounts/:id/limit')
  setSpendLimit(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsSpendLimitDto
  ) {
    return this._adsService.setSpendLimit(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/status')
  proposeStatus(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsStatusChangeDto
  ) {
    return this._adsService.proposeStatus(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/budget')
  proposeBudget(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsBudgetChangeDto
  ) {
    return this._adsService.proposeBudget(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/boost')
  proposeBoost(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsBoostDto
  ) {
    return this._adsService.proposeBoost(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/campaign')
  proposeCampaign(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsCampaignDto
  ) {
    return this._adsService.proposeCampaign(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/ad')
  proposeAd(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsAdDto
  ) {
    return this._adsService.proposeAd(org.id, id, this.author(org, user), body);
  }

  @Post('/accounts/:id/changes/update')
  proposeUpdate(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsUpdateDto
  ) {
    return this._adsService.proposeUpdate(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/duplicate')
  proposeDuplicate(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsDuplicateDto
  ) {
    return this._adsService.proposeDuplicate(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/lookalike')
  proposeLookalike(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsLookalikeDto
  ) {
    return this._adsService.proposeLookalike(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  @Post('/accounts/:id/changes/batch-status')
  proposeBatchStatus(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsBatchStatusDto
  ) {
    return this._adsService.proposeBatchStatus(
      org.id,
      id,
      this.author(org, user),
      body
    );
  }

  // pause everything running, on one ad account or all of them
  @Post('/kill-switch')
  killSwitch(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: AdsKillSwitchDto
  ) {
    return this._adsService.killSwitch(org.id, this.author(org, user), body);
  }

  // the AI agents connected to the organization and what each may do
  @Get('/agents')
  getAgents(@GetOrgFromRequest() org: Organization) {
    return this._adsService.getAgents(org.id);
  }

  @Put('/agents/:oauthAppId')
  setAgentAccess(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('oauthAppId') oauthAppId: string,
    @Body() body: AdsAgentAccessDto
  ) {
    return this._adsService.setAgentAccess(
      org.id,
      oauthAppId,
      this.author(org, user),
      body
    );
  }

  @Post('/changes/approve')
  approveChanges(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: AdsApproveManyDto
  ) {
    return this._adsService.approveMany(
      org.id,
      body.ids,
      this.author(org, user)
    );
  }

  @Get('/changes')
  getChanges(
    @GetOrgFromRequest() org: Organization,
    @Query() query: AdsChangesQueryDto
  ) {
    return this._adsService.getChanges(org.id, query);
  }

  @Get('/changes/:id')
  getChange(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this._adsService.getChange(org.id, id);
  }

  @Post('/changes/:id/approve')
  approveChange(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    return this._adsService.approveChange(org.id, id, this.author(org, user));
  }

  @Post('/changes/:id/reject')
  rejectChange(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AdsRejectDto
  ) {
    return this._adsService.rejectChange(
      org.id,
      id,
      this.author(org, user),
      body?.note
    );
  }

  // the person in the app; their role in the organization decides what they
  // may approve
  private author(org: Organization, user: User): AdsAuthor {
    // @ts-ignore
    const role = org?.users?.[0]?.role;
    return {
      userId: user.id,
      agent: false,
      admin: role === 'ADMIN' || role === 'SUPERADMIN',
      at: new Date(),
    };
  }
}
