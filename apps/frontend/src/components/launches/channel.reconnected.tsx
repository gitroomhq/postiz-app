'use client';

import { FC, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useDecisionModal } from '@gitroom/frontend/components/layout/new-modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// A reconnect keeps a disabled channel disabled, offer to enable it
export const ChannelReconnected: FC<{
  integrations: { id: string; disabled: boolean }[];
  canEnable: boolean;
  update: (shouldReload: boolean) => void;
}> = ({ integrations, canEnable, update }) => {
  const id = useSearchParams().get('reconnected');
  const fetch = useFetch();
  const modal = useDecisionModal();
  const toast = useToaster();
  const router = useRouter();
  const t = useT();
  const shown = useRef(false);

  useEffect(() => {
    if (
      !id ||
      shown.current ||
      !integrations?.some((p) => p.id === id && p.disabled)
    ) {
      return;
    }
    shown.current = true;
    (async () => {
      const enable = await modal.open({
        title: t('channel_reconnected', 'Channel reconnected'),
        ...(canEnable
          ? {
              approveLabel: t('enable', 'Enable'),
              cancelLabel: t('not_now', 'Not now'),
              description: t(
                'channel_reconnected_enable',
                "It's currently disabled, enable it now?"
              ),
            }
          : {
              onlyApprove: true,
              approveLabel: t('ok', 'OK'),
              description: t(
                'channel_reconnected_limit',
                "It's still disabled because your plan's channel limit is reached. To enable it, disable another channel or upgrade your plan."
              ),
            }),
      });
      router.replace('/launches');
      if (!enable || !canEnable) {
        return;
      }
      const response = await fetch('/integrations/enable', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        toast.show(
          t('channel_enable_failed', 'Could not enable the channel'),
          'warning'
        );
        return;
      }
      toast.show(t('channel_enabled', 'Channel Enabled'), 'success');
      update(false);
    })();
  }, [id, integrations]);

  return null;
};
