'use client';

import { FC, useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { useAdsAdmin } from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdsCardTitle,
  adsCardClass,
} from '@gitroom/frontend/components/ads/ads.overview.results';
import {
  AdAccountInterface,
  AdsDateRange,
  AdsLeadFormInterface,
  adsErrorMessage,
  formatAdsNumber,
  useAdsLeadForms,
} from '@gitroom/frontend/components/ads/use.ads';

// The lead forms of the ad account and how many filled them. What people
// filled in is their own: only an admin downloads it, as a file in the
// browser, for the days shown. It goes nowhere else.
export const AdsLeadForms: FC<{
  account: AdAccountInterface;
  range: AdsDateRange;
  // capabilities.conversions.leadForms
  enabled: boolean;
}> = ({ account, range, enabled }) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const admin = useAdsAdmin();
  const forms = useAdsLeadForms(account.id, enabled);
  const [busy, setBusy] = useState<string>();

  const download = useCallback(
    async (form: AdsLeadFormInterface) => {
      setBusy(form.id);
      const query = new URLSearchParams({
        formId: form.id,
        from: range.from,
        to: range.to,
      });
      const response = await fetch(
        `/ads/accounts/${account.id}/leads?${query.toString()}`
      ).catch(() => undefined);
      const body = await response?.json().catch(() => ({}));
      setBusy(undefined);
      if (!response?.ok || typeof body?.csv !== 'string') {
        toaster.show(
          adsErrorMessage(
            body,
            t('ads_leads_failed', 'Could not download the leads')
          ),
          'warning'
        );
        return;
      }
      // a byte order mark so spreadsheets read the names right
      const url = URL.createObjectURL(
        new Blob(['﻿' + body.csv], { type: 'text/csv;charset=utf-8' })
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `leads-${form.id}-${range.from}-${range.to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [account.id, range.from, range.to]
  );

  // a network without lead forms, or an account with none: nothing to
  // download, so nothing is shown (not even while the list loads)
  if (!enabled || (!forms.error && !forms.data?.length)) {
    return null;
  }

  return (
    <section aria-labelledby="ads-lead-forms" className={adsCardClass}>
      <AdsCardTitle
        id="ads-lead-forms"
        title={t('ads_lead_forms', 'Lead forms')}
        description={
          admin
            ? t(
                'ads_lead_forms_description',
                "The file has people's own details for the days shown: keep it safe"
              )
            : t(
                'ads_lead_forms_admin_only',
                'Only an admin can download what people filled in'
              )
        }
      />

      {forms.error ? (
        <div className="text-[14px] text-red-400">{forms.error.message}</div>
      ) : (
        <ul className="flex flex-col divide-y divide-newTableBorder">
          {(forms.data || []).map((form) => (
            <li
              key={form.id}
              className="flex items-center gap-[12px] py-[10px] first:pt-0 last:pb-0 mobile:flex-col mobile:items-stretch"
            >
              <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                <div className="text-[14px] font-[500] break-words">
                  {form.name}
                </div>
                <div className="text-[12px] text-textItemBlur">
                  {[
                    // a network's code ("ACTIVE") as a word
                    /^[A-Z_]+$/.test(form.status)
                      ? form.status
                          .toLowerCase()
                          .replace(/_/g, ' ')
                          .replace(/^./, (c) => c.toUpperCase())
                      : form.status,
                    form.leads === undefined
                      ? ''
                      : t('ads_lead_forms_count', '{{leads}} leads', {
                          leads: formatAdsNumber(form.leads),
                        }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              {admin && (
                <AutomationButton
                  onClick={() => busy !== form.id && download(form)}
                >
                  {busy === form.id
                    ? t('ads_leads_downloading', 'Downloading…')
                    : t('ads_leads_download', 'Download CSV')}
                  <span className="sr-only">{form.name}</span>
                </AutomationButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
