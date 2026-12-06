'use client';

import { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { InsertMediaIcon } from '@gitroom/frontend/components/ui/icons';
import {
  AdAccountInterface,
  AdsCreativeInterface,
  AdsEntityInterface,
  AdsPreviewInterface,
  formatAdsMoney,
  formatAdsNumber,
} from '@gitroom/frontend/components/ads/use.ads';

// What an ad shows, as the network shares it: its picture in the lists, and
// the ad itself in a preview. The links come from the network, only https
// ones are used.
const httpsOnly = (url?: string) =>
  url && /^https:\/\//i.test(url) ? url : undefined;

const PlayBadge: FC<{ small?: boolean }> = ({ small }) => (
  <span
    aria-hidden="true"
    className={clsx(
      'absolute rounded-full bg-black/60 text-white flex items-center justify-center',
      small
        ? 'bottom-[2px] end-[2px] w-[14px] h-[14px]'
        : 'bottom-[8px] end-[8px] w-[28px] h-[28px]'
    )}
  >
    <svg
      viewBox="0 0 16 16"
      width={small ? 8 : 12}
      height={small ? 8 : 12}
      fill="currentColor"
      className="rtl:-scale-x-100"
    >
      <path d="M4 2.5v11l9.5-5.5z" />
    </svg>
  </span>
);

// sized by className (w-[36px] h-[36px], w-full aspect-square...)
export const AdsCreativeThumb: FC<{
  creative?: AdsCreativeInterface;
  className?: string;
  small?: boolean;
}> = ({ creative, className, small }) => {
  // the link that failed: a new link (they expire) is tried again
  const [failed, setFailed] = useState<string>();
  const src = httpsOnly(creative?.thumbnail);
  return (
    <span
      className={clsx(
        'relative shrink-0 overflow-hidden flex items-center justify-center bg-newTableBorder text-textItemBlur',
        small ? 'rounded-[6px]' : 'rounded-[8px]',
        className
      )}
    >
      {src && src !== failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onError={() => setFailed(src)}
          className="w-full h-full object-cover"
        />
      ) : (
        <InsertMediaIcon size={small ? 14 : 24} aria-hidden="true" />
      )}
      {creative?.video && <PlayBadge small={small} />}
    </span>
  );
};

// the picture, the words and the link of an ad
export const AdsCreativeView: FC<{
  creative?: AdsCreativeInterface;
  network: string;
}> = ({ creative, network }) => {
  const t = useT();
  const [failed, setFailed] = useState<string>();
  const picture = httpsOnly(creative?.image) || httpsOnly(creative?.thumbnail);
  const shown = !!picture && picture !== failed;
  const link = httpsOnly(creative?.url);
  return (
    <div className="flex flex-col gap-[12px] text-[14px]">
      <div className="relative rounded-[12px] overflow-hidden bg-newTableHeader border border-newTableBorder flex items-center justify-center min-h-[160px]">
        {shown ? (
          <img
            src={picture}
            alt=""
            onError={() => setFailed(picture)}
            className="w-full max-h-[420px] object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-[8px] p-[24px] text-center text-textItemBlur">
            <InsertMediaIcon size={28} aria-hidden="true" />
            <span>
              {t(
                'ads_no_creative_picture',
                "{{network}} didn't share a picture of this ad",
                { network, interpolation: { escapeValue: false } }
              )}
            </span>
          </div>
        )}
        {creative?.video && shown && (
          <span className="absolute top-[8px] start-[8px] px-[8px] h-[24px] rounded-full bg-black/60 text-white text-[12px] inline-flex items-center gap-[4px]">
            <svg
              viewBox="0 0 16 16"
              width={10}
              height={10}
              fill="currentColor"
              aria-hidden="true"
              className="rtl:-scale-x-100"
            >
              <path d="M4 2.5v11l9.5-5.5z" />
            </svg>
            {t('ads_video', 'Video')}
          </span>
        )}
        {/* a carousel: the network shares its first picture */}
        {!creative?.video && (creative?.cards || 0) > 1 && shown && (
          <span className="absolute top-[8px] start-[8px] px-[8px] h-[24px] rounded-full bg-black/60 text-white text-[12px] inline-flex items-center">
            {t('ads_carousel_cards', 'Carousel, {{count}} cards', {
              count: creative?.cards,
            })}
          </span>
        )}
      </div>
      {!!creative?.headline && (
        <div className="text-[16px] font-[600] break-words">
          {creative.headline}
        </div>
      )}
      {!!creative?.text && (
        <div className="whitespace-pre-wrap break-words max-h-[200px] overflow-y-auto">
          {creative.text}
        </div>
      )}
      {!!link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-btnPrimary hover:underline"
        >
          {t('ads_view_on_network', 'View on {{network}}', {
            network,
            interpolation: { escapeValue: false },
          })}
        </a>
      )}
    </div>
  );
};

// The network's own drawing of an ad (capabilities.previews): a page of the
// network's site shown in a frame, another origin that can't reach Postiz
export const AdsNetworkFrame: FC<{
  preview: AdsPreviewInterface;
  title: string;
}> = ({ preview, title }) => {
  // only a page of the network's own site may run its scripts
  const src = useMemo(() => {
    const url = httpsOnly(preview.url);
    try {
      return url && new URL(url).origin !== window.location.origin
        ? url
        : undefined;
    } catch {
      return undefined;
    }
  }, [preview.url]);

  if (!src) {
    return null;
  }
  return (
    <iframe
      src={src}
      title={title}
      sandbox="allow-scripts allow-same-origin"
      loading="lazy"
      style={{ height: preview.height || 600 }}
      className="w-full max-h-[80vh] rounded-[8px] border border-newTableBorder bg-white"
    />
  );
};

export const AdsMetricsGrid: FC<{
  entity: AdsEntityInterface;
  currency: string;
}> = ({ entity, currency }) => {
  const t = useT();
  const metrics = entity.metrics;
  return (
    <div className="grid grid-cols-3 mobile:!grid-cols-2 gap-[8px] text-[14px]">
      {[
        {
          label: t('ads_spend', 'Spend'),
          value: metrics ? formatAdsMoney(metrics.spend, currency) : '—',
        },
        {
          label: t('ads_impressions', 'Impressions'),
          value: formatAdsNumber(metrics?.impressions),
        },
        {
          label: t('ads_clicks', 'Clicks'),
          value: formatAdsNumber(metrics?.clicks),
        },
        {
          label: t('ads_ctr', 'CTR'),
          value:
            metrics?.ctr === undefined
              ? '—'
              : `${formatAdsNumber(metrics.ctr, 2)}%`,
        },
        {
          label: t('ads_cpc', 'Cost per click'),
          value:
            metrics?.cpc === undefined
              ? '—'
              : formatAdsMoney(metrics.cpc, currency),
        },
      ].map((item) => (
        <div
          key={item.label}
          className="flex flex-col gap-[2px] p-[10px] rounded-[8px] bg-newTableHeader"
        >
          <span className="text-[12px] text-textItemBlur">{item.label}</span>
          <span className="tabular-nums font-[600]">{item.value}</span>
        </div>
      ))}
    </div>
  );
};

// the ad in a popup: what it shows and its numbers for the days shown
export const useAdsCreativePreview = (
  account: AdAccountInterface,
  network: string
) => {
  const modals = useModals();
  return useCallback(
    (entity: AdsEntityInterface) => {
      modals.openModal({
        title: entity.name,
        withCloseButton: true,
        size: '560px',
        maxSize: '96vw',
        children: () => (
          <div className="flex flex-col gap-[16px]">
            <AdsCreativeView creative={entity.creative} network={network} />
            <AdsMetricsGrid entity={entity} currency={account.currency} />
          </div>
        ),
      });
    },
    [account.currency, network]
  );
};
