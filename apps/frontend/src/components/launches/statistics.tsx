import React, { FC, Fragment, useCallback, useMemo, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Select } from '@gitroom/react/form/select';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { MissingReleaseModal } from '@gitroom/frontend/components/launches/missing-release.modal';
import {
  AnalyticsMetric,
  MetricTile,
  formatMetric,
  isSeries,
  metricTotal,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { BreakdownPanels } from '@gitroom/frontend/components/platform-analytics/analytics.breakdowns';
import { AnalyticsChart } from '@gitroom/frontend/components/platform-analytics/analytics.chart';

// Headline numbers of a post, the rest in one line under them
const MAX_TILES = 4;

export const StatisticsModal: FC<{
  postId: string;
}> = (props) => {
  const { postId } = props;
  const t = useT();
  const fetch = useFetch();
  const [dateRange, setDateRange] = useState(7);

  const loadStatistics = useCallback(async () => {
    return (await fetch(`/posts/${postId}/statistics`)).json();
  }, [postId, fetch]);

  const loadPostAnalytics = useCallback(async () => {
    return (await fetch(`/analytics/post/${postId}?date=${dateRange}`)).json();
  }, [postId, dateRange, fetch]);

  const { data: statisticsData, isLoading: isLoadingStatistics } = useSWR(
    `/posts/${postId}/statistics`,
    loadStatistics
  );

  const { data: analyticsData, isLoading: isLoadingAnalytics, mutate: mutateAnalytics } = useSWR(
    `/analytics/post/${postId}?date=${dateRange}`,
    loadPostAnalytics,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );

  const isMissing = analyticsData && !Array.isArray(analyticsData) && analyticsData.missing;

  const dateOptions = useMemo(() => {
    return [
      { key: 7, value: t('7_days', '7 Days') },
      { key: 30, value: t('30_days', '30 Days') },
      { key: 90, value: t('90_days', '90 Days') },
    ];
  }, [t]);

  const metrics: AnalyticsMetric[] = useMemo(
    () => (Array.isArray(analyticsData) ? analyticsData : []),
    [analyticsData]
  );
  const series = metrics.find((metric) => isSeries(metric));

  const isLoading = isLoadingStatistics || isLoadingAnalytics;

  return (
    <div className="relative min-h-[200px]">
      {isLoading ? (
        <div className="flex items-center justify-center py-[40px]">
          <LoadingComponent />
        </div>
      ) : isMissing ? (
        <MissingReleaseModal postId={postId} onSuccess={() => mutateAnalytics()} />
      ) : (
        <div className="flex flex-col gap-[24px]">
          {/* Post Analytics Section */}
          {analyticsData && Array.isArray(analyticsData) && analyticsData.length > 0 && (
            <div className="flex flex-col gap-[14px]">
              <div className="flex items-center justify-between">
                <h3 className="text-[18px] font-[500]">
                  {t('post_analytics', 'Post Analytics')}
                </h3>
                <div className="max-w-[150px]">
                  <Select
                    label=""
                    name="date"
                    disableForm={true}
                    hideErrors={true}
                    value={dateRange}
                    onChange={(e) => setDateRange(+e.target.value)}
                  >
                    {dateOptions.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.value}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div
                className={clsx(
                  'grid gap-[1px] rounded-[12px] overflow-hidden border border-newTableBorder bg-newTableBorder mobile:grid-cols-2',
                  ['', 'grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4'][
                    Math.min(metrics.length, MAX_TILES)
                  ]
                )}
              >
                {metrics.slice(0, MAX_TILES).map((metric, index, tiles) => (
                  <MetricTile
                    key={metric.label}
                    metric={metric}
                    // an odd last tile on phones takes the whole row
                    className={clsx(
                      index === tiles.length - 1 &&
                        index % 2 === 0 &&
                        'mobile:col-span-2'
                    )}
                  />
                ))}
              </div>
              {metrics.length > MAX_TILES && (
                <div className="flex flex-wrap gap-x-[20px] gap-y-[6px] text-[14px]">
                  {metrics.slice(MAX_TILES).map((metric) => (
                    <div key={metric.label} className="flex gap-[6px]">
                      <span className="text-textItemBlur">{metric.label}</span>
                      <span className="font-[500] tabular-nums">
                        {formatMetric(metricTotal(metric), metric)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <BreakdownPanels metrics={metrics} />
              {series && (
                <div className="p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
                  <AnalyticsChart metric={series} className="h-[220px]" />
                </div>
              )}
            </div>
          )}

          {/* Short Links Statistics Section */}
          <div className="flex flex-col gap-[14px]">
            <h3 className="text-[18px] font-[500]">
              {t('short_links_statistics', 'Short Links Statistics')}
            </h3>
            {statisticsData?.clicks?.length === 0 ? (
              <div className="text-gray-400">
                {t('no_short_link_results', 'No short link results')}
              </div>
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_80px] rounded-[12px] overflow-hidden border border-newTableBorder text-[14px]">
                <div className="bg-newTableHeader px-[12px] py-[8px] text-[12px] font-[500] uppercase text-textItemBlur">
                  {t('short_link', 'Short Link')}
                </div>
                <div className="bg-newTableHeader px-[12px] py-[8px] text-[12px] font-[500] uppercase text-textItemBlur">
                  {t('original_link', 'Original Link')}
                </div>
                <div className="bg-newTableHeader px-[12px] py-[8px] text-[12px] font-[500] uppercase text-textItemBlur text-end">
                  {t('clicks', 'Clicks')}
                </div>
                {statisticsData?.clicks?.map((p: any) => (
                  <Fragment key={p.short}>
                    <div className="px-[12px] py-[10px] border-t border-newTableBorder truncate">
                      {p.short}
                    </div>
                    <div className="px-[12px] py-[10px] border-t border-newTableBorder truncate">
                      {p.original}
                    </div>
                    <div className="px-[12px] py-[10px] border-t border-newTableBorder text-end tabular-nums">
                      {p.clicks}
                    </div>
                  </Fragment>
                ))}
              </div>
            )}
          </div>

          {/* No analytics available message */}
          {(!analyticsData || !Array.isArray(analyticsData) || analyticsData.length === 0) &&
            (!statisticsData?.clicks || statisticsData.clicks.length === 0) && (
              <div className="text-center text-gray-400 py-[20px]">
                {t('no_statistics_available', 'No statistics available for this post')}
              </div>
            )}
        </div>
      )}
    </div>
  );
};
