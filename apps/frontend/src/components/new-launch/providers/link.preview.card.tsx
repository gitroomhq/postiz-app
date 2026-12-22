'use client';

import { FC, useCallback, useEffect, useRef } from 'react';
import useSWR from 'swr';
import { useDebounce } from 'use-debounce';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { firstLink } from '@gitroom/helpers/utils/strip.links';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useAutoLinkPreview } from '@gitroom/frontend/components/settings/auto-link-preview.component';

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
  variant?: 'facebook' | 'linkedin' | 'reddit';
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

  if (variant === 'reddit') {
    return (
      <a
        href={debouncedUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex flex-col mb-[8px] rounded-[12px] overflow-hidden border border-borderLinkedin"
      >
        {!!data.image && (
          <img
            src={data.image}
            alt={data.title}
            className="w-full aspect-[1.91/1] object-cover"
          />
        )}
        <div className="flex flex-col gap-[2px] px-[12px] py-[8px]">
          <div className="text-[12px] text-textLinkedin">{domain}</div>
          <div className="text-[14px] line-clamp-2">
            {data.description || data.title}
          </div>
        </div>
      </a>
    );
  }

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

// With the organization's automatic link preview on, the channel's url setting
// follows the first link of its text (3s after typing stops), until the user
// types their own link there or clears it for no card
export const useAutoLinkPreviewUrl = (applies: boolean) => {
  const { data } = useAutoLinkPreview();
  const { value } = useIntegration();
  const { watch, setValue } = useSettings();
  const url: string = watch('url') || '';
  const enabled = !!data?.autoLinkPreview && applies;
  const [link] = useDebounce(
    value?.[0]?.image?.length ? '' : firstLink(value?.[0]?.content),
    3000
  );
  const filled = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!enabled || url !== (filled.current ?? '') || link === url) {
      return;
    }
    if (!link && filled.current === undefined) {
      return;
    }
    filled.current = link;
    setValue('url', link);
  }, [enabled, link, url, setValue]);

  return enabled;
};

export const AutoLinkPreviewNote: FC = () => {
  const t = useT();
  return (
    <div className="text-[12px] opacity-70 mt-[8px]">
      {t(
        'auto_link_preview_note',
        'Filled automatically from the first link in the post. Change it for another card, or clear it for no card.'
      )}
    </div>
  );
};
