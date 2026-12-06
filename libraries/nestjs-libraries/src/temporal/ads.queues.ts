import {
  AdsProviderAbstract,
  AdsProviderParams,
} from '@gitroom/nestjs-libraries/services/ads/ads.provider.interface';

// One activity-only queue per ad network for what calls the network (apply a
// change, read its numbers after), so a slow or rate limited network never
// holds the changes of the others. The limits are enforced by the Temporal
// server across every worker polling the queue; each network sets them on its
// @AdsProvider. The rest of an ad change (its next step, the reminder, closing
// it) only reads the database and stays on 'main'.
export const adsTaskQueue = (provider: string) => `ads-${provider}`;

// every network registered with @AdsProvider (DatabaseModule imports them)
export const adsQueues = () =>
  (
    (Reflect.getMetadata('ads-provider', AdsProviderAbstract) ||
      []) as AdsProviderParams[]
  ).map(({ provider, maxConcurrentJob, perSecond }) => ({
    taskQueue: adsTaskQueue(provider),
    concurrency: maxConcurrentJob,
    perSecond,
  }));
