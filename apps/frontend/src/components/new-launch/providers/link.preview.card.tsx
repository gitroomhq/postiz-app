'use client';

import { FC, useCallback } from 'react';
import useSWR from 'swr';
import { useDebounce } from 'use-debounce';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

type LinkPreview = {
  url?: string;
  title?: string;
  description?: string;
  image?: string;
};

const useLinkPreview = (url: string) => {
  const fetch = useFetch();
  const load = useCallback(
    async () =>
      (await (
        await fetch(`/posts/link-preview?url=${encodeURIComponent(url)}`)
      ).json()) as LinkPreview,
    [url]
  );
  return useSWR(url ? `link-preview-${url}` : null, load, {
    revalidateOnFocus: false,
  });
};

export const LinkPreviewCard: FC<{
  url?: string;
  variant?: 'facebook' | 'linkedin';
}> = ({ url, variant = 'facebook' }) => {
  const [debouncedUrl] = useDebounce((url || '').trim(), 500);
  const isUrl = /^https?:\/\/\S+$/i.test(debouncedUrl);
  const { data } = useLinkPreview(isUrl ? debouncedUrl : '');

  if (!isUrl || !data?.title) {
    return null;
  }

  let domain = '';
  try {
    domain = new URL(data.url || debouncedUrl).hostname.replace(/^www\./, '');
  } catch (err) {}

  if (variant === 'linkedin') {
    return (
      <a
        href={debouncedUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-[12px] p-[8px] rounded-[8px] border border-borderLinkedin"
      >
        {!!data.image && (
          <img
            src={data.image}
            alt={data.title}
            className="w-[128px] h-[72px] shrink-0 rounded-[6px] object-cover"
          />
        )}
        <div className="flex flex-col gap-[4px] min-w-0">
          <div className="text-[14px] font-[600] line-clamp-2">{data.title}</div>
          <div className="text-[12px] text-textLinkedin">{domain}</div>
        </div>
      </a>
    );
  }

  return (
    <a
      href={debouncedUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="-mx-[15px] flex flex-col border-y border-borderLinkedin"
    >
      {!!data.image && (
        <img
          src={data.image}
          alt={data.title}
          className="w-full aspect-[1.91/1] object-cover"
        />
      )}
      <div className="flex flex-col gap-[2px] px-[15px] py-[10px] bg-newBgColorInner">
        <div className="text-[12px] uppercase text-textLinkedin">{domain}</div>
        <div className="text-[15px] font-[600] line-clamp-2">{data.title}</div>
      </div>
    </a>
  );
};
