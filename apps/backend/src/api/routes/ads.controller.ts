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
  AdsCampaignDto,
  AdsChangesQueryDto,
  AdsConnectDto,
  AdsDateRangeDto,
  AdsEntitiesDto,
  AdsRejectDto,
  AdsSelectAccountsDto,
  AdsSpendLimitDto,
  AdsStatusChangeDto,
  AdsTargetingSearchDto,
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
    @Query() range: AdsDateRangeDto
  ) {
    return this._adsService.results(org.id, id, range);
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
    };
  }
}
