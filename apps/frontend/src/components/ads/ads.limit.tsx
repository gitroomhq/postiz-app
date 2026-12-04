'use client';

import { FC, useCallback, useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useAdsAdmin } from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdAccountInterface,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

const inputClass =
  'w-full h-[40px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[14px] outline-none focus:border-newTextColor/60 disabled:opacity-60';

// an empty field is no limit
const toLimit = (value: string) =>
  value.trim() === '' ? null : Math.max(0, Number(value));

// The most a change made through Postiz may commit on the ad account, for
// people and agents alike. Only an admin changes it.
export const AdsSpendLimitModal: FC<{
  account: AdAccountInterface;
  close: () => void;
}> = ({ account, close }) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const admin = useAdsAdmin();
  const { data, isLoading, error, mutate } = useAdsSpendLimit(account.id);
  const [daily, setDaily] = useState('');
  const [lifetime, setLifetime] = useState('');
  const [increase, setIncrease] = useState('');
  const [agentApply, setAgentApply] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setDaily(data.limit?.maxDailyBudget?.toString() ?? '');
      setLifetime(data.limit?.maxLifetimeBudget?.toString() ?? '');
      setIncrease(data.limit?.maxIncreasePercent?.toString() ?? '');
      setAgentApply(!!data.limit?.agentApply);
    }
  }, [data]);

  const save = useCallback(async () => {
    setSaving(true);
    const response = await fetch(`/ads/accounts/${account.id}/limit`, {
      method: 'PUT',
      body: JSON.stringify({
        maxDailyBudget: toLimit(daily),
        maxLifetimeBudget: toLimit(lifetime),
        maxIncreasePercent:
          increase.trim() === '' ? null : Math.round(Number(increase)),
        agentApply,
      }),
    });
    setSaving(false);
    if (!response.ok) {
      const { message } = await response.json().catch(() => ({}));
      toaster.show(
        typeof message === 'string'
          ? message
          : t('ads_limit_not_saved', 'Could not save the spend limit'),
        'warning'
      );
      return;
    }
    toaster.show(t('ads_limit_saved', 'Spend limit saved'), 'success');
    mutate();
    close();
  }, [daily, lifetime, increase, agentApply]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-[24px]">
        <LoadingComponent />
      </div>
    );
  }

  if (error) {
    return <div className="text-[14px] text-red-400">{error.message}</div>;
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[14px] text-textItemBlur">
        {t(
          'ads_limit_description',
          'Changes made through Postiz, by your team or by an agent, can not set a budget above these limits. Changes made directly on the ad network are not affected. Leave a field empty for no limit.'
        )}
      </div>
      <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
        <label className="flex flex-col gap-[6px]">
          <span className="text-[13px] font-[500]">
            {t('ads_limit_daily', 'Highest daily budget ({{currency}})', {
              currency: account.currency,
            })}
          </span>
          <input
            value={daily}
            disabled={!admin}
            inputMode="decimal"
            onChange={(event) => setDaily(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-[6px]">
          <span className="text-[13px] font-[500]">
            {t('ads_limit_lifetime', 'Highest lifetime budget ({{currency}})', {
              currency: account.currency,
            })}
          </span>
          <input
            value={lifetime}
            disabled={!admin}
            inputMode="decimal"
            onChange={(event) => setLifetime(event.target.value)}
            className={inputClass}
          />
        </label>
      </div>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[13px] font-[500]">
          {t('ads_limit_increase', 'Highest raise of a budget at once (%)')}
        </span>
        <input
          value={increase}
          disabled={!admin}
          inputMode="numeric"
          onChange={(event) => setIncrease(event.target.value)}
          className={inputClass}
        />
      </label>
      <label className="flex items-start gap-[10px] p-[12px] rounded-[8px] border border-newTableBorder cursor-pointer">
        <input
          type="checkbox"
          checked={agentApply}
          disabled={!admin}
          onChange={(event) => setAgentApply(event.target.checked)}
          className="mt-[2px] w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
        />
        <span className="flex flex-col gap-[2px]">
          <span className="text-[14px] font-[500]">
            {t(
              'ads_limit_agent_apply',
              'Agents may apply changes that add spend within these limits'
            )}
          </span>
          <span className="text-[12px] text-textItemBlur">
            {t(
              'ads_limit_agent_apply_description',
              'Off: every change of an agent (MCP) that adds spend waits for an admin to approve it. Archiving always waits for an admin.'
            )}
          </span>
        </span>
      </label>
      {admin ? (
        <div className="flex justify-end">
          <Button onClick={save} loading={saving}>
            {t('save', 'Save')}
          </Button>
        </div>
      ) : (
        <div className="text-[13px] text-textItemBlur">
          {t(
            'ads_limit_admin_only',
            'Only an admin can change the spend limit'
          )}
        </div>
      )}
    </div>
  );
};
