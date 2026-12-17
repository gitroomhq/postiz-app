import {
  condition,
  continueAsNew,
  defineSignal,
  proxyActivities,
  setHandler,
  sleep,
  workflowInfo,
} from '@temporalio/workflow';
import type { AutomationActivity } from '@gitroom/orchestrator/activities/automation.activity';

// a run was queued on the channel, the runs themselves stay in the database
export const newAutomationRun = defineSignal('newAutomationRun');

// One workflow per channel (automation_<integrationId>): the queued runs of a
// channel are answered one by one, oldest first, so the platform's per
// account limit holds across all the workers. Waiting for the next comment
// costs nothing, and the history only ever holds run ids.
export async function automationWorkflow({
  organizationId,
  integrationId,
  taskQueue,
}: {
  organizationId: string;
  integrationId: string;
  taskQueue: string;
}) {
  // the activities run on the provider queue, like the posts
  const { runAutomation, nextAutomationRun, failAutomationRun } =
    proxyActivities<AutomationActivity>({
      startToCloseTimeout: '10 minute',
      taskQueue,
      retry: {
        maximumAttempts: 3,
        backoffCoefficient: 1,
        initialInterval: '2 minutes',
      },
    });

  // runs can be waiting already when the workflow starts
  let wake = true;
  setHandler(newAutomationRun, () => {
    wake = true;
  });

  while (true) {
    await condition(() => wake);
    wake = false;

    let previous = '';
    while (true) {
      const runId = await nextAutomationRun({ integrationId });

      // the same run again could not be closed, the daily cleanup does
      if (!runId || runId === previous) {
        break;
      }
      previous = runId;

      try {
        await runAutomation({ runId });
      } catch (err) {
        // the actions that went through are never sent again
        try {
          await failAutomationRun({
            runId,
            reason: 'The automation could not run, please try again later',
          });
        } catch (e) {
          /** the daily cleanup closes it **/
        }
      }

      // Meta allows 750 private replies an hour on an account, a burst of
      // comments is answered at most one every 5 seconds
      await sleep('5 seconds');

      if (workflowInfo().continueAsNewSuggested) {
        return await continueAsNew<typeof automationWorkflow>({
          organizationId,
          integrationId,
          taskQueue,
        });
      }
    }
  }
}
