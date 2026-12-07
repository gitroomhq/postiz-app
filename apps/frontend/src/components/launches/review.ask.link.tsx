'use client';

import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';

// Opened by the links of the review ask email. The action is sent from the
// page and not on the link itself: mail scanners open every link of an email
export const ReviewAskLink: FC<{ action: string }> = ({ action }) => {
  const fetch = useFetch();
  const t = useT();
  const search = useSearchParams();
  const run = useRef(false);
  const [sending, setSending] = useState(false);
  const [state, setState] = useState<
    'loading' | 'confirm' | 'done' | 'invalid'
  >(action === 'stop' ? 'confirm' : 'loading');

  const send = useCallback(async () => {
    setSending(true);
    const response = await fetch(`/public/review-ask/${action}`, {
      method: 'POST',
      body: JSON.stringify({
        user: search.get('user') || '',
        sig: search.get('sig') || '',
      }),
    });
    const data = response.ok ? await response.json() : {};
    if (data.url) {
      window.location.href = data.url;
      return;
    }

    setSending(false);
    setState(data.done ? 'done' : 'invalid');
  }, [action, search]);

  useEffect(() => {
    // the review link moves on right away, stopping the asks waits for a click
    if (action !== 'stop' && !run.current) {
      run.current = true;
      send();
    }
  }, []);

  if (state === 'loading') {
    return <LoadingComponent />;
  }

  return (
    <div className="text-newTextColor fixed start-0 top-0 w-full h-full flex justify-center items-center p-[20px]">
      <div className="flex flex-col items-center gap-[16px] max-w-[420px] p-[24px] rounded-[12px] bg-newBgColorInner border border-newTableBorder text-center">
        {state === 'confirm' && (
          <>
            <div className="text-[16px] font-[600]">
              {t('review_ask_stop_title', 'Stop asking me for a review?')}
            </div>
            <button
              type="button"
              disabled={sending}
              onClick={send}
              className="h-[36px] px-[12px] rounded-[8px] bg-btnPrimary text-white text-[13px] font-[500] disabled:opacity-50"
            >
              {t('review_ask_stop_button', "Don't ask me again")}
            </button>
          </>
        )}
        {state === 'done' && (
          <div className="text-[16px]">
            {t(
              'review_ask_stop_done',
              "Done, we won't ask you for a review again."
            )}
          </div>
        )}
        {state === 'invalid' && (
          <div className="text-[16px]">
            {t('review_ask_link_invalid', 'This link is not valid.')}
          </div>
        )}
      </div>
    </div>
  );
};
