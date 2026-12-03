import {
  continueAsNew,
  proxyActivities,
  sleep,
  workflowInfo,
} from '@temporalio/workflow';
import type { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';

const { cleanupAutomationRuns, resubscribeAutomationChannels } =
  proxyActivities<AutomationActivity>({
    startToCloseTimeout: '30 minute',
    retry: {
      maximumAttempts: 3,
      backoffCoefficient: 1,
      initialInterval: '2 minutes',
    },
  });

// Daily: the automation run log is kept for 90 days, and the runs a failed
// or terminated channel workflow left queued are closed
export async function automationCleanupWorkflow() {
  let loops = 0;
  while (true) {
    // a failed day is tried again the next day, the workflow keeps going
    try {
      await cleanupAutomationRuns();
    } catch (err) {
      /** the next day **/
    }

    // one page of automations an activity, a long day never runs twice
    try {
      let cursor: string | null = null;
      do {
        cursor = await resubscribeAutomationChannels({
          cursor: cursor || undefined,
        });
      } while (cursor);
    } catch (err) {
      /** the next day **/
    }

    await sleep('1 day');

    // keep the history small
    if (++loops >= 30 || workflowInfo().continueAsNewSuggested) {
      return await continueAsNew<typeof automationCleanupWorkflow>();
    }
  }
}
