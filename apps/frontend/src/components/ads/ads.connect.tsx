'use client';

import { FC, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { adsErrorMessage } from '@gitroom/frontend/components/ads/use.ads';

// The ad network sends the person back here after its login
export const AdsConnect: FC<{
  provider: string;
  searchParams: { code?: string; state?: string; error?: string };
}> = ({ provider, searchParams }) => {
  const t = useT();
  const fetch = useFetch();
  const router = useRouter();
  const [error, setError] = useState('');
  // a code works once, a second render must not send it again
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) {
      return;
    }
    sent.current = true;

    if (!searchParams.code || !searchParams.state) {
      setError(
        searchParams.error
          ? t('ads_connect_cancelled', 'The connection was cancelled')
          : t('could_not_connect', 'Could not connect, please try again')
      );
      return;
    }

    (async () => {
      const response = await fetch(
        `/ads/providers/${encodeURIComponent(provider)}/connect`,
        {
          method: 'POST',
          body: JSON.stringify({
            code: searchParams.code,
            state: searchParams.state,
          }),
        }
      ).catch(() => undefined);
      const body = await response?.json().catch(() => ({}));
      if (!response?.ok || !body?.id) {
        setError(
          adsErrorMessage(
            body,
            t('could_not_connect', 'Could not connect, please try again')
          )
        );
        return;
      }
      router.replace(`/ads?connection=${body.id}`);
    })();
  }, []);

  return (
    <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center text-center">
      {error ? (
        <>
          <div className="text-[20px]">{error}</div>
          <Button onClick={() => router.replace('/ads')}>
            {t('back_to_ads', 'Back to ads')}
          </Button>
        </>
      ) : (
        <LoadingComponent />
      )}
    </div>
  );
};
