'use client';

import { FC, useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { CloseIcon } from '@gitroom/frontend/components/ui/icons';

interface ReviewAsk {
  show: boolean;
  platform?: string;
  url?: string;
}

const useReviewAsk = () => {
  const fetch = useFetch();
  return useSWR<ReviewAsk>(
    '/user/review-ask',
    async () => {
      return (await fetch('/user/review-ask')).json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );
};

// Shown to every user on the same schedule as the ask of the digest email,
// until it is clicked or closed
export const ReviewAskBanner: FC = () => {
  const t = useT();
  const fetch = useFetch();
  const { data, mutate } = useReviewAsk();

  const act = useCallback(
    (action: 'review' | 'close') => async () => {
      if (action === 'review' && data?.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      }

      mutate({ show: false }, { revalidate: false });
      await fetch('/user/review-ask', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
    },
    [data?.url, fetch, mutate]
  );

  if (!data?.show) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-center gap-[12px] p-[16px] rounded-[12px] bg-newTableHeader border border-newTableBorder border-s-[3px] border-s-btnPrimary mobile:flex-wrap"
    >
      <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
        <div className="text-[14px] font-[600]">
          {t('review_ask_title', 'How is Postiz working for you?')}
        </div>
        <div className="text-[13px] text-textItemBlur">
          {t(
            'review_ask_description',
            "We'd love an honest review on {{platform}}. It takes about 2 minutes.",
            { platform: data.platform, interpolation: { escapeValue: false } }
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={act('review')}
        className="h-[36px] px-[12px] rounded-[8px] bg-btnPrimary text-white text-[13px] font-[500] whitespace-nowrap mobile:order-last mobile:w-full"
      >
        {t('review_ask_button', 'Review us on {{platform}}', {
          platform: data.platform,
          interpolation: { escapeValue: false },
        })}
      </button>
      <button
        type="button"
        onClick={act('close')}
        aria-label={t('close', 'Close')}
        className="w-[36px] h-[36px] shrink-0 flex items-center justify-center rounded-[8px] text-textItemBlur hover:text-newTextColor hover:bg-boxFocused"
      >
        <CloseIcon size={16} />
      </button>
    </div>
  );
};
