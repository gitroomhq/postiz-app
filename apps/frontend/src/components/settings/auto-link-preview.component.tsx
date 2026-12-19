'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';
import { Slider } from '@gitroom/react/form/slider';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const useAutoLinkPreview = () => {
  const fetch = useFetch();

  const load = useCallback(async () => {
    return (await fetch('/settings/auto-link-preview')).json();
  }, []);

  return useSWR<{ autoLinkPreview: boolean }>('auto-link-preview', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
  });
};

const AutoLinkPreviewComponent = () => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const { data, isLoading, mutate } = useAutoLinkPreview();
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    setEnabled(!!data?.autoLinkPreview);
  }, [data]);

  const handleChange = useCallback(
    async (value: 'on' | 'off') => {
      const autoLinkPreview = value === 'on';
      setEnabled(autoLinkPreview);

      await fetch('/settings/auto-link-preview', {
        method: 'POST',
        body: JSON.stringify({ autoLinkPreview }),
      });

      mutate({ autoLinkPreview });
      toaster.show(t('settings_updated', 'Settings updated'), 'success');
    },
    [fetch, mutate, toaster, t]
  );

  if (isLoading) {
    return (
      <div className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px]">
        <div className="animate-pulse">{t('loading', 'Loading...')}</div>
      </div>
    );
  }

  return (
    <div className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px] flex flex-col gap-[24px]">
      <div className="mt-[4px]">
        {t('link_preview_cards', 'Link Preview Cards')}
      </div>
      <div className="flex items-center justify-between gap-[24px]">
        <div className="flex flex-col flex-1">
          <div className="text-[14px]">
            {t('auto_link_preview', 'Automatic link preview cards')}
          </div>
          <div className="text-[12px] text-customColor18">
            {t(
              'auto_link_preview_description',
              'Facebook and LinkedIn posts without media get a link preview card for the first link in their text. Each channel shows the link in its Link preview URL setting, where you can change it or clear it for no card. Applies to posts created in the editor, the public API and MCP.'
            )}
          </div>
        </div>
        <Slider
          value={enabled ? 'on' : 'off'}
          onChange={handleChange}
          fill={true}
        />
      </div>
    </div>
  );
};

export default AutoLinkPreviewComponent;
