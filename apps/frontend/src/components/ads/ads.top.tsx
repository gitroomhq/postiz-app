'use client';

import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { AdsDeliveryStatus } from '@gitroom/frontend/components/ads/ads.campaigns';
import {
  AdsCardTitle,
  adsCardClass,
} from '@gitroom/frontend/components/ads/ads.overview.results';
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

type AdsTopSort = 'spend' | 'clicks' | 'ctr' | 'cpc' | 'costPerResult';

// a rate of a few hundred views says little: CTR, cost per click and cost
// per result rank only the ads seen this many times
const minImpressions = 1000;
// the first rows until "Show all"
const shownFirst = 5;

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
  // more clicks for the views is better, a lower cost per click or per
  // result is
  return sort === 'ctr'
    ? rated.sort((a, b) => value(b).ctr! - value(a).ctr!)
    : rated.sort((a, b) => value(a)[sort]! - value(b)[sort]!);
};

// The ads that did best in the days shown, as a list like the top posts of
// the analytics page: a column header ranks by it, a row opens the preview
export const AdsTopAds: FC<{
  account: AdAccountInterface;
  network: string;
  levels: Record<AdsLevel, string>;
  range: AdsDateRange;
}> = ({ account, network, levels, range }) => {
  const t = useT();
  const [chosen, setChosen] = useState<AdsTopSort>('spend');
  const [all, setAll] = useState(false);
  const top = useAdsTopAds(account.id, range);
  const preview = useAdsCreativePreview(account, network);
  // results only where the network counts them
  const counted = (top.data || []).some(
    (item) => item.metrics?.costPerResult !== undefined
  );
  // other days may have no results to rank by
  const sort = chosen === 'costPerResult' && !counted ? 'spend' : chosen;
  const ranked = useMemo(
    () => rank([...(top.data || [])], sort),
    [top.data, sort]
  );
  const shown = all ? ranked : ranked.slice(0, shownFirst);
  const rated = sort === 'ctr' || sort === 'cpc' || sort === 'costPerResult';
  const attribution = (top.data || []).find((item) => item.metrics?.attribution)
    ?.metrics?.attribution?.label;
  // the server sends the ads that spent the most, the others rank among them
  const total = top.data?.length || 0;
  const money = (value?: number) => formatAdsMoney(value, account.currency);
  const columns: Array<{
    key: AdsTopSort | 'results';
    label: string;
    value: (metrics: AdsMetricsInterface) => string;
  }> = [
    {
      key: 'spend',
      label: t('ads_spend', 'Spend'),
      value: (metrics) => money(metrics.spend),
    },
    ...(counted
      ? [
          {
            key: 'results' as const,
            label: t('ads_results', 'Results'),
            value: (metrics: AdsMetricsInterface) =>
              formatAdsNumber(metrics.results),
          },
          {
            key: 'costPerResult' as const,
            label: t('ads_cost_per_result', 'Cost per result'),
            value: (metrics: AdsMetricsInterface) =>
              money(metrics.costPerResult),
          },
        ]
      : []),
    {
      key: 'clicks',
      label: t('ads_clicks', 'Clicks'),
      value: (metrics) => formatAdsNumber(metrics.clicks),
    },
    {
      key: 'ctr',
      label: t('ads_ctr', 'CTR'),
      value: (metrics) =>
        metrics.ctr === undefined ? '—' : `${formatAdsNumber(metrics.ctr, 2)}%`,
    },
    {
      key: 'cpc',
      label: t('ads_cpc', 'Cost per click'),
      value: (metrics) => money(metrics.cpc),
    },
  ];
  const choose = (value: AdsTopSort) => {
    setChosen(value);
    setAll(false);
  };

  return (
    <section aria-labelledby="ads-top-ads" className={adsCardClass}>
      <AdsCardTitle
        id="ads-top-ads"
        title={t('ads_top_ads', 'Top ads')}
        description={[
          sort === 'spend'
            ? t('ads_top_spent_most', 'Those that spent the most')
            : rated
            ? t(
                'ads_top_rated_of',
                'Out of the {{total}} that spent the most, those seen at least {{views}} times',
                { total, views: formatAdsNumber(minImpressions) }
              )
            : t(
                'ads_top_clicks_of',
                'Out of the {{total}} that spent the most',
                {
                  total,
                }
              ),
          sort === 'costPerResult' && !!attribution
            ? t('ads_attribution', 'Attribution: {{label}}', {
                label: attribution,
                interpolation: { escapeValue: false },
              })
            : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      />

      {top.error ? (
        <div className="flex items-center gap-[12px] flex-wrap text-[14px]">
          <span className="text-red-400">{top.error.message}</span>
          <AutomationButton onClick={() => top.mutate()}>
            {t('try_again', 'Try again')}
          </AutomationButton>
        </div>
      ) : !top.data ? (
        <div
          role="status"
          aria-label={t('loading', 'Loading')}
          className="flex flex-col gap-[8px]"
        >
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="h-[56px] rounded-[8px] bg-newBgLineColor animate-pulse"
            />
          ))}
        </div>
      ) : !ranked.length ? (
        <div className="text-[14px] text-textItemBlur">
          {rated && top.data.length
            ? t(
                'ads_top_ads_none_rated',
                'No ad was seen {{views}} times in these days yet',
                { views: formatAdsNumber(minImpressions) }
              )
            : t('ads_top_ads_none', 'No ad ran in these days')}
        </div>
      ) : (
        <div className="flex flex-col gap-[4px] min-w-0">
          <div className="flex items-end gap-[12px] px-[8px] text-[12px] leading-[16px] font-[500] uppercase tracking-[0.04em] text-textItemBlur mobile:hidden">
            <div className="flex-1">{levels.AD}</div>
            {columns.map((column) =>
              column.key === 'results' ? (
                <div key={column.key} className="w-[110px] text-end">
                  {column.label}
                </div>
              ) : (
                <button
                  type="button"
                  key={column.key}
                  aria-pressed={column.key === sort}
                  onClick={() => choose(column.key as AdsTopSort)}
                  className={clsx(
                    'w-[110px] text-end uppercase hover:text-newTextColor',
                    column.key === sort && 'text-newTextColor'
                  )}
                >
                  {column.label}
                  {column.key === sort ? ' ↓' : ''}
                </button>
              )
            )}
          </div>
          {/* on a phone the columns are hidden: the ranking is a list */}
          <select
            value={sort}
            onChange={(event) => choose(event.target.value as AdsTopSort)}
            aria-label={t('ads_top_ads_sort', 'Rank by')}
            className="hidden mobile:block h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px] text-[13px] outline-none focus:border-newTextColor/60"
          >
            {columns
              .filter((column) => column.key !== 'results')
              .map((column) => (
                <option key={column.key} value={column.key}>
                  {column.label}
                </option>
              ))}
          </select>
          {shown.map((ad, index) => (
            <button
              type="button"
              key={ad.id}
              onClick={() => preview(ad)}
              className="flex items-center gap-[12px] p-[8px] min-w-0 text-start rounded-[8px] hover:bg-boxHover mobile:flex-col mobile:items-stretch"
            >
              <div className="flex flex-1 items-center gap-[12px] min-w-0">
                <span className="w-[20px] shrink-0 text-[13px] text-textItemBlur tabular-nums text-center">
                  {index + 1}
                </span>
                <AdsCreativeThumb
                  creative={ad.creative}
                  className="w-[44px] h-[44px]"
                  small
                />
                <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                  <span className="text-[14px] font-[500] truncate">
                    {ad.name}
                  </span>
                  <span className="text-[12px]">
                    <AdsDeliveryStatus entity={ad} levels={levels} />
                  </span>
                </div>
              </div>
              {/* a phone: three numbers a line, each under its name */}
              <div className="flex items-center gap-[12px] mobile:grid mobile:grid-cols-3 mobile:gap-y-[8px] mobile:ps-[32px]">
                {columns.map((column) => (
                  <div
                    key={column.key}
                    className={clsx(
                      'w-[110px] text-end text-[14px] tabular-nums mobile:w-auto mobile:text-start mobile:flex mobile:flex-col mobile:min-w-0 mobile:text-[13px]',
                      column.key === sort && 'font-[600]'
                    )}
                  >
                    <span className="hidden mobile:block text-[11px] text-textItemBlur font-[400] truncate">
                      {column.label}
                    </span>
                    {ad.metrics ? column.value(ad.metrics) : '—'}
                  </div>
                ))}
              </div>
            </button>
          ))}
          {ranked.length > shownFirst && (
            <AutomationButton className="mt-[4px]" onClick={() => setAll(!all)}>
              {all
                ? t('ads_show_fewer', 'Show fewer')
                : t('ads_show_all_count', 'Show all {{count}}', {
                    count: ranked.length,
                  })}
            </AutomationButton>
          )}
        </div>
      )}
    </section>
  );
};
