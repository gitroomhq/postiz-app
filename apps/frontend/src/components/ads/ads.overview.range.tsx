'use client';

import { FC, useState } from 'react';
import dayjs from 'dayjs';
import clsx from 'clsx';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  AdsDateRange,
  adsLastDays,
} from '@gitroom/frontend/components/ads/use.ads';
import { inputClass } from '@gitroom/frontend/components/ads/ads.launch.fields';
import { adsButtonClass } from '@gitroom/frontend/components/ads/ads.menu';

// the server reads at most this many days, both ends included
const maxDays = 366;

// "Nov 1 – Nov 30, 2026": the days are plain dates, no timezone to convert
export const adsRangeLabel = (range: AdsDateRange) =>
  `${dayjs(range.from).format('MMM D')} – ${dayjs(range.to).format(
    'MMM D, YYYY'
  )}`;

// Any days of the ad account, like the presets in its own timezone (the
// network counts the results there), up to a year
export const AdsCustomRange: FC<{
  timezoneName: string;
  value: AdsDateRange;
  apply: (range: AdsDateRange) => void;
  cancel: () => void;
}> = ({ timezoneName, value, apply, cancel }) => {
  const t = useT();
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  const today = adsLastDays(1, timezoneName).to;
  const day = (date: string, add: number) =>
    dayjs(date).add(add, 'day').format('YYYY-MM-DD');

  const error =
    !from || !to
      ? t('ads_range_choose', 'Choose the first and the last day')
      : from > to
      ? t('ads_range_order', 'The first day comes before the last one')
      : dayjs(to).diff(dayjs(from), 'day') + 1 > maxDays
      ? t('ads_range_too_long', 'Choose at most {{days}} days', {
          days: maxDays,
        })
      : '';

  return (
    <div className="flex flex-col gap-[8px] p-[12px] rounded-[12px] bg-newTableHeader border border-newTableBorder">
      <div className="flex flex-wrap items-end gap-[8px]">
        <div className="flex gap-[8px] mobile:w-full">
          <label className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
            <span className="text-[12px] text-textItemBlur">
              {t('ads_range_from', 'From')}
            </span>
            <input
              type="date"
              value={from}
              min={to ? day(to, -(maxDays - 1)) : undefined}
              max={to || today}
              onChange={(event) => setFrom(event.target.value)}
              className={clsx(
                inputClass,
                '!h-[36px] mobile:px-[6px] mobile:text-[13px]'
              )}
            />
          </label>
          <label className="flex flex-col gap-[6px] mobile:flex-1 mobile:min-w-0">
            <span className="text-[12px] text-textItemBlur">
              {t('ads_range_to', 'To')}
            </span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              max={
                from && day(from, maxDays - 1) < today
                  ? day(from, maxDays - 1)
                  : today
              }
              onChange={(event) => setTo(event.target.value)}
              className={clsx(
                inputClass,
                '!h-[36px] mobile:px-[6px] mobile:text-[13px]'
              )}
            />
          </label>
        </div>
        <div className="flex gap-[8px] mobile:w-full">
          <Button
            secondary
            onClick={cancel}
            className={clsx(adsButtonClass, 'mobile:flex-1')}
          >
            {t('cancel', 'Cancel')}
          </Button>
          <Button
            disabled={!!error}
            onClick={() => apply({ from, to })}
            className={clsx(adsButtonClass, 'mobile:flex-1')}
          >
            {t('apply', 'Apply')}
          </Button>
        </div>
      </div>
      <div
        role={error ? 'alert' : undefined}
        className={
          error ? 'text-[13px] text-red-400' : 'text-[12px] text-textItemBlur'
        }
      >
        {error ||
          t(
            'ads_range_hint',
            "Days in the ad account's timezone ({{timezone}}), up to {{days}} days",
            {
              timezone: timezoneName,
              days: maxDays,
              interpolation: { escapeValue: false },
            }
          )}
      </div>
    </div>
  );
};
