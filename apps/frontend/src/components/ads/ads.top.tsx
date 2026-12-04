'use client';

import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import { AdsDeliveryStatus } from '@gitroom/frontend/components/ads/ads.campaigns';
import {
  AdsCreativeThumb,
  useAdsCreativePreview,
} from '@gitroom/frontend/components/ads/ads.creative';
import {
  AdAccountInterface,
  AdsDateRange,
  AdsEntityInterface,
  AdsLevel,
  AdsMetricsInterface,
  formatAdsMoney,
  formatAdsNumber,
  useAdsTopAds,
} from '@gitroom/frontend/components/ads/use.ads';

type AdsTopSort = 'spend' | 'clicks' | 'ctr' | 'cpc';

// a rate of a few hundred views says little: CTR and cost per click rank
// only the ads seen this many times
const minImpressions = 1000;
// one row of cards until "Show all"
const shownFirst = 4;

const rank = (ads: AdsEntityInterface[], sort: AdsTopSort) => {
  const list = ads.filter((ad) => !!ad.metrics);
  const value = (ad: AdsEntityInterface) => ad.metrics as AdsMetricsInterface;
  if (sort === 'spend') {
    return list.sort((a, b) => value(b).spend - value(a).spend);
  }
  if (sort === 'clicks') {
    return list.sort(
      (a, b) =>
        value(b).clicks - value(a).clicks || value(b).spend - value(a).spend
    );
  }
  const rated = list.filter(
    (ad) =>
      value(ad).impressions >= minImpressions && value(ad)[sort] !== undefined
  );
  // more clicks for the views is better, a lower cost per click is
  return sort === 'ctr'
    ? rated.sort((a, b) => value(b).ctr! - value(a).ctr!)
    : rated.sort((a, b) => value(a).cpc! - value(b).cpc!);
};

const AdsTopCard: FC<{
  ad: AdsEntityInterface;
  position: number;
  sort: AdsTopSort;
  currency: string;
  levels: Record<AdsLevel, string>;
  open: () => void;
}> = ({ ad, position, sort, currency, levels, open }) => {
  const t = useT();
  const metrics = ad.metrics;
  const cells: Array<{ key: AdsTopSort; label: string; value: string }> = [
    {
      key: 'spend',
      label: t('ads_spend', 'Spend'),
      value: metrics ? formatAdsMoney(metrics.spend, currency) : '—',
    },
    {
      key: 'clicks',
      label: t('ads_clicks', 'Clicks'),
      value: formatAdsNumber(metrics?.clicks),
    },
    {
      key: 'ctr',
      label: t('ads_ctr', 'CTR'),
      value:
        metrics?.ctr === undefined
          ? '—'
          : `${formatAdsNumber(metrics.ctr, 2)}%`,
    },
    {
      key: 'cpc',
      label: t('ads_cpc', 'Cost per click'),
      value:
        metrics?.cpc === undefined
          ? '—'
          : formatAdsMoney(metrics.cpc, currency),
    },
  ];
  return (
    <button
      type="button"
      onClick={open}
      aria-label={t('ads_top_ad_label', 'Number {{position}}: {{name}}', {
        position,
        name: ad.name,
        interpolation: { escapeValue: false },
      })}
      className="flex flex-col text-start rounded-[12px] overflow-hidden bg-newTableHeader border border-newTableBorder hover:bg-boxHover min-w-0"
    >
      <div className="relative w-full">
        <AdsCreativeThumb
          creative={ad.creative}
          className="w-full aspect-[4/3] !rounded-none"
        />
        <span className="absolute top-[8px] start-[8px] min-w-[26px] h-[26px] px-[8px] rounded-full bg-black/60 text-white text-[12px] font-[600] inline-flex items-center justify-center tabular-nums">
          {position}
        </span>
      </div>
      <div className="flex flex-col gap-[8px] p-[12px] min-w-0 w-full">
        <div className="flex flex-col gap-[2px] min-w-0">
          <div className="text-[14px] font-[600] truncate">{ad.name}</div>
          <div className="text-[13px]">
            <AdsDeliveryStatus entity={ad} levels={levels} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-[8px] gap-y-[6px]">
          {cells.map((cell) => (
            <div key={cell.key} className="flex flex-col min-w-0">
              <span className="text-[11px] text-textItemBlur truncate">
                {cell.label}
              </span>
              <span
                className={clsx(
                  'tabular-nums truncate',
                  cell.key === sort
                    ? 'text-[15px] font-[600] text-newTextColor'
                    : 'text-[13px] text-textItemBlur'
                )}
              >
                {cell.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </button>
  );
};

// The ads that did best in the days shown, with what they show (like the
// creative reports of the ad networks)
export const AdsTopAds: FC<{
  account: AdAccountInterface;
  network: string;
  levels: Record<AdsLevel, string>;
  range: AdsDateRange;
}> = ({ account, network, levels, range }) => {
  const t = useT();
  const [sort, setSort] = useState<AdsTopSort>('spend');
  const [all, setAll] = useState(false);
  const top = useAdsTopAds(account.id, range);
  const preview = useAdsCreativePreview(account, network);
  const ranked = useMemo(
    () => rank([...(top.data || [])], sort),
    [top.data, sort]
  );
  const shown = all ? ranked : ranked.slice(0, shownFirst);
  const rated = sort === 'ctr' || sort === 'cpc';
  const ad = levels.AD.toLowerCase();
  // the server sends the ads that spent the most, the others rank among them
  const total = top.data?.length || 0;

  return (
    <section aria-labelledby="ads-top-ads" className="flex flex-col gap-[12px]">
      <div className="flex items-center justify-between gap-[12px] mobile:flex-col mobile:items-stretch">
        <div className="flex flex-col min-w-0">
          <h3 id="ads-top-ads" className="text-[16px] font-[600]">
            {t('ads_top_ads', 'Top ads')}
          </h3>
          <div className="text-[13px] text-textItemBlur">
            {sort === 'spend'
              ? t('ads_top_ads_spend', 'The {{ad}}s that spent the most', {
                  ad,
                })
              : rated
              ? t(
                  'ads_top_ads_rated',
                  'Out of the {{total}} {{ad}}s that spent the most, the ones seen at least {{views}} times',
                  { ad, total, views: formatAdsNumber(minImpressions) }
                )
              : t(
                  'ads_top_ads_clicks',
                  'Out of the {{total}} {{ad}}s that spent the most',
                  { ad, total }
                )}
          </div>
        </div>
        <AdsSegments
          value={sort}
          onChange={(value) => {
            setSort(value);
            setAll(false);
          }}
          options={[
            { value: 'spend', label: t('ads_spend', 'Spend') },
            { value: 'clicks', label: t('ads_clicks', 'Clicks') },
            { value: 'ctr', label: t('ads_ctr', 'CTR') },
            { value: 'cpc', label: t('ads_cpc', 'Cost per click') },
          ]}
        />
      </div>

      {top.error ? (
        <div className="flex items-center gap-[12px] text-[14px]">
          <span className="text-red-400">{top.error.message}</span>
          <button
            type="button"
            onClick={() => top.mutate()}
            className="text-btnPrimary hover:underline"
          >
            {t('try_again', 'Try again')}
          </button>
        </div>
      ) : !top.data ? (
        <div
          role="status"
          aria-label={t('loading', 'Loading')}
          className="grid grid-cols-4 tablet:grid-cols-2 gap-[12px]"
        >
          {Array.from({ length: shownFirst }).map((_, index) => (
            <div
              key={index}
              className="rounded-[12px] bg-newTableBorder animate-pulse h-[240px]"
            />
          ))}
        </div>
      ) : !ranked.length ? (
        <div className="text-[14px] text-textItemBlur py-[8px]">
          {rated && top.data.length
            ? t(
                'ads_top_ads_none_rated',
                'No ad was seen {{views}} times in these days yet',
                { views: formatAdsNumber(minImpressions) }
              )
            : t('ads_top_ads_none', 'No ad ran in these days')}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-4 tablet:grid-cols-2 gap-[12px]">
            {shown.map((ad, index) => (
              <AdsTopCard
                key={ad.id}
                ad={ad}
                position={index + 1}
                sort={sort}
                currency={account.currency}
                levels={levels}
                open={() => preview(ad)}
              />
            ))}
          </div>
          {ranked.length > shownFirst && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className="self-start text-[14px] text-btnPrimary hover:underline"
            >
              {all
                ? t('ads_show_fewer', 'Show fewer')
                : t('ads_show_all_count', 'Show all {{count}}', {
                    count: ranked.length,
                  })}
            </button>
          )}
        </>
      )}
    </section>
  );
};
