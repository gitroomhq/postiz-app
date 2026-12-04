import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { AutomationService } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.service';

// An activity can never change its parameters, so every one takes a single
// object of ids: the state lives on the run, never a token in the history
@Injectable()
@Activity()
export class AutomationActivity {
  constructor(private _automationService: AutomationService) {}

  @ActivityMethod()
  async nextAutomationRun({ integrationId }: { integrationId: string }) {
    return (await this._automationService.nextRun(integrationId)) || null;
  }

  @ActivityMethod()
  async runAutomation({ runId }: { runId: string }) {
    return this._automationService.runAutomation(runId);
  }

  @ActivityMethod()
  async failAutomationRun({
    runId,
    reason,
  }: {
    runId: string;
    reason: string;
  }) {
    return this._automationService.failRun(runId, reason);
  }

  @ActivityMethod()
  async cleanupAutomationRuns() {
    return this._automationService.cleanupRuns();
  }

  @ActivityMethod()
  async resubscribeAutomationChannels({ cursor }: { cursor?: string }) {
    return this._automationService.resubscribePage(cursor);
  }
}
