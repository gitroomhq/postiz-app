import {
  condition,
  defineSignal,
  proxyActivities,
  setHandler,
  sleep,
} from '@temporalio/workflow';
import type { AdsActivity } from '@gitroom/orchestrator/activities/ads.activity';

// the change was approved or rejected, the change itself stays in the database
export const adChangeDecision = defineSignal('adChangeDecision');

// One workflow per ad change (ad_change_<id>): it waits for the post of a
// boost to be published, then for someone to approve (reminding the admins
// before it expires), applies the change on the ad network once, and a week
// later reads its numbers again to show what it did. Only the change's id is
// in the history.
export async function adChangeWorkflow({
  changeId,
}: {
  changeId: string;
  organizationId: string;
}) {
  const { nextAdChangeStep } = proxyActivities<AdsActivity>({
    startToCloseTimeout: '2 minute',
    retry: {
      maximumAttempts: 5,
      backoffCoefficient: 2,
      initialInterval: '1 minute',
    },
  });
  // the last step: a change left open with no workflow would never move
  // again (an approved pause never applied, its spend counted as pending),
  // so closing it is tried until the database answers (no maximumAttempts
  // is unlimited, Temporal refuses 0)
  const { closeAdChange } = proxyActivities<AdsActivity>({
    startToCloseTimeout: '2 minute',
    retry: {
      backoffCoefficient: 2,
      initialInterval: '1 minute',
      maximumInterval: '30 minute',
    },
  });

  let decisions = 0;
  setHandler(adChangeDecision, () => {
    decisions++;
  });

  while (true) {
    // a decision that arrives while the step is read still wakes the wait
    const seen = decisions;
    let next: Awaited<ReturnType<AdsActivity['nextAdChangeStep']>>;
    try {
      next = await nextAdChangeStep({ changeId });
    } catch (err) {
      // closed instead of staying open with nothing following it
      await closeAdChange({ changeId });
      return;
    }

    if (next.step === 'DONE') {
      return;
    }

    if (next.step === 'WAIT') {
      await condition(() => decisions > seen, next.waitMs || 60_000);
      continue;
    }

    // what calls the ad network runs on its own queue, under its limits
    if (next.step === 'IMPACT') {
      const { readAdChangeImpact } = proxyActivities<AdsActivity>({
        taskQueue: next.taskQueue || 'main',
        // no worker on the network's queue (ADS_ENABLED off there): given up
        scheduleToStartTimeout: '1 hour',
        startToCloseTimeout: '5 minute',
        retry: {
          maximumAttempts: 3,
          backoffCoefficient: 2,
          initialInterval: '5 minute',
        },
      });
      try {
        await readAdChangeImpact({ changeId });
      } catch (err) {
        // the numbers could not be read: shown as such
        await closeAdChange({ changeId });
        return;
      }
      continue;
    }

    // a create must never be sent twice: an attempt first moves the change
    // from APPROVED to APPLYING, and one that finds it APPLYING already sends
    // nothing and fails for good, so it is closed below. A failure before
    // the claim (the database for a moment) is tried again: an approved
    // pause must not be dropped while the ads spend. Not picked up within an
    // hour (no worker on the network's queue), nothing was sent: it is
    // closed as failed.
    const { applyAdChange } = proxyActivities<AdsActivity>({
      taskQueue: next.taskQueue || 'main',
      scheduleToStartTimeout: '1 hour',
      startToCloseTimeout: '15 minute',
      retry: {
        maximumAttempts: 3,
        initialInterval: '30 seconds',
        backoffCoefficient: 2,
      },
    });
    try {
      // refused for a moment (too many requests) or its answer lost: the
      // change is approved again and tried after a wait, the network's
      // queue free for others meanwhile
      const applied = await applyAdChange({ changeId });
      if (applied?.retryInSeconds) {
        await sleep(applied.retryInSeconds * 1000);
      }
    } catch (err) {
      await closeAdChange({ changeId });
    }
  }
}
