'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import {
  AdsChangeAction,
  AdsChangeInterface,
  AdsMetricsInterface,
  formatAdsMoney,
  formatAdsNumber,
} from '@gitroom/frontend/components/ads/use.ads';

// the changes whose numbers a week later say something about (the server
// reads them again only for these)
const measured: AdsChangeAction[] = [
  'PAUSE',
  'ACTIVATE',
  'SET_BUDGET',
  'UPDATE',
  'BOOST_POST',
  'CREATE_CAMPAIGN',
];
// the days after it was applied when they are read
const impactDays = 7;

// A week after a change was applied: its numbers the week before and the
// week after (what it created: its first week)
export const AdsChangeImpact: FC<{ change: AdsChangeInterface }> = ({
  change,
}) => {
  const t = useT();
  const { impact } = change;

  if (change.status !== 'APPLIED' || !measured.includes(change.action)) {
    return null;
  }

  if (!impact) {
    return !!change.appliedAt &&
      newDayjs().diff(newDayjs(change.appliedAt), 'day') < impactDays ? (
      <div className="text-[12px] text-textItemBlur">
        {t(
          'ads_impact_later',
          'What it did shows here a week after it was applied'
        )}
      </div>
    ) : null;
  }

  if (impact.unavailable || !impact.after) {
    return (
      <div className="text-[12px] text-textItemBlur">
        {t('ads_impact_unavailable', "The ad network can't show what it did")}
      </div>
    );
  }

  const currency = impact.after.currency || change.adAccount.currency;
  const rows: Array<{
    label: string;
    value: (metrics?: AdsMetricsInterface) => string;
  }> = [
    {
      label: t('ads_spend', 'Spend'),
      value: (metrics) =>
        metrics ? formatAdsMoney(metrics.spend, currency) : '—',
    },
    {
      label: t('ads_results', 'Results'),
      value: (metrics) => formatAdsNumber(metrics?.results),
    },
    {
      label: t('ads_cost_per_result', 'Cost per result'),
      value: (metrics) =>
        metrics?.costPerResult === undefined
          ? '—'
          : formatAdsMoney(metrics.costPerResult, currency),
    },
    {
      label: t('ads_ctr', 'CTR'),
      value: (metrics) =>
        metrics?.ctr === undefined
          ? '—'
          : `${formatAdsNumber(metrics.ctr, 2)}%`,
    },
  ];

  return (
    <table className="w-full max-w-[420px] text-[12px] tabular-nums">
      <caption className="text-start text-textItemBlur pb-[4px]">
        {impact.before
          ? t(
              'ads_impact_caption',
              'What it did: the week before and the week after it was applied'
            )
          : t('ads_impact_caption_new', 'What it did in its first week')}
      </caption>
      <thead>
        <tr className="text-textItemBlur">
          <th scope="col" className="text-start font-[500]">
            <span className="sr-only">{t('ads_impact_metric', 'Metric')}</span>
          </th>
          {!!impact.before && (
            <th scope="col" className="text-end font-[500] ps-[12px]">
              {t('ads_impact_before', 'Week before')}
            </th>
          )}
          <th scope="col" className="text-end font-[500] ps-[12px]">
            {impact.before
              ? t('ads_impact_after', 'Week after')
              : t('ads_impact_first_week', 'First week')}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className="border-t border-newTableBorder">
            <th
              scope="row"
              className="text-start font-[400] text-textItemBlur py-[4px]"
            >
              {row.label}
            </th>
            {!!impact.before && (
              <td className="text-end ps-[12px] py-[4px]">
                {row.value(impact.before)}
              </td>
            )}
            <td className="text-end ps-[12px] py-[4px] font-[600]">
              {row.value(impact.after)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
