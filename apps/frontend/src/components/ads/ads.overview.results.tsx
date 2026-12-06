'use client';

import { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { MetricTile } from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { AnalyticsChart } from '@gitroom/frontend/components/platform-analytics/analytics.chart';
import { AdsStatusIcon } from '@gitroom/frontend/components/ads/ads.changes';
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdAccountInterface,
  AdsBreakdown,
  AdsDateRange,
  AdsMetricsInterface,
  AdsResultsInterface,
  formatAdsMoney,
  formatAdsNumber,
  useAdsResults,
} from '@gitroom/frontend/components/ads/use.ads';

// Headline numbers on top (fewer on phones), the rest in "More metrics",
// like the analytics page
const MAX_TILES = 5;
const MAX_MOBILE_TILES = 4;

type AdsMetricKey =
  | 'spend'
  | 'results'
  | 'costPerResult'
  | 'roas'
  | 'impressions'
  | 'clicks'
  | 'ctr'
  | 'cpc'
  | 'reach'
  | 'cpm'
  | 'frequency';

interface AdsMetricShown {
  key: AdsMetricKey;
  label: string;
  value: string;
  // the number itself, for the tile's short form
  amount?: number;
  // the line under a tile's value
  context?: string;
  money?: boolean;
}

// A tile shortens what is 1,000 or more ("$2.8K", "221.1K") like the
// analytics tiles, so it fits a tile at any width; the exact value is its title
const tileValue = (item: AdsMetricShown, currency: string) => {
  if (item.amount === undefined || Math.abs(item.amount) < 1000) {
    return item.value;
  }
  try {
    return new Intl.NumberFormat(undefined, {
      notation: 'compact',
      maximumFractionDigits: 1,
      ...(item.money ? { style: 'currency', currency } : {}),
    }).format(item.amount);
  } catch {
    // a currency the browser doesn't know keeps the exact value
    return item.value;
  }
};

// a card of the page, like the panels of the analytics page
export const adsCardClass =
  'flex flex-col gap-[12px] p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px] min-w-0';

// the title of a card and what it shows
export const AdsCardTitle: FC<{
  id: string;
  title: string;
  description?: string;
}> = ({ id, title, description }) => (
  <div className="flex flex-col min-w-0">
    <h3 id={id} className="text-[15px] font-[600]">
      {title}
    </h3>
    {!!description && (
      <div className="text-[13px] text-textItemBlur">{description}</div>
    )}
  </div>
);

// what a campaign's results count, in words (the same words as the
// campaigns table)
export const useAdsResultTypes = (): Record<
  NonNullable<AdsMetricsInterface['resultType']>,
  string
> => {
  const t = useT();
  return {
    LINK_CLICK: t('ads_result_link_clicks', 'Link clicks'),
    LANDING_PAGE_VIEW: t('ads_result_landing_page_views', 'Landing page views'),
    VIDEO_VIEW: t('ads_result_video_views', 'Video views'),
    ENGAGEMENT: t('ads_result_engagements', 'Engagements'),
    LEAD: t('ads_result_leads', 'Leads'),
    PURCHASE: t('ads_result_purchases', 'Purchases'),
    ADD_TO_CART: t('ads_result_adds_to_cart', 'Adds to cart'),
    CHECKOUT: t('ads_result_checkouts', 'Checkouts started'),
    REGISTRATION: t('ads_result_registrations', 'Registrations'),
    APP_INSTALL: t('ads_result_app_installs', 'App installs'),
    CONVERSION: t('ads_result_conversions', 'Conversions'),
    REACH: t('ads_result_reach', 'People reached'),
    IMPRESSION: t('ads_result_impressions', 'Impressions'),
  };
};

const useAdsBreakdowns = (): Record<AdsBreakdown, string> => {
  const t = useT();
  return {
    AGE: t('ads_breakdown_age', 'Age'),
    GENDER: t('ads_breakdown_gender', 'Gender'),
    COUNTRY: t('ads_breakdown_country', 'Country'),
    REGION: t('ads_breakdown_region', 'Region'),
    PLACEMENT: t('ads_breakdown_placement', 'Placement'),
    DEVICE: t('ads_breakdown_device', 'Device'),
    PLATFORM: t('ads_breakdown_platform', 'Platform'),
  };
};

// How the numbers above were counted and how fresh they are (the server
// keeps them up to 15 minutes), and the days the network no longer has
export const AdsResultsNote: FC<{
  results: AdsResultsInterface;
  network: string;
}> = ({ results, network }) => {
  const t = useT();
  const parts = [
    results.totals.attribution?.label
      ? t('ads_attribution', 'Attribution: {{label}}', {
          label: results.totals.attribution.label,
          interpolation: { escapeValue: false },
        })
      : '',
    results.fetchedAt
      ? t('ads_updated', 'Updated {{time}}', {
          time: newDayjs(results.fetchedAt).fromNow(),
          interpolation: { escapeValue: false },
        })
      : '',
  ].filter(Boolean);

  return (
    <>
      {!!parts.length && (
        <div className="text-[12px] text-textItemBlur -mt-[4px]">
          {parts.join(' · ')}
        </div>
      )}
      {!!results.coverage && (
        <div
          role="note"
          className="flex items-start gap-[8px] px-[12px] py-[10px] rounded-[8px] border border-newTableBorder text-[13px]"
        >
          <AdsStatusIcon kind="warning" className="mt-[2px]" />
          <span>
            {t(
              'ads_coverage_notice',
              '{{network}} only has numbers from {{date}}: the days before it are not counted.',
              {
                network,
                date: dayjs(results.coverage.from).format('MMM D, YYYY'),
                interpolation: { escapeValue: false },
              }
            )}
          </span>
        </div>
      )}
    </>
  );
};

// While the numbers load: the tiles and the chart, with no jump after
export const AdsResultsSkeleton: FC = () => (
  <div className="flex flex-col gap-[16px]">
    <div className="grid grid-cols-5 mobile:grid-cols-2 gap-[1px] rounded-[12px] overflow-hidden border border-newTableBorder bg-newTableBorder">
      {Array.from({ length: MAX_TILES }).map((_, tile) => (
        <div
          key={tile}
          className={clsx(
            'h-[104px] bg-newTableHeader',
            tile >= MAX_MOBILE_TILES && 'mobile:hidden'
          )}
        >
          <div className="m-[16px] h-[60px] rounded-[8px] bg-newBgLineColor animate-pulse" />
        </div>
      ))}
    </div>
    <div className="h-[336px] mobile:h-[310px] rounded-[12px] border border-newTableBorder bg-newTableHeader p-[16px]">
      <div className="h-full rounded-[8px] bg-newBgLineColor animate-pulse" />
    </div>
  </div>
);

// The numbers of the days shown like the analytics page: headline tiles, the
// chosen one day by day (or week by week), and the rest in "More metrics"
export const AdsResultsOverview: FC<{
  account: AdAccountInterface;
  range: AdsDateRange;
  results: AdsResultsInterface;
  network: string;
}> = ({ account, range, results, network }) => {
  const t = useT();
  const resultTypes = useAdsResultTypes();
  const [increment, setIncrement] = useState<'day' | 'week'>('day');
  const [chosen, setChosen] = useState<AdsMetricKey>('spend');
  // per day it is the same request as the numbers above
  const series = useAdsResults(
    account.id,
    range,
    false,
    increment === 'week' ? { timeIncrement: 'week' } : {}
  );
  const totals = results.totals;
  const days = Math.max(1, dayjs(range.to).diff(dayjs(range.from), 'day') + 1);

  const shown = useMemo(() => {
    const money = (value?: number) => formatAdsMoney(value, account.currency);
    const aDay = (value: string) =>
      t('ads_amount_a_day', '{{amount}} a day', { amount: value });
    // what the campaigns optimize for, where the network counts it
    const counted = totals.results !== undefined;
    const valued =
      totals.roas !== undefined || totals.conversionValue !== undefined;
    const list: Array<AdsMetricShown | false> = [
      {
        key: 'spend',
        amount: totals.spend,
        label: t('ads_spend', 'Spend'),
        value: money(totals.spend),
        context: aDay(money(totals.spend / days)),
        money: true,
      },
      counted && {
        key: 'results',
        amount: totals.results,
        label: t('ads_results', 'Results'),
        value: formatAdsNumber(totals.results),
        context: totals.resultType ? resultTypes[totals.resultType] : '',
      },
      counted && {
        key: 'costPerResult',
        amount: totals.costPerResult,
        label: t('ads_cost_per_result', 'Cost per result'),
        value: money(totals.costPerResult),
        money: true,
      },
      valued && {
        key: 'roas',
        label: t('ads_roas', 'ROAS'),
        value:
          totals.roas === undefined
            ? '—'
            : `${formatAdsNumber(totals.roas, 2)}×`,
        context:
          totals.conversionValue === undefined
            ? ''
            : t('ads_conversion_value_of', '{{amount}} conversion value', {
                amount: money(totals.conversionValue),
              }),
      },
      {
        key: 'impressions',
        amount: totals.impressions,
        label: t('ads_impressions', 'Impressions'),
        value: formatAdsNumber(totals.impressions),
        context: aDay(formatAdsNumber(totals.impressions / days)),
      },
      {
        key: 'clicks',
        amount: totals.clicks,
        label: t('ads_clicks', 'Clicks'),
        value: formatAdsNumber(totals.clicks),
        context: aDay(formatAdsNumber(totals.clicks / days)),
      },
      {
        key: 'ctr',
        label: t('ads_ctr', 'CTR'),
        value:
          totals.ctr === undefined ? '—' : `${formatAdsNumber(totals.ctr, 2)}%`,
      },
      {
        key: 'cpc',
        amount: totals.cpc,
        label: t('ads_cpc', 'Cost per click'),
        value: money(totals.cpc),
        money: true,
      },
      {
        key: 'reach',
        amount: totals.reach,
        label: t('ads_reach', 'Reach'),
        value: formatAdsNumber(totals.reach),
      },
      {
        key: 'cpm',
        amount: totals.cpm,
        label: t('ads_cpm', 'Cost per 1,000 impressions'),
        value: money(totals.cpm),
        money: true,
      },
      {
        key: 'frequency',
        label: t('ads_frequency', 'Frequency'),
        value: formatAdsNumber(totals.frequency, 2),
      },
    ];
    return list.filter((item): item is AdsMetricShown => !!item);
  }, [totals, days, account.currency]);

  const tiles = shown.slice(0, MAX_TILES);
  // the tiles phones don't show join the list there
  const rest = shown.slice(MAX_MOBILE_TILES);
  // no day by day numbers: nothing to chart, nothing chosen
  const chartable = !!results.daily.length;
  const selected = chartable
    ? shown.find((item) => item.key === chosen) || shown[0]
    : undefined;
  // the same object while nothing changed: a new one draws the chart again
  const chart = useMemo(
    () =>
      selected && {
        label: selected.label,
        // a percent reads as one in the chart
        average: selected.key === 'ctr',
        data: (series.data?.daily || []).map((day) => ({
          date: day.date,
          total: day[selected.key] ?? 0,
        })),
      },
    [selected, series.data]
  );
  const formatMoney = useCallback(
    (value: number) => formatAdsMoney(value, account.currency),
    [account.currency]
  );

  return (
    <div className="flex flex-col gap-[16px] min-w-0">
      <div className="flex flex-col gap-[8px]">
        <div className="grid grid-cols-5 mobile:grid-cols-2 gap-[1px] rounded-[12px] overflow-hidden border border-newTableBorder bg-newTableBorder">
          {tiles.map((item, index) => (
            <MetricTile
              key={item.key}
              className={clsx(index >= MAX_MOBILE_TILES && 'mobile:hidden')}
              metric={{ label: item.label, data: [] }}
              display={{
                value: tileValue(item, account.currency),
                title: item.value,
                context: item.context,
              }}
              selected={selected?.key === item.key}
              onClick={chartable ? () => setChosen(item.key) : undefined}
            />
          ))}
        </div>
        <AdsResultsNote results={results} network={network} />
      </div>

      {!!chart && (
        <div className={adsCardClass}>
          {series.error ? (
            <div className="text-[14px] text-red-400">
              {series.error.message}
            </div>
          ) : (
            <AnalyticsChart
              metric={chart}
              format={selected?.money ? formatMoney : undefined}
              className="h-[260px] mobile:h-[200px]"
              actions={
                <AdsSegments
                  small
                  value={increment}
                  onChange={setIncrement}
                  options={[
                    { value: 'day', label: t('ads_per_day', 'Per day') },
                    { value: 'week', label: t('ads_per_week', 'Per week') },
                  ]}
                />
              }
            />
          )}
        </div>
      )}

      <div className={adsCardClass}>
        <div className="text-[15px] font-[600]">
          {t('analytics_more_metrics', 'More metrics')}
        </div>
        <div className="grid grid-cols-3 mobile:grid-cols-1 gap-x-[24px] gap-y-[4px]">
          {rest.map((item, index) => {
            const content = (
              <>
                <span className="truncate text-textItemBlur">{item.label}</span>
                <span className="tabular-nums font-[500]">{item.value}</span>
              </>
            );
            const className = clsx(
              'flex items-center justify-between gap-[12px] py-[8px] px-[8px] border-b border-newTableBorder text-[14px] text-start',
              // a tile on wide screens, in this list on phones only
              index < MAX_TILES - MAX_MOBILE_TILES && 'hidden mobile:flex'
            );

            return chartable ? (
              <button
                type="button"
                key={item.key}
                onClick={() => setChosen(item.key)}
                aria-pressed={selected?.key === item.key}
                className={clsx(
                  className,
                  'rounded-[6px] hover:bg-boxHover',
                  selected?.key === item.key && 'bg-boxHover'
                )}
              >
                {content}
              </button>
            ) : (
              <div key={item.key} className={className}>
                {content}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// The days shown split by who saw the ads or where, when the network can
// split them (capabilities.metrics.breakdowns): one row per part, its bar as
// long as its spend against the biggest
export const AdsBreakdownTable: FC<{
  account: AdAccountInterface;
  range: AdsDateRange;
  breakdowns: AdsBreakdown[];
}> = ({ account, range, breakdowns }) => {
  const t = useT();
  const names = useAdsBreakdowns();
  const [chosen, setChosen] = useState<AdsBreakdown>();
  const by = chosen && breakdowns.includes(chosen) ? chosen : breakdowns[0];
  const results = useAdsResults(
    account.id,
    range,
    // nothing to ask on a network that can't split
    !by,
    by ? { breakdown: by } : {}
  );
  const rows = useMemo(
    () =>
      by && results.data?.breakdown?.by === by
        ? [...results.data.breakdown.rows].sort((a, b) => b.spend - a.spend)
        : [],
    [by, results.data]
  );
  const counted = rows.some((row) => row.results !== undefined);
  const max = rows[0]?.spend || 1;

  if (!by) {
    return null;
  }

  const columns: Array<{
    label: string;
    value: (row: AdsMetricsInterface) => string;
  }> = [
    {
      label: t('ads_spend', 'Spend'),
      value: (row) => formatAdsMoney(row.spend, account.currency),
    },
    {
      label: t('ads_impressions', 'Impressions'),
      value: (row) => formatAdsNumber(row.impressions),
    },
    {
      label: t('ads_clicks', 'Clicks'),
      value: (row) => formatAdsNumber(row.clicks),
    },
    {
      label: t('ads_ctr', 'CTR'),
      value: (row) =>
        row.ctr === undefined ? '—' : `${formatAdsNumber(row.ctr, 2)}%`,
    },
    ...(counted
      ? [
          {
            label: t('ads_results', 'Results'),
            value: (row: AdsMetricsInterface) => formatAdsNumber(row.results),
          },
          {
            label: t('ads_cost_per_result', 'Cost per result'),
            value: (row: AdsMetricsInterface) =>
              formatAdsMoney(row.costPerResult, account.currency),
          },
        ]
      : []),
  ];

  return (
    <section aria-labelledby="ads-breakdown" className={adsCardClass}>
      <div className="flex items-start justify-between gap-[12px] flex-wrap">
        <AdsCardTitle
          id="ads-breakdown"
          title={t('ads_breakdown', 'Breakdown')}
          description={t(
            'ads_breakdown_description',
            'The days shown, split by who saw the ads or where'
          )}
        />
        {breakdowns.length > 1 && (
          <>
            <AdsSegments
              small
              // a phone gets a list, like the ranking of the top ads
              className="mobile:hidden"
              value={by}
              onChange={setChosen}
              options={breakdowns.map((breakdown) => ({
                value: breakdown,
                label: names[breakdown],
              }))}
            />
            <select
              value={by}
              onChange={(event) =>
                setChosen(event.target.value as AdsBreakdown)
              }
              aria-label={t('ads_breakdown_by', 'Split by')}
              className="hidden mobile:block w-full h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px] text-[13px] outline-none focus:border-newTextColor/60"
            >
              {breakdowns.map((breakdown) => (
                <option key={breakdown} value={breakdown}>
                  {names[breakdown]}
                </option>
              ))}
            </select>
          </>
        )}
      </div>

      {results.error ? (
        <div className="text-[14px] text-red-400">{results.error.message}</div>
      ) : !results.data ? (
        <div className="flex flex-col gap-[8px]">
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="h-[36px] rounded-[8px] bg-newBgLineColor animate-pulse"
            />
          ))}
        </div>
      ) : !rows.length ? (
        <div className="text-[14px] text-textItemBlur">
          {t('ads_breakdown_empty', 'No numbers for these days')}
        </div>
      ) : (
        <div
          role="table"
          aria-label={t(
            'ads_breakdown_caption',
            '{{account}} by {{breakdown}}',
            {
              account: account.name,
              breakdown: names[by].toLowerCase(),
              interpolation: { escapeValue: false },
            }
          )}
          className="flex flex-col gap-[4px] min-w-0"
        >
          <div
            role="row"
            className="flex items-end gap-[12px] px-[8px] text-[12px] leading-[16px] font-[500] uppercase tracking-[0.04em] text-textItemBlur mobile:hidden"
          >
            <div role="columnheader" className="flex-1">
              {names[by]}
            </div>
            {columns.map((column) => (
              <div
                role="columnheader"
                key={column.label}
                className="w-[110px] text-end"
              >
                {column.label}
              </div>
            ))}
          </div>
          {rows.map((row) => (
            <div
              role="row"
              key={row.key}
              className="flex items-center gap-[12px] px-[8px] min-h-[36px] text-[14px] mobile:flex-col mobile:items-stretch mobile:gap-[4px] mobile:py-[6px]"
            >
              <div
                role="rowheader"
                className="relative flex-1 min-w-0 h-[32px] flex items-center"
              >
                <div
                  aria-hidden="true"
                  className="absolute inset-y-0 start-0 rounded-[6px] bg-[#612bd3]/15"
                  style={{
                    width: `${Math.max((row.spend / max) * 100, 2)}%`,
                  }}
                />
                <span className="relative px-[10px] truncate">{row.label}</span>
              </div>
              {/* a phone: three numbers a line, each under its name */}
              <div className="flex items-center gap-[12px] mobile:grid mobile:grid-cols-3 mobile:gap-y-[8px] mobile:px-[10px]">
                {columns.map((column) => (
                  <div
                    role="cell"
                    key={column.label}
                    className="w-[110px] text-end tabular-nums mobile:w-auto mobile:text-start mobile:flex mobile:flex-col mobile:min-w-0 mobile:text-[13px]"
                  >
                    <span className="hidden mobile:block text-[11px] text-textItemBlur truncate">
                      {column.label}
                    </span>
                    {column.value(row)}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
