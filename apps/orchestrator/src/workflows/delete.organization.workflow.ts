import {
  ActivityFailure,
  ApplicationFailure,
  proxyActivities,
  sleep,
} from '@temporalio/workflow';
import { MediaActivity } from '@gitroom/orchestrator/activities/media.activity';
import { OrganizationActivity } from '@gitroom/orchestrator/activities/organization.activity';

const {
  deleteOrganizationMedia,
  deleteOrganizationPostFiles,
  deleteOrganizationErrorFiles,
  deleteOrganizationClippingFiles,
  stopOrganizationWorkflows,
  overwriteOrganizationData,
  removeOrganizationPaymentMethods,
  reportOrganizationDeletionIncomplete,
} = proxyActivities<MediaActivity & OrganizationActivity>({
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
// a clipping, the longest of the workflows that save files, ends before it
const MAX_WAIT_MINUTES = 12 * 60;

const reason = (err: any): string =>
  (err instanceof ActivityFailure ? err.cause?.message : err?.message) ||
  'Unknown error';

export async function deleteOrganizationWorkflow({
  organizationId,
}: {
  organizationId: string;
}) {
  let filesError = '';
  try {
    for (
      let i = 0;
      (await stopOrganizationWorkflows(organizationId)) && i < MAX_WAIT_MINUTES;
      i++
    ) {
      await sleep(60000);
    }

    try {
      const left = await deleteFiles(organizationId);
      filesError = left ? `${left} files could not be removed` : '';
    } catch (err: any) {
      filesError = `The files could not be removed: ${reason(err)}`;
    }

    // the rest is overwritten also when some of the files are left
    while (!(await overwriteOrganizationData(organizationId, !!filesError))) {}

    await removeOrganizationPaymentMethods(organizationId);
  } catch (err: any) {
    await reportOrganizationDeletionIncomplete(organizationId, reason(err));
    throw err;
  }

  // ends as failed, so it is also visible in Temporal and can be started again
  if (filesError) {
    await reportOrganizationDeletionIncomplete(organizationId, filesError);
    throw ApplicationFailure.nonRetryable(filesError);
  }
}

async function deleteFiles(organizationId: string) {
  let left = 0;
  for (const deletePage of [
    deleteOrganizationMedia,
    deleteOrganizationPostFiles,
    deleteOrganizationErrorFiles,
    deleteOrganizationClippingFiles,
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

  return left;
}
