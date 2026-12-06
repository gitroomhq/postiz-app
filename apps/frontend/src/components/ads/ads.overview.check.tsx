'use client';

import { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import {
  AutomationButton,
  automationButtonClass,
} from '@gitroom/frontend/components/automations/automation.button';
import {
  AdsCardTitle,
  adsCardClass,
} from '@gitroom/frontend/components/ads/ads.overview.results';
import { adsButtonClass } from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdsChangeStatusLabel,
  AdsIconKind,
  AdsStatusIcon,
  adsToneClass,
  useSendAdsChange,
} from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdAccountInterface,
  AdsChangeInterface,
  AdsCheckInterface,
  AdsCheckStatus,
  AdsDateRange,
  AdsFindingInterface,
  AdsLevel,
  AdsRequestError,
  adsChangeOpen,
  formatAdsMoney,
  formatAdsNumber,
  useAdsTopAds,
} from '@gitroom/frontend/components/ads/use.ads';

type AdsSeverity = AdsFindingInterface['severity'];

const severities: AdsSeverity[] = ['high', 'medium', 'low'];

const severityTone: Record<AdsSeverity, keyof typeof adsToneClass> = {
  high: 'danger',
  medium: 'strong',
  low: 'muted',
};

const statusLooks: Record<
  Exclude<AdsCheckStatus, 'fail'>,
  { icon: AdsIconKind; tone: keyof typeof adsToneClass }
> = {
  pass: { icon: 'tick', tone: 'strong' },
  unknown: { icon: 'dash', tone: 'muted' },
  not_applicable: { icon: 'dash', tone: 'muted' },
  too_early: { icon: 'hourglass', tone: 'muted' },
};

// one, two or three bars: how much it matters, next to its word
const SeverityIcon: FC<{ severity: AdsSeverity }> = ({ severity }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
    className="shrink-0"
  >
    {[0, 1, 2].map((bar) => (
      <rect
        key={bar}
        x={2 + bar * 4}
        y={9 - bar * 3}
        width="2.5"
        height={3 + bar * 3}
        rx="1"
        fill="currentColor"
        opacity={bar < 3 - severities.indexOf(severity) ? 1 : 0.3}
      />
    ))}
  </svg>
);

// A new picture or text for a tired or rejected ad: the post composer, with
// the ad's words to start from when the network shared them
const useAdsWritePost = () => {
  const t = useT();
  const fetch = useFetch();
  const modals = useModals();
  const toaster = useToaster();
  const { data: integrations } = useIntegrationList();

  return useCallback(
    async (text?: string) => {
      if (!integrations?.length) {
        toaster.show(
          t('ads_check_no_channels', 'Add a channel first to write a post'),
          'warning'
        );
        return;
      }
      const date = (await (await fetch('/posts/find-slot')).json()).date;
      modals.openModal({
        id: 'add-edit-modal',
        closeOnClickOutside: false,
        removeLayout: true,
        closeOnEscape: false,
        withCloseButton: false,
        askClose: true,
        fullScreen: true,
        classNames: {
          modal: 'w-[100%] max-w-[1400px] text-textColor',
        },
        children: (
          <AddEditModal
            allIntegrations={integrations.map((p: any) => ({ ...p }))}
            integrations={integrations.map((p: any) => ({ ...p }))}
            mutate={() => {}}
            reopenModal={() => {}}
            date={fromUtc(date)}
            // the network's words are text: the composer reads them as html
            {...(text
              ? {
                  onlyValues: [
                    {
                      content: text
                        .replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;')
                        .replace(/>/g, '&gt;'),
                    },
                  ],
                }
              : {})}
          />
        ),
        size: '80%',
      });
    },
    [integrations]
  );
};

const AdsFindingCard: FC<{
  finding: AdsFindingInterface;
  currency: string;
  levels: Record<AdsLevel, string>;
  // the newest change sent for it
  change?: AdsChangeInterface;
  busy: boolean;
  propose: () => void;
  writePost: () => void;
  showChange: (changeId: string) => void;
}> = ({
  finding,
  currency,
  levels,
  change,
  busy,
  propose,
  writePost,
  showChange,
}) => {
  const t = useT();
  const metrics: Record<string, string> = {
    spend: t('ads_spend', 'Spend'),
    results: t('ads_results', 'Results'),
    costPerResult: t('ads_cost_per_result', 'Cost per result'),
    roas: t('ads_roas', 'ROAS'),
    frequency: t('ads_frequency', 'Frequency'),
    spendShare: t('ads_check_spend_share', 'Share of the spend'),
  };
  const format = (metric: string, value: number) =>
    metric === 'spend' || metric === 'costPerResult'
      ? formatAdsMoney(value, currency)
      : metric === 'spendShare'
      ? `${formatAdsNumber(value * 100)}%`
      : formatAdsNumber(value, metric === 'results' ? 0 : 2);
  const severity = {
    high: t('ads_severity_high', 'High'),
    medium: t('ads_severity_medium', 'Medium'),
    low: t('ads_severity_low', 'Low'),
  }[finding.severity];
  const suggested = finding.suggestedChange;
  const level = suggested ? levels[suggested.level].toLowerCase() : '';
  const amount = formatAdsMoney(suggested?.amount, currency);
  // a change still on its way or applied answers it, one that ended
  // otherwise can be sent again
  const answered =
    !!change && (adsChangeOpen(change.status) || change.status === 'APPLIED');

  return (
    <li className="flex flex-col gap-[8px] py-[12px] first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
        <span
          className={clsx(
            'inline-flex items-center gap-[6px] text-[11px] font-[500] px-[6px] py-[1px] rounded-[4px] border border-newTableBorder',
            adsToneClass[severityTone[finding.severity]]
          )}
        >
          <SeverityIcon severity={finding.severity} />
          {severity}
        </span>
        <span className="text-[14px] font-[600]">{finding.title}</span>
        {finding.atStake !== undefined && (
          <span className="ms-auto text-[13px] font-[600] tabular-nums">
            {t('ads_check_at_stake', '{{amount}} a day at stake', {
              amount: formatAdsMoney(finding.atStake, currency),
            })}
          </span>
        )}
      </div>
      {!!finding.entity && (
        <div className="text-[13px] text-textItemBlur break-words">
          {`${levels[finding.entity.level]} · ${finding.entity.name}`}
        </div>
      )}
      <div className="text-[14px] break-words">{finding.detail}</div>
      {!!finding.evidence.length && (
        <ul className="flex flex-col gap-[2px] text-[12px] text-textItemBlur">
          {finding.evidence.map((evidence, index) => (
            <li key={index} className="tabular-nums break-words">
              {[
                t('ads_check_evidence', '{{metric}}: {{value}}', {
                  metric: metrics[evidence.metric] || evidence.metric,
                  value: format(evidence.metric, evidence.value),
                  interpolation: { escapeValue: false },
                }),
                evidence.compareTo === undefined
                  ? ''
                  : t('ads_check_compared_with', 'compared with {{value}}', {
                      value: format(evidence.metric, evidence.compareTo),
                    }),
                evidence.window,
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      )}
      {(!!suggested || finding.refreshCreative) && (
        <div className="flex flex-wrap items-center gap-[8px] pt-[4px]">
          {!!change && (
            <>
              <AdsChangeStatusLabel status={change.status} />
              <AutomationButton onClick={() => showChange(change.id)}>
                {t('ads_check_see_change', 'See the change')}
              </AutomationButton>
            </>
          )}
          {!!suggested &&
            !answered &&
            (suggested.action === 'PAUSE' ||
              suggested.amount !== undefined) && (
              <Button
                loading={busy}
                className={adsButtonClass}
                onClick={propose}
              >
                {suggested.action === 'PAUSE'
                  ? t('ads_check_pause', 'Pause {{level}}', { level })
                  : suggested.budgetType === 'LIFETIME'
                  ? t(
                      'ads_check_set_lifetime_budget',
                      'Set the lifetime budget to {{amount}}',
                      { amount }
                    )
                  : t(
                      'ads_check_set_daily_budget',
                      'Set the daily budget to {{amount}}',
                      { amount }
                    )}
              </Button>
            )}
          {finding.refreshCreative && (
            <AutomationButton onClick={writePost}>
              {t('ads_check_write_post', 'Write a new post')}
            </AutomationButton>
          )}
        </div>
      )}
    </li>
  );
};

// The account check over the days shown: what to fix, the most money first,
// each with the change that answers it. What can't be judged says why.
export const AdsAccountCheck: FC<{
  account: AdAccountInterface;
  levels: Record<AdsLevel, string>;
  range: AdsDateRange;
  check?: AdsCheckInterface;
  error?: AdsRequestError;
  // the changes on their way and the newest ones, to show what was sent
  changes: AdsChangeInterface[];
  showChange: (changeId: string) => void;
  onSent: () => void;
}> = ({
  account,
  levels,
  range,
  check,
  error,
  changes,
  showChange,
  onSent,
}) => {
  const t = useT();
  const send = useSendAdsChange();
  const writePost = useAdsWritePost();
  // the ad's words, from the top ads already on the page
  const top = useAdsTopAds(account.id, range);
  const [busy, setBusy] = useState<string>();
  const [sent, setSent] = useState<Record<string, AdsChangeInterface>>({});
  const [others, setOthers] = useState(false);
  const words: Record<Exclude<AdsCheckStatus, 'fail'>, string> = {
    pass: t('ads_check_pass', 'Looks fine'),
    unknown: t('ads_check_unknown', "Can't tell"),
    not_applicable: t('ads_check_not_applicable', "Doesn't apply"),
    too_early: t('ads_check_too_early', 'Too early'),
  };

  const findings = useMemo(
    () =>
      (check?.checks || [])
        .filter((item) => item.status === 'fail')
        .flatMap((item) => item.findings)
        .sort(
          (a, b) =>
            (b.atStake ?? 0) - (a.atStake ?? 0) ||
            severities.indexOf(a.severity) - severities.indexOf(b.severity)
        ),
    [check]
  );
  const rest = (check?.checks || []).filter((item) => item.status !== 'fail');
  // too few impressions: every check says the same
  const early =
    !!rest.length && rest.every((item) => item.status === 'too_early');

  // the newest change sent for each finding, here or by an agent; the lists
  // know better than the answer once they have it
  const changeOf = (finding: AdsFindingInterface) => {
    const listed = changes.filter((change) => change.findingId === finding.id);
    const own = sent[finding.id];
    return [
      ...listed,
      ...(own && !listed.some((change) => change.id === own.id) ? [own] : []),
    ].sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) ||
        b.updatedAt.localeCompare(a.updatedAt)
    )[0];
  };

  const propose = useCallback(
    async (finding: AdsFindingInterface) => {
      const suggested = finding.suggestedChange;
      if (!suggested) {
        return;
      }
      setBusy(finding.id);
      const change =
        suggested.action === 'PAUSE'
          ? await send(account.id, 'status', {
              level: suggested.level,
              entityId: suggested.entityId,
              status: 'PAUSED',
              findingId: finding.id,
            })
          : await send(account.id, 'budget', {
              level: suggested.level,
              entityId: suggested.entityId,
              type: suggested.budgetType || 'DAILY',
              amount: suggested.amount,
              ...(suggested.from !== undefined ? { from: suggested.from } : {}),
              findingId: finding.id,
            });
      setBusy(undefined);
      if (change) {
        setSent((current) => ({ ...current, [finding.id]: change }));
        onSent();
      }
    },
    [account.id]
  );

  return (
    <section aria-labelledby="ads-account-check" className={adsCardClass}>
      <div className="flex items-start justify-between gap-[12px] flex-wrap">
        <AdsCardTitle
          id="ads-account-check"
          title={t('ads_check', 'Account check')}
          description={t(
            'ads_check_description',
            'What to fix in the days shown, the most money first'
          )}
        />
        {!!check && !error && !!rest.length && !early && (
          <button
            type="button"
            aria-expanded={others}
            onClick={() => setOthers(!others)}
            className={clsx(
              automationButtonClass,
              'mobile:self-stretch mobile:justify-center'
            )}
          >
            {others
              ? t('ads_check_hide_others', 'Hide the other checks')
              : t('ads_check_show_others', 'Show the other {{count}} checks', {
                  count: rest.length,
                })}
          </button>
        )}
      </div>

      {error ? (
        <div className="text-[14px] text-red-400">{error.message}</div>
      ) : !check ? (
        <div className="h-[24px] w-[240px] rounded-[8px] bg-newBgLineColor animate-pulse" />
      ) : (
        <>
          {findings.length ? (
            <ul className="flex flex-col divide-y divide-newTableBorder">
              {findings.map((finding) => (
                <AdsFindingCard
                  key={finding.id}
                  finding={finding}
                  currency={check.currency}
                  levels={levels}
                  change={changeOf(finding)}
                  busy={busy === finding.id}
                  propose={() => propose(finding)}
                  writePost={() =>
                    writePost(
                      (top.data || []).find(
                        (ad) => ad.id === finding.entity?.id
                      )?.creative?.text
                    )
                  }
                  showChange={showChange}
                />
              ))}
            </ul>
          ) : (
            <div className="flex items-center gap-[8px] text-[14px]">
              {early ? (
                <>
                  <AdsStatusIcon kind="hourglass" />
                  {rest[0]?.why ||
                    t(
                      'ads_check_all_too_early',
                      'Too early to judge these days'
                    )}
                </>
              ) : (
                <>
                  <AdsStatusIcon kind="tick" />
                  {t('ads_check_nothing', 'Nothing to fix in these days')}
                </>
              )}
            </div>
          )}

          {others && !!rest.length && !early && (
            <ul className="flex flex-col divide-y divide-newTableBorder border-t border-newTableBorder">
              {rest.map((item) => {
                // a status this screen doesn't know yet reads as unknown
                const look =
                  statusLooks[item.status as keyof typeof statusLooks] ||
                  statusLooks.unknown;
                return (
                  <li
                    key={item.id}
                    className="flex items-start gap-[12px] py-[10px] last:pb-0 mobile:flex-col mobile:gap-[4px]"
                  >
                    <span
                      className={clsx(
                        'inline-flex items-center gap-[6px] text-[12px] font-[500] whitespace-nowrap w-[120px] shrink-0 mobile:w-auto',
                        adsToneClass[look.tone]
                      )}
                    >
                      <AdsStatusIcon kind={look.icon} />
                      {words[item.status as keyof typeof words] ||
                        words.unknown}
                    </span>
                    <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                      <span className="text-[14px]">{item.title}</span>
                      {!!item.why && (
                        <span className="text-[12px] text-textItemBlur break-words">
                          {item.why}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
};
