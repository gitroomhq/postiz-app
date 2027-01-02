import { IntegrationValidationTool } from '@gitroom/nestjs-libraries/chat/tools/integration.validation.tool';
import { IntegrationTriggerTool } from '@gitroom/nestjs-libraries/chat/tools/integration.trigger.tool';
import { IntegrationSchedulePostTool } from './integration.schedule.post';
import { GenerateVideoOptionsTool } from '@gitroom/nestjs-libraries/chat/tools/generate.video.options.tool';
import { VideoFunctionTool } from '@gitroom/nestjs-libraries/chat/tools/video.function.tool';
import { GenerateVideoTool } from '@gitroom/nestjs-libraries/chat/tools/generate.video.tool';
import { VideoStatusTool } from '@gitroom/nestjs-libraries/chat/tools/video.status.tool';
import { ClippingTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.tool';
import { ClippingStatusTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.status.tool';
import { ClippingWidgetTicketTool } from '@gitroom/nestjs-libraries/chat/tools/clipping.widget.ticket.tool';
import { GenerateImageTool } from '@gitroom/nestjs-libraries/chat/tools/generate.image.tool';
import { IntegrationListTool } from '@gitroom/nestjs-libraries/chat/tools/integration.list.tool';
import { GroupListTool } from '@gitroom/nestjs-libraries/chat/tools/group.list.tool';
import { IntegrationConnectTool } from '@gitroom/nestjs-libraries/chat/tools/integration.connect.tool';
import { UploadFromUrlTool } from '@gitroom/nestjs-libraries/chat/tools/upload.from.url.tool';
import { MediaListTool } from '@gitroom/nestjs-libraries/chat/tools/media.list.tool';
import { MediaStatusTool } from '@gitroom/nestjs-libraries/chat/tools/media.status.tool';
import { PostsListTool } from '@gitroom/nestjs-libraries/chat/tools/posts.list.tool';
import { PostSettingsTool } from '@gitroom/nestjs-libraries/chat/tools/post.settings.tool';
import { PostAttachmentsTool } from '@gitroom/nestjs-libraries/chat/tools/post.attachments.tool';
import { PostDateTool } from '@gitroom/nestjs-libraries/chat/tools/post.date.tool';
import { DeletePostTool } from '@gitroom/nestjs-libraries/chat/tools/delete.post.tool';
import { IntegrationAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/integration.analytics.tool';
import { PostAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/post.analytics.tool';
import { UploadWidgetTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.tool';
import { UploadWidgetTicketTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.ticket.tool';
import { UploadWidgetStatusTool } from '@gitroom/nestjs-libraries/chat/tools/upload.widget.status.tool';
import { AdAccountsListTool } from '@gitroom/nestjs-libraries/chat/tools/ad.accounts.list.tool';
import { AdsConnectTool } from '@gitroom/nestjs-libraries/chat/tools/ads.connect.tool';
import { AdsCapabilitiesTool } from '@gitroom/nestjs-libraries/chat/tools/ads.capabilities.tool';
import { AdsResultsTool } from '@gitroom/nestjs-libraries/chat/tools/ads.results.tool';
import { AdCampaignsListTool } from '@gitroom/nestjs-libraries/chat/tools/ad.campaigns.list.tool';
import { AdsTargetingSearchTool } from '@gitroom/nestjs-libraries/chat/tools/ads.targeting.search.tool';
import { AdChangeProposeTool } from '@gitroom/nestjs-libraries/chat/tools/ad.change.propose.tool';
import { PromotePostTool } from '@gitroom/nestjs-libraries/chat/tools/promote.post.tool';
import { AdCampaignCreateTool } from '@gitroom/nestjs-libraries/chat/tools/ad.campaign.create.tool';
import { AdCreateTool } from '@gitroom/nestjs-libraries/chat/tools/ad.create.tool';
import { AdChangesListTool } from '@gitroom/nestjs-libraries/chat/tools/ad.changes.list.tool';
import { AdSpendLimitTool } from '@gitroom/nestjs-libraries/chat/tools/ad.spend.limit.tool';
import { AutomationsListTool } from '@gitroom/nestjs-libraries/chat/tools/automations.list.tool';
import { AutomationSaveTool } from '@gitroom/nestjs-libraries/chat/tools/automation.save.tool';
import { AutomationDeleteTool } from '@gitroom/nestjs-libraries/chat/tools/automation.delete.tool';
import { PostAutomationTool } from '@gitroom/nestjs-libraries/chat/tools/post.automation.tool';
import { PostAutomationRunsTool } from '@gitroom/nestjs-libraries/chat/tools/post.automation.runs.tool';

export const toolList = [
  IntegrationListTool,
  GroupListTool,
  IntegrationConnectTool,
  IntegrationValidationTool,
  IntegrationTriggerTool,
  IntegrationSchedulePostTool,
  PostsListTool,
  PostSettingsTool,
  PostAttachmentsTool,
  PostDateTool,
  DeletePostTool,
  IntegrationAnalyticsTool,
  PostAnalyticsTool,
  GenerateVideoOptionsTool,
  VideoFunctionTool,
  GenerateVideoTool,
  VideoStatusTool,
  ClippingTool,
  ClippingStatusTool,
  ClippingWidgetTicketTool,
  GenerateImageTool,
  UploadFromUrlTool,
  MediaListTool,
  MediaStatusTool,
  UploadWidgetTool,
  UploadWidgetTicketTool,
  UploadWidgetStatusTool,
  AdAccountsListTool,
  AdsConnectTool,
  AdsCapabilitiesTool,
  AdsResultsTool,
  AdCampaignsListTool,
  AdsTargetingSearchTool,
  AdChangeProposeTool,
  PromotePostTool,
  AdCampaignCreateTool,
  AdCreateTool,
  AdChangesListTool,
  AdSpendLimitTool,
  AutomationsListTool,
  AutomationSaveTool,
  AutomationDeleteTool,
  PostAutomationTool,
  PostAutomationRunsTool,
];
