'use client';

import { FC, useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AdsStatusIcon } from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdAccountInterface,
  adsErrorMessage,
  useAdAccounts,
} from '@gitroom/frontend/components/ads/use.ads';
import { AdsChoice } from '@gitroom/frontend/components/ads/ads.launch.fields';

interface AdsKillSwitchResult {
  groupId: string;
  paused: Array<{ adAccountId: string; changeId: string }>;
  errors: Array<{
    adAccountId: string;
    entityId?: string;
    entityName?: string;
    message: string;
  }>;
}

// Pause everything running at once, on this ad account or on all of them.
// Pausing only takes spend away: it applies right away, without waiting for
// an approval, and each campaign can be turned on again. Admins only.
export const AdsKillSwitchModal: FC<{
  account: AdAccountInterface;
  network: string;
  close: () => void;
  onDone: () => void;
}> = ({ account, network, close, onDone }) => {
  const t = useT();
  const fetch = useFetch();
  const accounts = useAdAccounts();
  const [scope, setScope] = useState<'postiz' | 'all'>('postiz');
  const [where, setWhere] = useState<'account' | 'organization'>('account');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AdsKillSwitchResult>();
  const nameOf = (adAccountId: string) =>
    (accounts.data || []).find((item) => item.id === adAccountId)?.name ||
    adAccountId;

  const pause = useCallback(async () => {
    setSending(true);
    setError('');
    const response = await fetch('/ads/kill-switch', {
      method: 'POST',
      body: JSON.stringify({
        scope,
        ...(where === 'account' ? { adAccountId: account.id } : {}),
      }),
    }).catch(() => undefined);
    const body = await response?.json().catch(() => ({}));
    setSending(false);
    if (!response?.ok) {
      setError(
        adsErrorMessage(
          body,
          t('ads_kill_failed', 'Nothing was paused, please try again')
        )
      );
      return;
    }
    setResult(body);
    onDone();
  }, [scope, where, account.id]);

  if (result) {
    return (
      <div className="flex flex-col gap-[16px]">
        <div role="status" className="flex items-start gap-[8px] text-[14px]">
          <AdsStatusIcon kind="bars" className="mt-[3px]" />
          <span>
            {result.paused.length
              ? t(
                  'ads_kill_paused',
                  'Pausing {{count}} campaigns. Follow them in Changes.',
                  { count: result.paused.length }
                )
              : result.errors.length
              ? t('ads_kill_failed', 'Nothing was paused, please try again')
              : t('ads_kill_nothing', 'Nothing was running to pause.')}
          </span>
        </div>
        {!!result.errors.length && (
          <div className="flex flex-col gap-[6px]">
            <div className="flex items-center gap-[8px] text-[14px] text-red-400">
              <AdsStatusIcon kind="warning" />
              {t('ads_kill_errors', "{{count}} couldn't be paused", {
                count: result.errors.length,
              })}
            </div>
            <ul className="flex flex-col gap-[4px] text-[13px] max-h-[240px] overflow-y-auto">
              {result.errors.map((item, index) => (
                <li key={index} className="break-words">
                  {`${[
                    nameOf(item.adAccountId),
                    item.entityName || item.entityId,
                  ]
                    .filter(Boolean)
                    .join(' · ')}: ${item.message}`}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end">
          <Button onClick={close} className="rounded-[8px]">
            {t('close', 'Close')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[14px] text-textItemBlur">
        {t(
          'ads_kill_description',
          'Every running campaign you choose is paused right away, without an approval. Pausing only stops spend: each campaign can be turned on again from Campaigns.'
        )}
      </div>
      <fieldset className="flex flex-col gap-[8px]">
        <legend className="text-[13px] font-[500] mb-[6px]">
          {t('ads_kill_what', 'What to pause')}
        </legend>
        <AdsChoice
          type="radio"
          name="ads-kill-scope"
          checked={scope === 'postiz'}
          onChange={() => setScope('postiz')}
          title={t('ads_kill_scope_postiz', 'What Postiz launched')}
          description={t(
            'ads_kill_scope_postiz_description',
            'The campaigns created or promoted through Postiz'
          )}
        />
        <AdsChoice
          type="radio"
          name="ads-kill-scope"
          checked={scope === 'all'}
          onChange={() => setScope('all')}
          title={t('ads_kill_scope_all', 'Every running campaign')}
          description={t(
            'ads_kill_scope_all_description',
            'Also the campaigns made on {{network}} directly',
            { network, interpolation: { escapeValue: false } }
          )}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-[8px]">
        <legend className="text-[13px] font-[500] mb-[6px]">
          {t('ads_kill_where', 'Where')}
        </legend>
        <AdsChoice
          type="radio"
          name="ads-kill-where"
          checked={where === 'account'}
          onChange={() => setWhere('account')}
          title={t('ads_kill_this_account', 'This ad account')}
          description={account.name}
        />
        <AdsChoice
          type="radio"
          name="ads-kill-where"
          checked={where === 'organization'}
          onChange={() => setWhere('organization')}
          title={t('ads_kill_all_accounts', 'All ad accounts')}
          description={t(
            'ads_kill_all_accounts_description',
            'The {{count}} ad accounts managed in Postiz, on every ad network',
            { count: accounts.data?.length || 1 }
          )}
        />
      </fieldset>
      {!!error && (
        <div role="alert" className="text-[13px] text-red-400 break-words">
          {error}
        </div>
      )}
      <div className="flex justify-end gap-[8px]">
        <Button secondary onClick={close} className="rounded-[8px]">
          {t('cancel', 'Cancel')}
        </Button>
        <Button loading={sending} onClick={pause} className="rounded-[8px]">
          {t('ads_pause_everything', 'Pause everything')}
        </Button>
      </div>
    </div>
  );
};
