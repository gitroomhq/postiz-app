import { Injectable } from '@nestjs/common';
import { PortraitTool } from '@gitroom/nestjs-libraries/tools/portrait.tool';
import { ToolsInterface } from '@gitroom/nestjs-libraries/tools/tools.interface';
import { ToolsRepository } from '@gitroom/nestjs-libraries/database/prisma/tools/tools.repository';
import { array, object, string } from 'yup';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { BullMqClient } from '@gitroom/nestjs-libraries/bull-mq-transport-new/client';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import dayjs from 'dayjs';

@Injectable()
export class ToolListService {
  constructor(
    private _portraitTool: PortraitTool,
    private _toolsRepository: ToolsRepository,
    private _workerServiceProducer: BullMqClient,
    private _notificationService: NotificationService,
    private _subscriptionService: SubscriptionService
  ) {}

  getAll(): ToolsInterface[] {
    return [this._portraitTool];
  }

  async checkAvailability(orgId: string) {
    const allTools = (await this._toolsRepository.getAllPossibleTools(orgId)).length;
    const sub = await this._subscriptionService.getSubscription(orgId);
    const monthDiff = Math.abs(dayjs(sub?.createdAt).diff(dayjs(), 'month')) + 1;
    return {
      used: allTools,
      available: monthDiff - allTools,
    }
  }

  getToolByIdentifier(identifier: string): ToolsInterface {
    return this.getAll().find((tool) => tool.identifier === identifier)!;
  }

  getToolInformation(tool: ToolsInterface) {
    return {
      identifier: tool.identifier,
      name: tool.name,
      description: tool.description,
      customFields: tool.customFields,
    };
  }

  getToolById(orgId: string, toolId: string) {
    return this._toolsRepository.getToolById(orgId, toolId);
  }

  getAllPossibleTools(orgId: string) {
    return this._toolsRepository.getAllPossibleTools(orgId);
  }

  getOneToolById(orgId: string, toolId: string) {
    return this._toolsRepository.getOneToolById(orgId, toolId);
  }

  async process(data: { id: string; orgId: string; webhookUrl: string }) {
    const getTool = (await this._toolsRepository.getOneToolById(
      data.orgId,
      data.id
    ))!;

    const tool = this.getToolByIdentifier(getTool.identifier);
    const process = await tool.process(
      data.id,
      data.orgId,
      JSON.parse(getTool.settings),
      data.webhookUrl
    );

    await this.updateStatusAndData(data.id, JSON.stringify(process));
    await this._notificationService.inAppNotification(
      data.orgId,
      `Your model ${getTool.name} is ready to use!`,
      `Your model ${getTool.name} is ready to use!`,
      true
    );
  }

  async createTool(orgId: string, toolId: string, body: any) {
    const tool = this.getToolByIdentifier(toolId);

    const schema = object({
      ...tool.customFields.reduce(
        (acc, p) => ({
          ...acc,
          [p.key]:
            p.type.type === 'text'
              ? string().required().min(p.type.min).max(p.type.max)
              : array().required().min(p.type.min).max(p.type.max),
        }),
        {}
      ),
    });

    await schema.validate(body);

    const create = await this._toolsRepository.createTool(orgId, toolId, body);
    const webhookState = AuthService.signJWT({ orgId, id: create.id });
    const webhookUrl =
      process.env.NEXT_PUBLIC_BACKEND_URL +
      `/public/tools?state=${webhookState}`;

    if (tool.backProcess) {
      this._workerServiceProducer.emit('tools', {
        id: create.id,
        options: {
          delay: 0,
        },
        payload: {
          id: create.id,
          orgId,
          webhookUrl,
        },
      });
    } else {
      await this.process({ id: create.id, orgId, webhookUrl });
    }

    return { success: true };
  }

  updateStatusAndData(id: string, data: string) {
    return this._toolsRepository.updateStatusAndData(id, data);
  }
}
