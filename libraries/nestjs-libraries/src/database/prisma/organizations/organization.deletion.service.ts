import { Injectable } from '@nestjs/common';
import { TemporalService } from 'nestjs-temporal-core';
import { ApplicationFailure, TypedSearchAttributes } from '@temporalio/common';
import {
  organizationId,
  postId,
} from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { AutomationRepository } from '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository';
import { OrganizationDeletionRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.deletion.repository';

// They save files: terminated in the middle they would leave one that no row
// knows about, so they are left to finish
const FILE_WORKFLOWS = [
  'processMediaWorkflow',
  'generateVideoWorkflow',
  'clippingWorkflow',
  'clippingWorkflowV2',
  'clippingClipWorkflow',
];
// PENDING_ACTIVITY_STATE_STARTED of Temporal
const ACTIVITY_STARTED = 2;

@Injectable()
export class OrganizationDeletionService {
  constructor(
    private _organizationDeletionRepository: OrganizationDeletionRepository,
    private _temporalService: TemporalService,
    private _mediaService: MediaService,
    private _integrationManager: IntegrationManager,
    private _automationRepository: AutomationRepository
  ) {}

  // The account is already deleted when this runs, so it never throws
  async startDeleteOrganization(org: string) {
    try {
      await this.startWorkflow(org);
    } catch (err) {
      this.reportOrganizationDeletionIncomplete(org, err);
    }
  }

  async startWorkflow(org: string) {
    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new Error('Temporal is not available');
    }

    await client.workflow.start('deleteOrganizationWorkflow', {
      workflowId: `delete_organization_${org}`,
      workflowIdConflictPolicy: 'USE_EXISTING',
      taskQueue: 'main',
      args: [{ organizationId: org }],
      typedSearchAttributes: new TypedSearchAttributes([
        {
          key: organizationId,
          value: org,
        },
      ]),
    });
  }

  // Stops the running workflows of the organization, returns how many have to
  // finish something first
  async stopWorkflows(org: string) {
    await this.checkDeleted(org);

    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new Error('Temporal is not available');
    }

    let busy = 0;
    const stop = async (key: typeof organizationId, values: string[]) => {
      for await (const {
        workflowId,
        type,
        typedSearchAttributes,
      } of client.workflow.list({
        query: `(${values
          .map((value) => `${key.name}="${value}"`)
          .join(' OR ')}) AND ExecutionStatus="Running"`,
      })) {
        // the query matches any part of the id, so it also returns workflows
        // of other organizations
        if (
          !values.includes(typedSearchAttributes.get(key)!) ||
          type === 'deleteOrganizationWorkflow'
        ) {
          continue;
        }

        if (FILE_WORKFLOWS.includes(type)) {
          busy++;
          continue;
        }

        try {
          const handle = client.workflow.getHandle(workflowId);
          // terminating does not stop an activity that already runs, it could
          // still save a file or a post: stopped the next time, once it ended
          const { raw } = await handle.describe();
          if (
            raw.pendingActivities?.some((p) => p.state === ACTIVITY_STARTED)
          ) {
            busy++;
            continue;
          }

          await handle.terminate('The organization was deleted');
        } catch (err: any) {
          // it ended in the meantime
          if (err?.name !== 'WorkflowNotFoundError') {
            throw err;
          }
        }
      }
    };

    await stop(organizationId, [org]);
    // the next run of a recurring post only carries the id of the post
    const posts = await this._organizationDeletionRepository.getRecurringPosts(
      org
    );
    // one by one takes too long for an organization with thousands of them
    for (let i = 0; i < posts.length; i += 100) {
      await stop(
        postId,
        posts.slice(i, i + 100).map((post) => post.id)
      );
    }

    return busy;
  }

  // The older pictures of a channel that got another one since have no record,
  // only the errors of its posts still name them
  async deleteErrorFilesPage(org: string, cursor?: string) {
    await this.checkDeleted(org);

    const errors = await this._organizationDeletionRepository.getErrors(
      org,
      cursor
    );
    const channels = errors.flatMap(({ body }) => {
      try {
        return [JSON.parse(body)].flat().map((post) => post?.integration);
      } catch (err) {
        return [];
      }
    });

    const failed = await this._mediaService.removeUnrecordedFiles(
      org,
      channels
        .filter(
          (channel) =>
            typeof channel?.picture === 'string' &&
            // links the user sent, the file can belong to someone else
            channel.picture.indexOf('imagedelivery.net') === -1 &&
            !this._integrationManager.getSocialIntegration(
              channel.providerIdentifier
            )?.changeProfilePicture
        )
        .map((channel) => channel.picture)
    );

    return {
      cursor: errors.length ? errors[errors.length - 1].id : null,
      failed,
    };
  }

  // Overwrites one page of rows, returns true once there is nothing left. The
  // errors, posts, media and clippings are the only record of the files, so
  // they stay when some of the files could not be removed
  async overwriteDataPage(org: string, keepFiles: boolean) {
    await this.checkDeleted(org);

    const repository = this._organizationDeletionRepository;
    if (
      (await repository.overwriteNotifications(org)) ||
      (await repository.overwriteAutomationRuns(org)) ||
      (await repository.overwriteChats(org)) ||
      (await this.overwriteChannels(org)) ||
      (!keepFiles &&
        ((await repository.overwriteErrors(org)) ||
          (await repository.overwriteMedia(org)) ||
          (await repository.overwritePosts(org))))
    ) {
      return false;
    }

    if (!keepFiles) {
      await repository.overwriteClippings(org);
    }
    await repository.overwriteSettings(org);
    await repository.overwriteUniqueSettings(org);
    await repository.overwriteOrganization(org);
    return true;
  }

  private async overwriteChannels(org: string) {
    const channels = await this._organizationDeletionRepository.getChannels(
      org
    );
    if (!channels.length) {
      return 0;
    }

    await this._organizationDeletionRepository.overwriteChannels(
      channels.map((channel) => channel.id),
      // the last chance to find them: an account deleted before this still has
      // the md5 of its channels' ids
      await this._automationRepository.hashOptOutsOfDeleted(
        channels.map((channel) => channel.internalId)
      )
    );
    return channels.length;
  }

  // Only once the payment methods are removed, nothing can find the customer
  // after it
  async overwriteCustomerId(org: string) {
    await this._organizationDeletionRepository.overwriteCustomerId(org);
  }

  // A Sentry alert matches on this text
  reportOrganizationDeletionIncomplete(org: string, reason: unknown) {
    console.error(
      `Organization deletion incomplete for organization ${org}, to run it again start a workflow in Temporal with workflow id delete_organization_${org}, task queue main, type deleteOrganizationWorkflow and input {"organizationId":"${org}"}:`,
      reason
    );
  }

  private async checkDeleted(org: string) {
    if (!(await this._organizationDeletionRepository.isDeleted(org))) {
      throw ApplicationFailure.nonRetryable(
        `Organization ${org} is not deleted`
      );
    }
  }
}
