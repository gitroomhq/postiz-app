import { FC, useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { formatMetric } from '@gitroom/frontend/components/platform-analytics/analytics.metric';

interface ChannelPost {
  id: string;
  content: string;
  image: string;
  publishDate: string;
  releaseURL?: string;
  analytics: Array<{
    label: string;
    total: string;
    average?: boolean;
    ratio?: boolean;
  }>;
}

const useChannelPosts = (integrationId: string, date: number) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch(`/analytics/${integrationId}/posts?date=${date}`)).json();
  }, [integrationId, date]);

  return useSWR<ChannelPost[]>(
    `analytics-posts-${integrationId}-${date}`,
    load,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const isVideo = (path: string) => /\.(mp4|mov|webm)(\?|$)/i.test(path);

// The channel's posts of the period with their metrics, sortable by any of
// them. Hidden when the channel has no post metrics.
export const TopPosts: FC<{ integrationId: string; date: number }> = ({
  integrationId,
  date,
}) => {
  const t = useT();
  const mediaDirectory = useMediaDirectory();
  const { data, isLoading } = useChannelPosts(integrationId, date);
  const posts = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  // the metrics most posts have, as columns
  const columns = useMemo(() => {
    const count = new Map<string, number>();
    for (const post of posts) {
      for (const metric of post.analytics) {
        count.set(metric.label, (count.get(metric.label) || 0) + 1);
      }
    }
    return [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([label]) => label);
  }, [posts]);

  const [sortBy, setSortBy] = useState<string>();
  const sortColumn = sortBy && columns.includes(sortBy) ? sortBy : columns[0];

  const sorted = useMemo(() => {
    const value = (post: ChannelPost) =>
      Number(post.analytics.find((p) => p.label === sortColumn)?.total) || 0;
    return [...posts].sort((a, b) => value(b) - value(a));
  }, [posts, sortColumn]);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-[12px] p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
        <div className="text-[15px] font-[600]">
          {t('analytics_top_posts', 'Top posts')}
        </div>
        {[0, 1, 2].map((row) => (
          <div
            key={row}
            className="h-[48px] rounded-[8px] bg-newBgLineColor animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (!columns.length) {
    return null;
  }

  return (
    <div className="flex flex-col gap-[8px] p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px] min-w-0">
      <div className="text-[15px] font-[600] pb-[4px]">
        {t('analytics_top_posts', 'Top posts')}
      </div>
      <div className="flex items-center gap-[12px] px-[8px] text-[12px] font-[500] uppercase tracking-[0.04em] text-textItemBlur mobile:hidden">
        <div className="flex-1">{t('post', 'Post')}</div>
        <div className="w-[80px]">{t('published', 'Published')}</div>
        {columns.map((column) => (
          <button
            type="button"
            key={column}
            onClick={() => setSortBy(column)}
            className={clsx(
              'w-[110px] text-end uppercase truncate',
              column === sortColumn && 'text-newTextColor'
            )}
          >
            {column}
            {column === sortColumn ? ' ↓' : ''}
          </button>
        ))}
      </div>
      {sorted.map((post) => (
        <a
          key={post.id}
          href={post.releaseURL || undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-[12px] p-[8px] min-w-0 rounded-[8px] hover:bg-boxHover mobile:flex-col mobile:items-stretch"
        >
          <div className="flex flex-1 items-center gap-[12px] min-w-0">
            <div className="w-[40px] h-[40px] shrink-0 rounded-[6px] overflow-hidden bg-newBgLineColor flex items-center justify-center">
              {post.image && !isVideo(post.image) ? (
                <img
                  src={mediaDirectory.set(post.image)}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="text-textItemBlur"
                >
                  {post.image ? (
                    <path d="M8 5v14l11-7z" />
                  ) : (
                    <path d="M4 6h16M4 12h16M4 18h10" />
                  )}
                </svg>
              )}
            </div>
            <div className="flex-1 min-w-0 text-[14px] truncate">
              {post.content || '-'}
            </div>
            <div className="w-[80px] shrink-0 text-[13px] text-textItemBlur mobile:w-auto">
              {dayjs(post.publishDate).format('MMM D')}
            </div>
          </div>
          <div className="flex items-center gap-[12px] mobile:flex-wrap mobile:gap-x-[16px] mobile:ps-[52px]">
            {columns.map((column) => {
              const metric = post.analytics.find((p) => p.label === column);
              return (
                <div
                  key={column}
                  className="w-[110px] text-end text-[14px] tabular-nums mobile:w-auto mobile:text-start"
                >
                  <span className="hidden mobile:inline text-textItemBlur">
                    {column}{' '}
                  </span>
                  {metric ? formatMetric(Number(metric.total) || 0, metric) : '-'}
                </div>
              );
            })}
          </div>
        </a>
      ))}
    </div>
  );
};
