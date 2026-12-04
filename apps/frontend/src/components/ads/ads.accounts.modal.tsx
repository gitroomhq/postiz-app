'use client';

import { FC, useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useAdsAvailableAccounts } from '@gitroom/frontend/components/ads/use.ads';

// Choose which ad accounts of a connection the organization manages
export const AdsAccountsModal: FC<{
  connectionId: string;
  close: () => void;
  onSaved: () => void;
}> = (props) => {
  const { connectionId, close, onSaved } = props;
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const { data, error, isLoading } = useAdsAvailableAccounts(connectionId);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setChosen(data.filter((a) => a.selected).map((a) => a.id));
    }
  }, [data]);

  const toggle = useCallback((id: string) => {
    setChosen((current) =>
      current.includes(id) ? current.filter((p) => p !== id) : [...current, id]
    );
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    const response = await fetch(`/ads/connections/${connectionId}/accounts`, {
      method: 'POST',
      body: JSON.stringify({ ids: chosen }),
    });
    setSaving(false);

    if (!response.ok) {
      const { message } = await response.json().catch(() => ({}));
      toaster.show(
        typeof message === 'string'
          ? message
          : t(
              'could_not_save_the_ad_accounts',
              'Could not save the ad accounts'
            ),
        'warning'
      );
      return;
    }

    toaster.show(t('ad_accounts_saved', 'Ad accounts saved'), 'success');
    onSaved();
    close();
  }, [connectionId, chosen]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-[32px]">
        <LoadingComponent />
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-[14px] text-red-400 py-[16px]">{error.message}</div>
    );
  }

  if (!data?.length) {
    return (
      <div className="text-[14px] text-textItemBlur py-[16px]">
        {t(
          'no_ad_accounts_on_this_login',
          'This login has no ad accounts. Create one on the ad network, or connect a login that has access to one.'
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[14px] text-textItemBlur">
        {t(
          'choose_the_ad_accounts_to_manage',
          'Choose the ad accounts to manage in Postiz.'
        )}
      </div>
      <ul className="flex flex-col divide-y divide-newTableBorder rounded-[12px] border border-newTableBorder bg-newTableHeader max-h-[420px] overflow-y-auto">
        {data.map((account) => {
          const checked = chosen.includes(account.id);
          return (
            <li key={account.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggle(account.id)}
                className="w-full flex items-center gap-[12px] px-[16px] py-[12px] text-start hover:bg-boxHover"
              >
                <Checkbox checked={checked} disableForm />
                <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                  <div className="text-[14px] font-[600] truncate">
                    {account.name}
                  </div>
                  <div className="text-[12px] text-textItemBlur truncate">
                    {[
                      account.business,
                      account.id,
                      account.currency,
                      account.timezoneName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <AdsAccountStatusLabel status={account.status} />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end gap-[8px]">
        <Button secondary onClick={close}>
          {t('cancel', 'Cancel')}
        </Button>
        <Button onClick={save} loading={saving}>
          {t('save', 'Save')}
        </Button>
      </div>
    </div>
  );
};

export const AdsAccountStatusLabel: FC<{ status: string }> = ({ status }) => {
  const t = useT();
  const labels: Record<string, string> = {
    ACTIVE: t('ad_account_active', 'Active'),
    DISABLED: t('ad_account_disabled', 'Disabled'),
    UNSETTLED: t('ad_account_unsettled', 'Payment issue'),
    IN_REVIEW: t('ad_account_in_review', 'In review'),
    CLOSED: t('ad_account_closed', 'Closed'),
  };
  return (
    <span
      className={clsx(
        'text-[12px] font-[500] shrink-0',
        status === 'ACTIVE'
          ? 'text-newTextColor'
          : status === 'DISABLED' || status === 'UNSETTLED'
          ? 'text-red-400'
          : 'text-textItemBlur'
      )}
    >
      {labels[status] || status}
    </span>
  );
};
