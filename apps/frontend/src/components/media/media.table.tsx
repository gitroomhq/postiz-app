'use client';

import React, { FC, useCallback } from 'react';
import clsx from 'clsx';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { PlayIcon, TrashIcon } from '@gitroom/frontend/components/ui/icons';

export interface MediaRow {
  id: string;
  name: string;
  originalName?: string | null;
  path: string;
  thumbnail?: string | null;
  alt?: string | null;
  createdAt: string;
  type?: string;
  fileSize?: number;
}

interface MediaUsage {
  id: string;
  group: string;
  publishDate: string;
  state: 'QUEUE' | 'PUBLISHED' | 'ERROR' | 'DRAFT' | string;
  releaseURL?: string | null;
  parentPostId?: string | null;
  preview: string;
  integration: {
    id: string;
    name: string;
    picture?: string | null;
    providerIdentifier: string;
  };
}

export const isVideo = (media: { path: string; type?: string }) =>
  media.type === 'video' || hasExtension(media.path, 'mp4');

export const mediaKind = (media: { path: string; type?: string }) => {
  if (isVideo(media)) {
    return 'video';
  }
  if (hasExtension(media.path, 'gif')) {
    return 'gif';
  }
  return 'image';
};

const formatSize = (bytes?: number) => {
  if (!bytes) {
    return '—';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
};

const stateStyle: Record<string, string> = {
  PUBLISHED: 'bg-green-500/15 text-green-500',
  ERROR: 'bg-red-500/15 text-red-500',
  QUEUE: 'bg-[#612BD3]/15 text-[#8B5CF6]',
  DRAFT: 'bg-newTextColor/10 text-newTextColor/70',
};

// the posts each media on the page is used in
export const useMediaUsage = (ids: string[]) => {
  const fetch = useFetch();
  const key = ids.length ? `media-usage-${ids.join(',')}` : null;
  const load = useCallback(async () => {
    return (await fetch(`/media/usage?ids=${ids.join(',')}`)).json();
  }, [ids.join(',')]);
  return useSWR<Record<string, MediaUsage[]>>(key, load, {
    revalidateOnFocus: false,
  });
};

const UsageList: FC<{ usage?: MediaUsage[]; loading: boolean }> = ({
  usage,
  loading,
}) => {
  const t = useT();
  if (loading) {
    return <div className="h-[14px] w-[120px] bg-newSep rounded animate-pulse" />;
  }
  if (!usage?.length) {
    return (
      <span className="text-newTextColor/50">{t('not_used', 'Not used')}</span>
    );
  }
  // a thread repeats the same media on its comments: one line per post group
  const groups = Object.values(
    usage.reduce((all: Record<string, MediaUsage>, post) => {
      const key = `${post.group}-${post.integration.id}`;
      if (!all[key]) {
        all[key] = post;
      }
      return all;
    }, {})
  );
  return (
    <div className="flex flex-col gap-[6px]">
      {groups.slice(0, 4).map((post) => {
        const date = fromUtc(post.publishDate);
        const calendarLink = `/launches?display=day&startDate=${date.format(
          'YYYY-MM-DD'
        )}&endDate=${date.format('YYYY-MM-DD')}`;
        return (
          <div key={post.id} className="flex items-center gap-[8px] min-w-0">
            <ImageWithFallback
              fallbackSrc="/no-picture.jpg"
              src={post.integration.picture || '/no-picture.jpg'}
              className="rounded-[4px] min-w-[20px]"
              alt={post.integration.providerIdentifier}
              width={20}
              height={20}
            />
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-[6px] min-w-0">
                <a
                  href={calendarLink}
                  className="truncate font-[500] hover:underline"
                  title={post.preview || post.integration.name}
                >
                  {post.integration.name}
                </a>
                <span
                  className={clsx(
                    'text-[10px] font-[600] uppercase rounded-[4px] px-[5px] py-[1px] whitespace-nowrap',
                    stateStyle[post.state] || stateStyle.DRAFT
                  )}
                >
                  {post.state === 'QUEUE'
                    ? t('scheduled', 'Scheduled')
                    : post.state.toLowerCase()}
                </span>
              </div>
              <div className="text-[11px] text-newTextColor/60 flex gap-[6px] items-center">
                <span>{date.format('D MMM YYYY, HH:mm')}</span>
                {!!post.releaseURL && (
                  <a
                    href={post.releaseURL}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#8B5CF6] hover:underline"
                  >
                    {t('view_post', 'View post')} ↗
                  </a>
                )}
              </div>
              {!!post.preview && (
                <div className="text-[11px] text-newTextColor/50 truncate max-w-[320px]">
                  {post.preview}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {groups.length > 4 && (
        <span className="text-[11px] text-newTextColor/50">
          +{groups.length - 4} {t('more', 'more')}
        </span>
      )}
    </div>
  );
};

export const MediaTable: FC<{
  results: MediaRow[];
  selected: { id: string }[];
  standalone?: boolean;
  onSelect: (media: MediaRow) => () => void;
  onPreview: (media: MediaRow) => (e: any) => void;
  onDelete: (media: MediaRow) => (e: any) => void;
}> = ({ results, selected, standalone, onSelect, onPreview, onDelete }) => {
  const t = useT();
  const mediaDirectory = useMediaDirectory();
  const { data: usage, isLoading } = useMediaUsage(results.map((r) => r.id));

  return (
    <table className="w-full text-[13px] border-collapse">
      <thead className="sticky top-0 z-[5] bg-newBgColorInner">
        <tr className="text-start text-newTextColor/60 border-b border-newTableBorder">
          <th className="py-[8px] px-[8px] text-start font-[500] w-[72px]">
            {t('preview', 'Preview')}
          </th>
          <th className="py-[8px] px-[8px] text-start font-[500]">
            {t('name', 'Name')}
          </th>
          <th className="py-[8px] px-[8px] text-start font-[500] w-[80px]">
            {t('type', 'Type')}
          </th>
          <th className="py-[8px] px-[8px] text-start font-[500] w-[80px] mobile:hidden">
            {t('size', 'Size')}
          </th>
          <th className="py-[8px] px-[8px] text-start font-[500] w-[150px] mobile:hidden">
            {t('added', 'Added')}
          </th>
          <th className="py-[8px] px-[8px] text-start font-[500]">
            {t('used_in', 'Used in')}
          </th>
          <th className="py-[8px] px-[8px] w-[40px]" />
        </tr>
      </thead>
      <tbody>
        {results.map((media) => {
          const kind = mediaKind(media);
          const index = selected.findIndex((p) => p.id === media.id);
          const src = mediaDirectory.set(media.path);
          return (
            <tr
              key={media.id}
              onClick={onSelect(media)}
              className={clsx(
                'group border-b border-newTableBorder align-top hover:bg-boxHover',
                !standalone && 'cursor-pointer',
                index > -1 && 'bg-[#612BD3]/10'
              )}
            >
              <td className="py-[8px] px-[8px]">
                <div
                  onClick={onPreview(media)}
                  title={t('preview', 'Preview')}
                  className="relative w-[56px] h-[56px] rounded-[6px] overflow-hidden bg-black/20 cursor-zoom-in"
                >
                  {kind === 'video' ? (
                    <>
                      <VideoFrame url={src} />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="w-[22px] h-[22px] rounded-full bg-black/70 text-white flex items-center justify-center">
                          <PlayIcon size={12} />
                        </div>
                      </div>
                    </>
                  ) : (
                    <img
                      src={media.thumbnail || src}
                      className="w-full h-full object-cover"
                      alt={media.originalName || media.name}
                      loading="lazy"
                    />
                  )}
                  {index > -1 && (
                    <div className="absolute top-[2px] end-[2px] text-white text-[11px] font-[600] w-[18px] h-[18px] rounded-full bg-[#612BD3] flex items-center justify-center">
                      {index + 1}
                    </div>
                  )}
                </div>
              </td>
              <td className="py-[8px] px-[8px] max-w-[260px]">
                <div
                  className="truncate font-[500]"
                  title={media.originalName || media.name}
                >
                  {media.originalName || media.name}
                </div>
              </td>
              <td className="py-[8px] px-[8px]">
                <span
                  className={clsx(
                    'text-[11px] font-[600] uppercase rounded-[4px] px-[6px] py-[2px]',
                    kind === 'video'
                      ? 'bg-blue-500/15 text-blue-400'
                      : 'bg-amber-500/15 text-amber-500'
                  )}
                >
                  {kind === 'video'
                    ? t('video', 'Video')
                    : kind === 'gif'
                    ? 'GIF'
                    : t('photo', 'Photo')}
                </span>
              </td>
              <td className="py-[8px] px-[8px] whitespace-nowrap mobile:hidden">
                {formatSize(media.fileSize)}
              </td>
              <td className="py-[8px] px-[8px] whitespace-nowrap mobile:hidden">
                {fromUtc(media.createdAt).format('D MMM YYYY, HH:mm')}
              </td>
              <td
                className="py-[8px] px-[8px]"
                onClick={(e) => e.stopPropagation()}
              >
                <UsageList usage={usage?.[media.id]} loading={isLoading} />
              </td>
              <td className="py-[8px] px-[8px]">
                <div
                  onClick={onDelete(media)}
                  title={t('delete', 'Delete')}
                  className="opacity-0 group-hover:opacity-100 mobile:opacity-100 cursor-pointer text-red-500 hover:scale-110 transition-all"
                >
                  <TrashIcon size={18} />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};
