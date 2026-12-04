import {
  condition,
  defineSignal,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import type { AdsActivity } from '@gitroom/orchestrator/activities/ads.activity';

// the change was approved or rejected, the change itself stays in the database
export const adChangeDecision = defineSignal('adChangeDecision');

// One workflow per ad change (ad_change_<id>): it waits for the post of a
// boost to be published, then for someone to approve, then applies the change
// on the ad network once. Only the change's id is in the history.
export async function adChangeWorkflow({
  changeId,
}: {
  changeId: string;
  organizationId: string;
}) {
  const { nextAdChangeStep, closeAdChange } = proxyActivities<AdsActivity>({
    startToCloseTimeout: '2 minute',
    retry: {
      maximumAttempts: 5,
      backoffCoefficient: 2,
      initialInterval: '1 minute',
    },
  });

  // a create must never be sent twice: a single attempt, and a failure is
  // reported instead of retried
  const { applyAdChange } = proxyActivities<AdsActivity>({
    startToCloseTimeout: '15 minute',
    retry: {
      maximumAttempts: 1,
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

    try {
      await applyAdChange({ changeId });
    } catch (err) {
      await closeAdChange({ changeId });
    }
    return;
  }
}
