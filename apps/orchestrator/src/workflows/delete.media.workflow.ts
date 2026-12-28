import {
  ActivityFailure,
  ApplicationFailure,
  proxyActivities,
  sleep,
} from '@temporalio/workflow';
import { MediaActivity } from '@gitroom/orchestrator/activities/media.activity';

const {
  deleteOrganizationMedia,
  deleteOrganizationPostFiles,
  reportMediaDeletionIncomplete,
} = proxyActivities<MediaActivity>({
  startToCloseTimeout: '10 minute',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 10,
    backoffCoefficient: 2,
    initialInterval: '10 seconds',
    maximumInterval: '10 minutes',
  },
});

const PAGE_ATTEMPTS = 5;

export async function deleteMediaWorkflow({
  organizationId,
}: {
  organizationId: string;
}) {
  let left = 0;
  try {
    for (const deletePage of [
      deleteOrganizationMedia,
      deleteOrganizationPostFiles,
    ]) {
      let cursor: string | null = null;
      do {
        let page = await deletePage(organizationId, cursor || undefined);
        for (let i = 1; page.failed && i < PAGE_ATTEMPTS; i++) {
          await sleep(i * 60000);
          page = await deletePage(organizationId, cursor || undefined);
        }

        // files that still fail are counted, the next pages go on
        left += page.failed;
        cursor = page.cursor;
      } while (cursor);
    }
  } catch (err: any) {
    await reportMediaDeletionIncomplete(
      organizationId,
      (err instanceof ActivityFailure ? err.cause?.message : err?.message) ||
        'Unknown error'
    );
    throw err;
  }

  // ends as failed, so it is also visible in Temporal and can be started again
  if (left) {
    const reason = `${left} files could not be removed`;
    await reportMediaDeletionIncomplete(organizationId, reason);
    throw ApplicationFailure.nonRetryable(reason);
  }
}
