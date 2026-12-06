'use client';

import { FC, useRef, useState } from 'react';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  AdsStatusIcon,
  useAdsAdmin,
  useSendAdsChange,
} from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdAccountInterface,
  AdsEntityInterface,
  AdsLevel,
  AdsProposalResponse,
  adsDeliveryOf,
  formatAdsMoney,
  useAdsReload,
} from '@gitroom/frontend/components/ads/use.ads';

// how a batch went: the rows the network or a rule refused, and what it
// said about the ones that were sent (still learning...)
export interface AdsBulkResultInterface {
  errors: Array<{ entityId: string; name: string; message: string }>;
  warnings: string[];
}

interface AdsBatchResponse {
  groupId: string;
  // sent back with the next batches of the same click
  askedAt?: string;
  changes: AdsProposalResponse[];
  errors: Array<{ entityId: string; code: string; message: string }>;
}

// the most rows one batch takes (AdsBatchStatusDto)
const batchSize = 50;

// Pause or turn on the selected rows of one level, one change each, sent
// together (in batches of 50). Pausing goes at once; turning on adds spend,
// so it says how much first when it applies right away (an admin's click is
// the approval).
export const AdsBulkBar: FC<{
  account: AdAccountInterface;
  network: string;
  level: AdsLevel;
  // the rows picked, as they are now
  selected: AdsEntityInterface[];
  clear: () => void;
  onResult: (result: AdsBulkResultInterface) => void;
}> = ({ account, network, level, selected, clear, onResult }) => {
  const t = useT();
  const admin = useAdsAdmin();
  const toaster = useToaster();
  const sendChange = useSendAdsChange();
  const reload = useAdsReload();
  const [sending, setSending] = useState<'ACTIVE' | 'PAUSED'>();
  const inFlight = useRef(false);
  const on = selected.filter((entity) => adsDeliveryOf(entity).switch === 'ON');
  const off = selected.filter(
    (entity) => adsDeliveryOf(entity).switch === 'OFF'
  );
  const money = (amount: number) => formatAdsMoney(amount, account.currency);

  // "Selected: 3. Together they can spend about ₪150 a day..."
  const spendText = (entities: AdsEntityInterface[]) => {
    const daily = entities.reduce(
      (sum, entity) => sum + (entity.dailyBudget?.amount || 0),
      0
    );
    const total = entities.reduce(
      (sum, entity) => sum + (entity.lifetimeBudget?.amount || 0),
      0
    );
    const without = entities.filter(
      (entity) => !entity.dailyBudget && !entity.lifetimeBudget
    ).length;
    const values = {
      count: entities.length,
      daily: money(daily),
      total: money(total),
      network,
      interpolation: { escapeValue: false },
    };
    return [
      daily && total
        ? t(
            'ads_bulk_on_spend_both',
            'Selected: {{count}}. Together they can spend about {{daily}} a day and {{total}} in total once {{network}} approves them.',
            values
          )
        : daily
        ? t(
            'ads_bulk_on_spend_day',
            'Selected: {{count}}. Together they can spend about {{daily}} a day once {{network}} approves them.',
            values
          )
        : total
        ? t(
            'ads_bulk_on_spend_total',
            'Selected: {{count}}. Together they can spend about {{total}} in total once {{network}} approves them.',
            values
          )
        : t(
            'ads_bulk_on_no_budget',
            'Selected: {{count}}. They start spending once {{network}} approves them.',
            values
          ),
      without && (daily || total)
        ? t(
            'ads_bulk_on_without_budget',
            'Without a budget of their own: {{count}}. They spend from the one above them.',
            { count: without }
          )
        : '',
      t(
        'ads_billed_directly',
        '{{network}} bills the ad account directly. Postiz takes no fee.',
        values
      ),
    ]
      .filter(Boolean)
      .join(' ');
  };

  const send = async (status: 'ACTIVE' | 'PAUSED') => {
    const targets = status === 'PAUSED' ? on : off;
    if (inFlight.current || !targets.length) {
      return;
    }
    inFlight.current = true;
    if (
      status === 'ACTIVE' &&
      admin &&
      !(await deleteDialog(
        spendText(targets),
        t('ads_bulk_turn_on', 'Turn on {{count}}', { count: targets.length }),
        t('ads_bulk_turn_on_title', 'Turn them on?'),
        t('cancel', 'Cancel')
      ))
    ) {
      inFlight.current = false;
      return;
    }

    setSending(status);
    const changes: AdsProposalResponse[] = [];
    const refused: AdsBatchResponse['errors'] = [];
    // a batch refused as a whole (no access, the connection lost) stops the
    // rest: they would be refused the same way
    let stopped = '';
    let done = 0;
    // the next batches count from the first: pause everything used meanwhile
    // holds what they turn on for a person
    let askedAt: string | undefined;
    while (done < targets.length) {
      const batch = targets.slice(done, done + batchSize);
      const data = await sendChange<AdsBatchResponse>(
        account.id,
        'batch-status',
        {
          level,
          entityIds: batch.map((entity) => entity.id),
          status,
          ...(askedAt ? { askedAt } : {}),
        },
        (message) => {
          stopped = message;
        },
        { quiet: true }
      );
      if (!data) {
        break;
      }
      changes.push(...(data.changes || []));
      refused.push(...(data.errors || []));
      askedAt = askedAt || data.askedAt;
      done += batch.length;
    }
    inFlight.current = false;
    setSending(undefined);

    // nothing went: said like any refused change, the rows stay picked
    if (!done) {
      toaster.show(stopped, 'warning');
      return;
    }

    const names = Object.fromEntries(
      targets.map((entity) => [entity.id, entity.name])
    );
    onResult({
      errors: [
        ...refused.map((item) => ({
          entityId: item.entityId,
          name: names[item.entityId] || item.entityId,
          message: item.message,
        })),
        ...targets.slice(done).map((entity) => ({
          entityId: entity.id,
          name: entity.name,
          message: stopped,
        })),
      ],
      warnings: [...new Set(changes.flatMap((c) => c.warnings || []))],
    });
    if (changes.length) {
      toaster.show(
        changes.every((change) => change.status === 'PROPOSED')
          ? t(
              'ads_bulk_waiting_approval',
              'Sent {{count}} for approval, an admin approves them in Changes',
              { count: changes.length }
            )
          : t(
              'ads_bulk_sending_count',
              'Sending to the ad network: {{count}}',
              {
                count: changes.length,
              }
            ),
        'success'
      );
    }
    reload('ads-changes-');
    reload('ads-entities-');
    reload('ads-campaigns-');
  };

  return (
    <div
      role="region"
      aria-label={t('ads_bulk_region', 'Actions on the selection')}
      className="flex items-center gap-[8px] flex-wrap p-[8px] ps-[12px] rounded-[12px] border border-newTableBorder bg-newTableHeader text-[13px]"
    >
      <span role="status" className="font-[500] me-auto mobile:w-full">
        {sending
          ? t('ads_bulk_sending', 'Sending…')
          : t('ads_bulk_selected_count', 'Selected: {{count}}', {
              count: selected.length,
            })}
      </span>
      {!!on.length && (
        <AutomationButton onClick={() => send('PAUSED')}>
          <AdsStatusIcon kind="bars" />
          {t('ads_bulk_pause', 'Pause {{count}}', { count: on.length })}
        </AutomationButton>
      )}
      {!!off.length && (
        <AutomationButton onClick={() => send('ACTIVE')}>
          <AdsStatusIcon kind="dot" />
          {admin
            ? t('ads_bulk_turn_on', 'Turn on {{count}}', { count: off.length })
            : t('ads_bulk_turn_on_ask', 'Ask to turn on {{count}}', {
                count: off.length,
              })}
        </AutomationButton>
      )}
      <AutomationButton onClick={clear}>
        {t('ads_bulk_clear', 'Clear selection')}
      </AutomationButton>
    </div>
  );
};

// what the last batch couldn't send, and the network's notes on the rest
export const AdsBulkNotice: FC<{
  result: AdsBulkResultInterface;
  dismiss: () => void;
}> = ({ result, dismiss }) => {
  const t = useT();
  if (!result.errors.length && !result.warnings.length) {
    return null;
  }
  return (
    <div className="flex items-start gap-[12px] p-[12px] rounded-[12px] border border-newTableBorder bg-newTableHeader text-[13px]">
      <div className="flex-1 min-w-0 flex flex-col gap-[8px]">
        {!!result.errors.length && (
          <div role="alert" className="flex flex-col gap-[4px]">
            <div className="flex items-center gap-[6px] font-[500] text-red-400">
              <AdsStatusIcon kind="warning" />
              {t('ads_bulk_not_sent_count', "{{count}} couldn't be sent", {
                count: result.errors.length,
              })}
            </div>
            <ul className="flex flex-col gap-[2px] ps-[20px]">
              {result.errors.map((item) => (
                <li key={item.entityId} className="break-words">
                  <span className="font-[500]">{item.name}</span>
                  {': '}
                  {item.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!result.warnings.length && (
          <ul className="flex flex-col gap-[4px] text-textItemBlur">
            {result.warnings.map((warning) => (
              <li key={warning} className="flex items-start gap-[6px]">
                <AdsStatusIcon kind="warning" className="mt-[2px]" />
                <span className="break-words">{warning}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 min-h-[24px] text-[13px] underline text-textItemBlur hover:text-newTextColor"
      >
        {t('ads_dismiss', 'Dismiss')}
      </button>
    </div>
  );
};
