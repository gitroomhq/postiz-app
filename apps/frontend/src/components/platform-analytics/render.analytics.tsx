import { FC, useCallback, useMemo, useState } from 'react';
import { Integration } from '@prisma/client';
import useSWR from 'swr';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  AnalyticsMetric,
  MetricTile,
  formatMetric,
  isSeries,
  metricTotal,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { AnalyticsChart } from '@gitroom/frontend/components/platform-analytics/analytics.chart';
import { BreakdownPanels } from '@gitroom/frontend/components/platform-analytics/analytics.breakdowns';
import { TopPosts } from '@gitroom/frontend/components/platform-analytics/analytics.top.posts';

// Headline numbers on top (fewer on phones), the rest in the "More metrics" list
const MAX_TILES = 5;
const MAX_MOBILE_TILES = 4;

const Skeleton: FC = () => (
  <div className="flex flex-col gap-[16px]">
    <div className="grid grid-cols-4 mobile:grid-cols-2 gap-[1px] rounded-[12px] overflow-hidden border border-newTableBorder bg-newTableBorder">
      {[0, 1, 2, 3].map((tile) => (
        <div key={tile} className="h-[104px] bg-newTableHeader">
          <div className="m-[16px] h-[60px] rounded-[8px] bg-newBgLineColor animate-pulse" />
        </div>
      ))}
    </div>
    <div className="h-[372px] mobile:h-[272px] rounded-[12px] border border-newTableBorder bg-newTableHeader p-[16px]">
      <div className="h-full rounded-[8px] bg-newBgLineColor animate-pulse" />
    </div>
  </div>
);

const EmptyState: FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const t = useT();

  return (
    <div className="flex flex-col items-center justify-center py-[48px] px-[24px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
      <div className="w-[48px] h-[48px] mb-[16px] rounded-full bg-[#612bd3]/10 flex items-center justify-center">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-[#612bd3]"
        >
          <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          <path d="M12 8v4l2 2" />
        </svg>
      </div>
      <p className="text-[15px] text-newTableText text-center mb-[12px]">
        {t(
          'no_analytics_to_show_for_this_channel',
          'No analytics to show for this channel. If you expected to see data, try reconnecting the channel.'
        )}
      </p>
      <button
        onClick={onRefresh}
        className="inline-flex items-center gap-[6px] px-[16px] py-[8px] text-[14px] font-medium text-white bg-[#612bd3] hover:bg-[#5023b8] rounded-[8px] transition-colors"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M23 4v6h-6M1 20v-6h6" />
          <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
        </svg>
        {t('reconnect_channel', 'Reconnect channel')}
      </button>
    </div>
  );
};

export const RenderAnalytics: FC<{
  integration: Integration;
  date: number;
}> = (props) => {
  const { integration, date } = props;
  const fetch = useFetch();
  const t = useT();

  const load = useCallback(async () => {
    return (await fetch(`/analytics/${integration.id}?date=${date}`)).json();
  }, [integration, date]);

  const { data, isLoading } = useSWR(
    `/analytics-${integration?.id}-${date}`,
    load,
    {
      refreshInterval: 0,
      refreshWhenHidden: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      refreshWhenOffline: false,
      revalidateOnMount: true,
    }
  );

  const refreshChannel = useCallback(
    (
        integrationData: Integration & {
          identifier: string;
        }
      ) =>
      async () => {
        const { url } = await (
          await fetch(
            `/integrations/social/${integrationData.identifier}?refresh=${integrationData.internalId}&page=analytics`,
            {
              method: 'GET',
            }
          )
        ).json();
        window.location.href = url;
      },
    []
  );

  const metrics: AnalyticsMetric[] = useMemo(
    () => (Array.isArray(data) ? data : []),
    [data]
  );

  // metrics with a point per day first, they can drive the chart
  const ordered = useMemo(
    () => [
      ...metrics.filter((metric) => isSeries(metric)),
      ...metrics.filter((metric) => !isSeries(metric)),
    ],
    [metrics]
  );
  const tiles = ordered.slice(0, MAX_TILES);
  // the tiles phones don't show join the list there
  const rest = ordered.slice(MAX_MOBILE_TILES);

  const [selected, setSelected] = useState<string>();
  const chartMetric =
    ordered.find((metric) => metric.label === selected && isSeries(metric)) ||
    ordered.find((metric) => isSeries(metric));

  if (isLoading) {
    return <Skeleton />;
  }

  if (!metrics.length) {
    return <EmptyState onRefresh={refreshChannel(integration as any)} />;
  }

  return (
    <div className="flex flex-col gap-[16px] min-w-0">
      <div
        className={clsx(
          'grid gap-[1px] rounded-[12px] overflow-hidden border border-newTableBorder bg-newTableBorder mobile:grid-cols-2',
          [
            '',
            'grid-cols-1',
            'grid-cols-2',
            'grid-cols-3',
            'grid-cols-4',
            'grid-cols-5',
          ][tiles.length]
        )}
      >
        {tiles.map((metric, index) => (
          <MetricTile
            key={metric.label}
            className={clsx(
              index >= MAX_MOBILE_TILES && 'mobile:hidden',
              // an odd last tile on phones takes the whole row
              index === Math.min(tiles.length, MAX_MOBILE_TILES) - 1 &&
                index % 2 === 0 &&
                'mobile:col-span-2'
            )}
            metric={metric}
            selected={chartMetric?.label === metric.label}
            onClick={
              isSeries(metric) ? () => setSelected(metric.label) : undefined
            }
          />
        ))}
      </div>

      {chartMetric && (
        <div className="p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
          <AnalyticsChart metric={chartMetric} />
        </div>
      )}

      <BreakdownPanels metrics={metrics} />

      {!!rest.length && (
        <div
          className={clsx(
            'flex flex-col gap-[12px] p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px]',
            ordered.length <= MAX_TILES && 'hidden mobile:flex'
          )}
        >
          <div className="text-[15px] font-[600]">
            {t('analytics_more_metrics', 'More metrics')}
          </div>
          <div className="grid grid-cols-3 mobile:grid-cols-2 gap-x-[24px] gap-y-[4px]">
            {rest.map((metric, index) => {
              const value = metricTotal(metric);
              // a tile on wide screens, in this list on phones only
              const tileOnDesktop = index < MAX_TILES - MAX_MOBILE_TILES;
              const content = (
                <>
                  <span className="truncate text-textItemBlur">
                    {metric.label}
                  </span>
                  <span
                    className="tabular-nums font-[500]"
                    title={formatMetric(value, metric, false)}
                  >
                    {formatMetric(value, metric)}
                  </span>
                </>
              );
              const className = clsx(
                'flex items-center justify-between gap-[12px] py-[8px] px-[8px] border-b border-newTableBorder text-[14px] text-start',
                tileOnDesktop && 'hidden mobile:flex'
              );

              return isSeries(metric) ? (
                <button
                  type="button"
                  key={metric.label}
                  onClick={() => setSelected(metric.label)}
                  className={clsx(
                    className,
                    'rounded-[6px] hover:bg-boxHover',
                    chartMetric?.label === metric.label && 'bg-boxHover'
                  )}
                >
                  {content}
                </button>
              ) : (
                <div key={metric.label} className={className}>
                  {content}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <TopPosts integrationId={integration.id} date={date} />
    </div>
  );
};
