'use client';

import { FC, useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  AdAccountInterface,
  AdsDateRange,
  AdsHistoryEventInterface,
  AdsLevel,
  useAdsHistory,
} from '@gitroom/frontend/components/ads/use.ads';

const page = 100;

// "₪50 → ₪80", or the side the network gave
const FromTo: FC<{ event: AdsHistoryEventInterface }> = ({ event }) =>
  event.from === undefined && event.to === undefined ? (
    <span className="text-textItemBlur">—</span>
  ) : (
    <span className="break-words">
      {event.from ?? '—'} → {event.to ?? '—'}
    </span>
  );

const When: FC<{ time: string }> = ({ time }) => {
  const value = newDayjs(time);
  return (
    <time dateTime={value.toISOString()} className="whitespace-nowrap">
      {value.format('MMM D, YYYY h:mm A')}
    </time>
  );
};

// What changed on the ad network itself in the days shown, whoever did it:
// in Postiz, in the network's own tools, another app or the network
export const AdsNetworkHistory: FC<{
  account: AdAccountInterface;
  network: string;
  levels: Record<AdsLevel, string>;
  range: AdsDateRange;
}> = ({ account, network, levels, range }) => {
  const t = useT();
  const phone = useMediaQuery('(max-width: 1025px)');
  const { data, error, isLoading, mutate } = useAdsHistory(
    account.id,
    range,
    true
  );
  const [shown, setShown] = useState(page);
  const events = (data || []).slice(0, shown);

  return (
    <div className="flex flex-col gap-[8px]">
      <div className="text-[13px] text-textItemBlur">
        {t(
          'ads_history_explained',
          "What changed on {{network}} in these days, by anyone. It includes changes made outside Postiz: in {{network}}'s own tools, by other apps or by {{network}} itself.",
          { network, interpolation: { escapeValue: false } }
        )}
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-[8px]" aria-busy="true">
          <span role="status" className="sr-only">
            {t('ads_history_loading', 'Loading the history')}
          </span>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="h-[44px] rounded-[8px] bg-newTableBorder animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="flex items-center gap-[8px] text-[14px] text-red-400 py-[8px] flex-wrap">
          {error.message}
          <button
            type="button"
            onClick={() => mutate()}
            className="underline text-newTextColor"
          >
            {t('try_again', 'Try again')}
          </button>
        </div>
      ) : !events.length ? (
        <div className="text-[14px] text-textItemBlur py-[16px]">
          {t(
            'ads_history_empty',
            'Nothing changed on {{network}} in these days.',
            {
              network,
              interpolation: { escapeValue: false },
            }
          )}
        </div>
      ) : phone ? (
        <ul className="flex flex-col rounded-[12px] border border-newTableBorder bg-newTableHeader divide-y divide-newTableBorder">
          {events.map((event, index) => (
            <li
              key={`${event.time}-${event.entityId}-${index}`}
              className="flex flex-col gap-[4px] p-[12px] text-[14px]"
            >
              <div className="font-[600] break-words">
                {event.entityName || event.entityId}
              </div>
              <div className="text-[12px] text-textItemBlur">
                {levels[event.level]} · <When time={event.time} />
              </div>
              <div>{event.event}</div>
              {(event.from !== undefined || event.to !== undefined) && (
                <div className="text-[13px] tabular-nums">
                  <FromTo event={event} />
                </div>
              )}
              {!!event.actor && (
                <div className="text-[12px] text-textItemBlur break-words">
                  {t('ads_history_by', 'By {{actor}}', {
                    actor: event.actor,
                    interpolation: { escapeValue: false },
                  })}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div
          role="region"
          aria-labelledby="ads-history-caption"
          tabIndex={0}
          className="rounded-[12px] border border-newTableBorder bg-newTableHeader relative overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-btnPrimary"
        >
          <table className="w-full text-[13px]">
            <caption id="ads-history-caption" className="sr-only">
              {t('ads_history_of', 'Changes on {{network}} to {{account}}', {
                network,
                account: account.name,
                interpolation: { escapeValue: false },
              })}
            </caption>
            <thead>
              <tr className="text-textItemBlur">
                <th
                  scope="col"
                  className="text-start font-[500] px-[16px] py-[10px]"
                >
                  {t('ads_history_when', 'When')}
                </th>
                <th
                  scope="col"
                  className="text-start font-[500] px-[16px] py-[10px]"
                >
                  {t('ads_history_what', 'What')}
                </th>
                <th
                  scope="col"
                  className="text-start font-[500] px-[16px] py-[10px]"
                >
                  {t('ads_history_change', 'Change')}
                </th>
                <th
                  scope="col"
                  className="text-start font-[500] px-[16px] py-[10px]"
                >
                  {t('ads_history_from_to', 'From → to')}
                </th>
                <th
                  scope="col"
                  className="text-start font-[500] px-[16px] py-[10px]"
                >
                  {t('ads_history_who', 'By')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-newTableBorder border-t border-newTableBorder">
              {events.map((event, index) => (
                <tr key={`${event.time}-${event.entityId}-${index}`}>
                  <td className="px-[16px] py-[10px] align-top tabular-nums">
                    <When time={event.time} />
                  </td>
                  <td className="px-[16px] py-[10px] align-top max-w-[280px]">
                    <div className="font-[600] break-words">
                      {event.entityName || event.entityId}
                    </div>
                    <div className="text-[12px] text-textItemBlur">
                      {levels[event.level]}
                    </div>
                  </td>
                  <td className="px-[16px] py-[10px] align-top">
                    {event.event}
                  </td>
                  <td className="px-[16px] py-[10px] align-top tabular-nums max-w-[280px]">
                    <FromTo event={event} />
                  </td>
                  <td className="px-[16px] py-[10px] align-top break-words max-w-[200px]">
                    {event.actor || (
                      <span className="text-textItemBlur">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data?.length || 0) > shown && (
        <AutomationButton onClick={() => setShown((value) => value + page)}>
          {t('ads_history_more', 'Show more')}
        </AutomationButton>
      )}
    </div>
  );
};
