'use client';

import React, { FC, ReactNode, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';

export type ReconnectPage = 'calendar' | 'analytics' | 'automations';

// where a reconnect that started on a page goes back to
export const reconnectPagePath: Record<ReconnectPage, string> = {
  calendar: '/launches',
  analytics: '/analytics',
  automations: '/automations',
};

export type ReconnectFeature = {
  key: string;
  title: string;
  description: string;
  pages: ReconnectPage[];
};

export interface ReconnectChannel {
  id: string;
  name: string;
  picture?: string | null;
  identifier: string;
  internalId?: string;
  isCustomFields?: boolean;
  isChromeExtension?: boolean;
  disabled?: boolean;
  refreshNeeded?: boolean;
  inBetweenSteps?: boolean;
  missingFeatures?: ReconnectFeature[];
}

// what a reconnect would add to a channel that works, for one page (the
// calendar's channel list suggests every feature): nothing is suggested to a
// channel that has to be reconnected or enabled first
export const suggestedFeatures = (
  page: ReconnectPage,
  channel?: ReconnectChannel
) =>
  !channel ||
  channel.disabled ||
  channel.refreshNeeded ||
  channel.inBetweenSteps
    ? []
    : (channel.missingFeatures || []).filter(
        (feature) => page === 'calendar' || feature.pages.includes(page)
      );

export const useReconnect = (page: ReconnectPage) => {
  const fetch = useFetch();
  const router = useRouter();

  return useCallback(
    (channel: ReconnectChannel) => async () => {
      // credentials and extension channels reconnect from the calendar
      if (channel.isCustomFields || channel.isChromeExtension) {
        router.push('/launches');
        return;
      }
      if (!channel.internalId) {
        return;
      }
      const { url } = await (
        await fetch(
          `/integrations/social/${encodeURIComponent(
            channel.identifier
          )}?refresh=${encodeURIComponent(channel.internalId)}&page=${page}`
        )
      )
        .json()
        .catch(() => ({}));
      if (url) {
        window.location.href = url;
      }
    },
    [page]
  );
};

export const ReconnectBanner: FC<{
  title: string;
  description: string;
  children?: ReactNode;
}> = (props) => {
  const { title, description, children } = props;
  return (
    <div
      role="status"
      className="flex flex-col gap-[12px] p-[16px] rounded-[12px] bg-newTableHeader border border-newTableBorder border-s-[3px] border-s-btnPrimary"
    >
      <div className="flex flex-col gap-[2px]">
        <div className="text-[14px] font-[600]">{title}</div>
        <div className="text-[13px] text-textItemBlur">{description}</div>
      </div>
      {children}
    </div>
  );
};

// the channels a banner is about, with a button that reconnects them right away
export const ReconnectChannels: FC<{
  page: ReconnectPage;
  channels: ReconnectChannel[];
}> = (props) => {
  const { page, channels } = props;
  const t = useT();
  const reconnect = useReconnect(page);

  return (
    <div className="flex flex-wrap gap-[8px]">
      {channels.map((channel) => (
        <div
          key={channel.id}
          className="flex items-center gap-[8px] h-[40px] ps-[6px] pe-[4px] rounded-full bg-newBgColorInner border border-newTableBorder"
        >
          <ImageWithFallback
            src={channel.picture || '/no-picture.jpg'}
            fallbackSrc="/no-picture.jpg"
            alt=""
            width={28}
            height={28}
            className="w-[28px] h-[28px] rounded-full"
          />
          <span className="text-[13px] truncate max-w-[180px]">
            {channel.name}
          </span>
          <button
            type="button"
            onClick={reconnect(channel)}
            className="h-[32px] px-[12px] rounded-full bg-btnPrimary text-white text-[13px] font-[500]"
          >
            {t('reconnect', 'Reconnect')}
          </button>
        </div>
      ))}
    </div>
  );
};

const ReconnectSuggested: FC<{
  page: ReconnectPage;
  channel: ReconnectChannel;
}> = (props) => {
  const { page, channel } = props;
  const t = useT();
  const reconnect = useReconnect(page);

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[13px] text-textItemBlur">
        {t(
          'reconnect_suggested_description',
          'This channel keeps working as it is. Reconnecting it adds what was released after it was connected:'
        )}
      </div>
      {suggestedFeatures(page, channel).map((feature) => (
        <ReconnectBanner
          key={feature.key}
          title={feature.title}
          description={feature.description}
        />
      ))}
      <Button onClick={reconnect(channel)}>
        {t('reconnect_channel', 'Reconnect channel')}
      </Button>
    </div>
  );
};

export const useReconnectSuggested = (page: ReconnectPage) => {
  const modal = useModals();
  const t = useT();

  return useCallback(
    (channel: ReconnectChannel) => () => {
      modal.openModal({
        title: t('reconnect_suggested_title', 'Reconnect {{name}}', {
          name: channel.name,
          interpolation: { escapeValue: false },
        }),
        classNames: {
          modal: 'md',
        },
        withCloseButton: true,
        closeOnEscape: true,
        closeOnClickOutside: true,
        children: <ReconnectSuggested page={page} channel={channel} />,
      });
    },
    [t, page]
  );
};
