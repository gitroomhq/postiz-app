'use client';

import { FC, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  AdsSegments,
  adsButtonClass,
} from '@gitroom/frontend/components/ads/ads.menu';
import { AdsChangeImpact } from '@gitroom/frontend/components/ads/ads.changes.impact';
import {
  AdAccountInterface,
  AdsCapabilitiesInterface,
  AdsChangeAction,
  AdsChangeInterface,
  AdsChangeStatus,
  AdsChangeValuesInterface,
  AdsEntityInterface,
  AdsLevel,
  AdsProposalResponse,
  adsChangeOpen,
  adsChangeWaiting,
  adsDeliveryOf,
  adsErrorMessage,
  formatAdsMoney,
  roundAdsAmount,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

export const useAdsAdmin = () => {
  const user = useUser();
  return user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
};

// What happens next to a change that was sent, in words and a shape. A
// change sent again with the same key comes back as it is now: already
// applied, rejected or failed
export const useAdsSentWords = () => {
  const t = useT();
  return useCallback(
    (
      change: Pick<AdsChangeInterface, 'status'>
    ): { text: string; icon: AdsIconKind } => {
      switch (change.status) {
        case 'PROPOSED':
          return {
            icon: 'clock',
            text: t(
              'ads_change_waiting_approval',
              'Sent for approval, an admin approves it in Changes'
            ),
          };
        case 'WAITING_FOR_POST':
          return {
            icon: 'clock',
            text: t(
              'ads_change_waiting_post',
              'It is applied once the post is published'
            ),
          };
        case 'APPLIED':
          return {
            icon: 'tick',
            text: t(
              'ads_change_sent_applied',
              'It is applied on the ad network'
            ),
          };
        case 'REJECTED':
        case 'WITHDRAWN':
        case 'EXPIRED':
          return {
            icon: 'dash',
            text: t(
              'ads_change_sent_closed',
              'It was closed without being applied, see Changes'
            ),
          };
        case 'FAILED':
        case 'DRIFTED':
          return {
            icon: 'cross',
            text: t(
              'ads_change_sent_failed',
              'It could not be applied, see Changes'
            ),
          };
        default:
          return {
            icon: 'arrow',
            text: t('ads_change_applying', 'Sending it to the ad network…'),
          };
      }
    },
    []
  );
};

// A change that was just sent, before the popup that sent it closes: what
// happens next, whether it was sent before, and what the network or the
// account's limits say about it
export const AdsSentSummary: FC<{ change: AdsProposalResponse }> = ({
  change,
}) => {
  const t = useT();
  const words = useAdsSentWords()(change);
  return (
    <div className="flex flex-col gap-[12px] text-[14px]">
      <div role="status" className="flex items-center gap-[8px] font-[500]">
        <AdsStatusIcon kind={words.icon} />
        {words.text}
      </div>
      {change.repeated && (
        <div className="text-textItemBlur">
          {t(
            'ads_sent_repeated',
            'This was sent already: it is the same change as before, nothing new was made.'
          )}
        </div>
      )}
      <AdsChangeWarnings warnings={change.warnings || []} waiting={true} />
    </div>
  );
};

// Every change to the ads is sent as a proposal: what happens next depends
// on what it does to the spend and who sent it. Never throws: a refusal or
// a lost connection is shown (or handed to onError) and null comes back
export const useSendAdsChange = () => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const sentWords = useAdsSentWords();

  return useCallback(
    async <T = AdsProposalResponse,>(
      adAccountId: string,
      kind:
        | 'status'
        | 'budget'
        | 'boost'
        | 'campaign'
        | 'ad'
        | 'update'
        | 'duplicate'
        | 'batch-status',
      body: Record<string, unknown>,
      // shows the refusal itself (next to the form) instead of a toast,
      // with its code and what is accepted instead
      onError?: (
        message: string,
        error?: { code?: string; validValues?: string[] }
      ) => void,
      // the caller shows what was sent itself (a sent screen, a notice)
      options?: { quiet?: boolean }
    ): Promise<T | null> => {
      const fail = (
        message: string,
        error?: { code?: string; validValues?: string[] }
      ): null => {
        if (onError) {
          onError(message, error);
        } else {
          toaster.show(message, 'warning');
        }
        return null;
      };

      let response: Response;
      try {
        response = await fetch(`/ads/accounts/${adAccountId}/changes/${kind}`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      } catch (err) {
        return fail(
          t(
            'ads_change_not_reached',
            'The change could not be sent: check the connection and try again'
          )
        );
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return fail(
          // an earlier try whose answer was lost reached Postiz, and the
          // form was changed since: the server's words are for the API
          data?.code === 'KEY_REUSED'
            ? t(
                'ads_change_key_reused',
                'An earlier try of this change already reached Postiz, see it in Changes. Close this and open it again to send other values.'
              )
            : adsErrorMessage(
                data,
                t('ads_change_failed', 'The change could not be sent')
              ),
          { code: data?.code, validValues: data?.validValues }
        );
      }

      if (!options?.quiet) {
        toaster.show(sentWords(data).text, 'success');
      }
      return data as T;
    },
    [sentWords]
  );
};

// A status or budget change, sent the way its risk asks for. Pausing and
// lowering a budget go at once. Turning on asks first only when it applies
// right away (an admin's click is the approval, anyone else's waits for
// one). Archiving or deleting always says what goes and whether it can
// come back.
export const useAdsEntityChange = (
  account: AdAccountInterface,
  network: string,
  capabilities?: AdsCapabilitiesInterface
) => {
  const t = useT();
  const admin = useAdsAdmin();
  const send = useSendAdsChange();

  return useCallback(
    async (change: {
      level: AdsLevel;
      entityId: string;
      name: string;
      // the level as the network names it, like "ad set"
      levelName: string;
      status?: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
      budget?: { type: 'DAILY' | 'LIFETIME'; amount: number };
      // what turning it on lets it spend
      spend?: { type: 'DAILY' | 'LIFETIME'; amount: number };
      undoOf?: string;
      // the same key sent again returns the first change, never a second
      idempotencyKey?: string;
    }) => {
      const values = {
        level: change.levelName,
        name: change.name,
        network,
        interpolation: { escapeValue: false },
      };

      if (change.status === 'ACTIVE' && admin) {
        const spend = change.spend
          ? change.spend.type === 'DAILY'
            ? t('ads_amount_a_day', '{{amount}} a day', {
                amount: formatAdsMoney(change.spend.amount, account.currency),
              })
            : t('ads_amount_in_total', '{{amount}} in total', {
                amount: formatAdsMoney(change.spend.amount, account.currency),
              })
          : '';
        if (
          !(await deleteDialog(
            spend
              ? t(
                  'ads_confirm_turn_on_spend',
                  'Turn on the {{level}} "{{name}}"? It can spend {{spend}} once {{network}} approves it. {{network}} bills the ad account directly. Postiz takes no fee.',
                  { ...values, spend }
                )
              : t(
                  'ads_confirm_turn_on',
                  'Turn on the {{level}} "{{name}}"? It starts spending its budget once {{network}} approves it.',
                  values
                ),
            t('ads_turn_on_level', 'Turn on {{level}}', values),
            t('ads_turn_on_title', 'Turn it on?'),
            t('cancel', 'Cancel')
          ))
        ) {
          return null;
        }
      }

      if (change.status === 'ARCHIVED') {
        const remove = capabilities?.remove;
        const deletes = remove?.verb === 'delete';
        if (
          !(await deleteDialog(
            [
              deletes
                ? t(
                    'ads_confirm_delete',
                    'Delete the {{level}} "{{name}}" and everything in it?',
                    values
                  )
                : t(
                    'ads_confirm_archive',
                    'Archive the {{level}} "{{name}}" and everything in it? It stops for good.',
                    values
                  ),
              remove?.reversible
                ? t(
                    'ads_remove_reversible',
                    'It can be restored on {{network}}.',
                    values
                  )
                : t(
                    'ads_remove_final',
                    "{{network}} can't restore it.",
                    values
                  ),
              admin
                ? ''
                : t('ads_remove_needs_admin', 'An admin approves it first.'),
            ]
              .filter(Boolean)
              .join(' '),
            deletes
              ? t('ads_delete_level', 'Delete {{level}}', values)
              : t('ads_archive_level', 'Archive {{level}}', values),
            t('are_you_sure', 'Are you sure?'),
            t('cancel', 'Cancel'),
            true
          ))
        ) {
          return null;
        }
      }

      return send(
        account.id,
        change.budget ? 'budget' : 'status',
        change.budget
          ? {
              level: change.level,
              entityId: change.entityId,
              type: change.budget.type,
              amount: roundAdsAmount(
                change.budget.amount,
                capabilities?.currencyDecimals ?? 2
              ),
              ...(change.undoOf ? { undoOf: change.undoOf } : {}),
              ...(change.idempotencyKey
                ? { idempotencyKey: change.idempotencyKey }
                : {}),
            }
          : {
              level: change.level,
              entityId: change.entityId,
              status: change.status,
              ...(change.undoOf ? { undoOf: change.undoOf } : {}),
              ...(change.idempotencyKey
                ? { idempotencyKey: change.idempotencyKey }
                : {}),
            }
      );
    },
    [admin, account.id, account.currency, network, capabilities, send]
  );
};

// Shapes that carry a status next to its words, never the colour alone
export type AdsIconKind =
  | 'dot'
  | 'bars'
  | 'clock'
  | 'warning'
  | 'tick'
  | 'dash'
  | 'arrow'
  | 'cross'
  | 'calendar'
  | 'hourglass';

export const AdsStatusIcon: FC<{ kind: AdsIconKind; className?: string }> = ({
  kind,
  className,
}) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    aria-hidden="true"
    className={clsx('shrink-0', className)}
  >
    {kind === 'dot' && <circle cx="7" cy="7" r="4" fill="currentColor" />}
    {kind === 'bars' && (
      <>
        <rect x="4" y="3" width="2" height="8" rx="1" fill="currentColor" />
        <rect x="8" y="3" width="2" height="8" rx="1" fill="currentColor" />
      </>
    )}
    {kind === 'clock' && (
      <>
        <circle
          cx="7"
          cy="7"
          r="5.25"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M7 4.5V7l1.75 1.25"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    )}
    {kind === 'warning' && (
      <>
        <path
          d="M7 1.75L12.75 11.75H1.25L7 1.75Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M7 5.5v2.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="7" cy="9.75" r="0.75" fill="currentColor" />
      </>
    )}
    {kind === 'tick' && (
      <path
        d="M2.75 7.25l2.75 2.75 5.75-6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )}
    {kind === 'dash' && (
      <path
        d="M3.5 7h7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    )}
    {kind === 'arrow' && (
      <path
        d="M2.5 7h8m-3-3 3 3-3 3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )}
    {kind === 'cross' && (
      <>
        <circle
          cx="7"
          cy="7"
          r="5.25"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M5 5l4 4M9 5l-4 4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    )}
    {kind === 'calendar' && (
      <>
        <rect
          x="2"
          y="3"
          width="10"
          height="9"
          rx="1.5"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M2 6h10M5 1.75v2.5M9 1.75v2.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </>
    )}
    {kind === 'hourglass' && (
      <path
        d="M3.5 1.75h7M3.5 12.25h7M4.5 1.75c0 3 5 3 5 5.25s-5 2.25-5 5.25M9.5 1.75c0 3-5 3-5 5.25s5 2.25 5 5.25"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    )}
  </svg>
);

export const adsToneClass = {
  strong: 'text-newTextColor',
  muted: 'text-textItemBlur',
  danger: 'text-red-400',
};

const changeLooks: Record<
  AdsChangeStatus,
  { icon: AdsIconKind; tone: keyof typeof adsToneClass }
> = {
  PROPOSED: { icon: 'clock', tone: 'strong' },
  WAITING_FOR_POST: { icon: 'calendar', tone: 'muted' },
  APPROVED: { icon: 'arrow', tone: 'muted' },
  APPLYING: { icon: 'arrow', tone: 'muted' },
  APPLIED: { icon: 'tick', tone: 'strong' },
  FAILED: { icon: 'cross', tone: 'danger' },
  DRIFTED: { icon: 'warning', tone: 'danger' },
  REJECTED: { icon: 'dash', tone: 'muted' },
  WITHDRAWN: { icon: 'dash', tone: 'muted' },
  EXPIRED: { icon: 'hourglass', tone: 'muted' },
};

export const useAdsChangeStatuses = (): Record<AdsChangeStatus, string> => {
  const t = useT();
  return {
    WAITING_FOR_POST: t(
      'ads_change_status_waiting_post',
      'Waiting for the post'
    ),
    PROPOSED: t('ads_change_status_proposed', 'Waiting for approval'),
    APPROVED: t('ads_change_status_approved', 'Approved'),
    APPLYING: t('ads_change_status_applying', 'Applying'),
    APPLIED: t('ads_change_status_applied', 'Applied'),
    REJECTED: t('ads_change_status_rejected', 'Rejected'),
    WITHDRAWN: t('ads_change_status_withdrawn', 'Withdrawn'),
    EXPIRED: t('ads_change_status_expired', 'Expired'),
    DRIFTED: t('ads_change_status_drifted', 'Changed on the ad network'),
    FAILED: t('ads_change_status_failed', 'Failed'),
  };
};

export const AdsChangeStatusLabel: FC<{ status: AdsChangeStatus }> = ({
  status,
}) => {
  const labels = useAdsChangeStatuses();
  const look = changeLooks[status] || changeLooks.FAILED;
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-[6px] text-[12px] font-[500] whitespace-nowrap',
        adsToneClass[look.tone]
      )}
    >
      <AdsStatusIcon kind={look.icon} />
      {labels[status] || status}
    </span>
  );
};

// like the notifications: "2 hours ago" for a day, then the date
const AdsTime: FC<{ date: string }> = ({ date }) => {
  const value = newDayjs(date);
  const recent = newDayjs().diff(value, 'hour') < 24;
  const full = value.format('MMM D, YYYY h:mm A');
  return (
    <time dateTime={value.toISOString()} title={recent ? full : undefined}>
      {recent ? value.fromNow() : full}
    </time>
  );
};

// "Claude, connected by Dana", "Asked by you" or "Asked by Dana"
export const useAdsActor = () => {
  const t = useT();
  const user = useUser();
  return useCallback(
    (change: AdsChangeInterface) => {
      const own = !!user?.id && change.createdById === user.id;
      const values = {
        agent: change.agentName || t('ads_change_an_agent', 'An agent'),
        name: change.createdByName,
        interpolation: { escapeValue: false },
      };
      if (!change.createdByAgent) {
        return own
          ? t('ads_change_by_you', 'Asked by you')
          : change.createdByName
          ? t('ads_change_by_name', 'Asked by {{name}}', values)
          : t('ads_change_by_team', 'Asked by a team member');
      }
      return !change.createdById
        ? t('ads_change_by_agent_key', '{{agent}} through an API key', values)
        : own
        ? t('ads_change_by_agent_you', '{{agent}}, connected by you', values)
        : change.createdByName
        ? t(
            'ads_change_by_agent_name',
            '{{agent}}, connected by {{name}}',
            values
          )
        : t(
            'ads_change_by_agent_team',
            '{{agent}}, connected by a team member',
            values
          );
    },
    [user?.id]
  );
};

// The change as from → to: the budget with what it adds or takes, the
// switch, the name and the end date
export const useAdsChangeValues = () => {
  const t = useT();
  return useCallback((change: AdsChangeInterface) => {
    const { set, before } = change;
    if (!set || !before) {
      return '';
    }
    const words = { interpolation: { escapeValue: false } };
    const money = (value: number) =>
      formatAdsMoney(value, change.adAccount.currency);
    const diff = (from: number, to: number, daily: boolean) => {
      const delta = to - from;
      const percent = from ? Math.round((delta / from) * 100) : undefined;
      const sign = delta > 0 ? '+' : '−';
      return t(
        daily ? 'ads_change_from_to_day' : 'ads_change_from_to_total',
        daily
          ? '{{from}} → {{to}} a day ({{delta}}{{percent}})'
          : '{{from}} → {{to}} in total ({{delta}}{{percent}})',
        {
          from: money(from),
          to: money(to),
          delta: `${sign}${money(Math.abs(delta))}`,
          percent:
            percent === undefined ? '' : `, ${sign}${Math.abs(percent)}%`,
          interpolation: { escapeValue: false },
        }
      );
    };
    if (set.dailyBudget !== undefined && before.dailyBudget !== undefined) {
      return diff(before.dailyBudget, set.dailyBudget, true);
    }
    if (
      set.lifetimeBudget !== undefined &&
      before.lifetimeBudget !== undefined
    ) {
      return diff(before.lifetimeBudget, set.lifetimeBudget, false);
    }
    // the advertiser's own switch, not what is delivering
    if (
      (change.action === 'ACTIVATE' || change.action === 'PAUSE') &&
      before.status
    ) {
      const from = adsDeliveryOf({
        status: before.status as AdsEntityInterface['status'],
      }).switch;
      const on = t('ads_switch_on', 'On');
      const off = t('ads_switch_off', 'Off');
      return from
        ? t('ads_change_from_to', '{{from}} → {{to}}', {
            ...words,
            from: from === 'ON' ? on : off,
            to: change.action === 'ACTIVATE' ? on : off,
          })
        : '';
    }
    const date = (value?: string | null) =>
      value
        ? newDayjs(value).format('MMM D, YYYY h:mm A')
        : t('ads_no_end_date', 'No end date');
    return [
      set.name !== undefined
        ? t('ads_change_name_from_to', 'Name: "{{from}}" → "{{to}}"', {
            ...words,
            from: before.name || '—',
            to: set.name,
          })
        : '',
      set.endTime !== undefined
        ? t('ads_change_end_from_to', 'Ends: {{from}} → {{to}}', {
            ...words,
            from: date(before.stopTime),
            to: date(set.endTime),
          })
        : '',
      set.excludeLocations?.length
        ? t('ads_change_leaves_out', 'Leaves out {{locations}}', {
            ...words,
            locations: set.excludeLocations
              .map((location) => location.name)
              .join(', '),
          })
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }, []);
};

// What a change lets the ad account spend, in its currency. A budget
// change already says it in its from → to.
const useAdsChangeSpend = () => {
  const t = useT();
  return useCallback((change: AdsChangeInterface, fromTo: boolean) => {
    if (
      change.riskClass !== 'ADDS_SPEND' ||
      (change.action === 'SET_BUDGET' && fromTo)
    ) {
      return '';
    }
    const money = (value: number) =>
      formatAdsMoney(value, change.adAccount.currency);
    const spend = change.spend || {};
    // proposed before the spend was kept: the budget it had
    const daily =
      spend.daily ??
      (change.action === 'ACTIVATE' ? change.before?.dailyBudget : undefined);
    // turning on a campaign starts all its ad sets' lifetime budgets: their
    // sum, or the whole new budget of a raise
    const lifetime = Math.max(
      spend.addedLifetime || 0,
      spend.lifetime ??
        (change.action === 'ACTIVATE'
          ? change.before?.lifetimeBudget
          : undefined) ??
        0
    );
    return [
      spend.addedDaily
        ? t(
            'ads_spend_adds_day',
            "Adds {{amount}} a day to the ad account's daily budgets",
            { amount: money(spend.addedDaily) }
          )
        : daily
        ? t('ads_change_lets_spend_day', 'Lets it spend {{amount}} a day', {
            amount: money(daily),
          })
        : lifetime
        ? t(
            'ads_change_lets_spend_total',
            'Lets it spend {{amount}} in total',
            { amount: money(lifetime) }
          )
        : '',
      spend.increasePercent
        ? t('ads_spend_raise', 'a {{percent}}% raise', {
            percent: spend.increasePercent,
          })
        : '',
    ]
      .filter(Boolean)
      .join(', ');
  }, []);
};

// the kind of change in a word or two, for the filter and the groups
const useAdsChangeActions = (
  capabilities?: AdsCapabilitiesInterface
): Record<AdsChangeAction, string> => {
  const t = useT();
  return {
    PAUSE: t('ads_action_pause', 'Pause'),
    ACTIVATE: t('ads_action_activate', 'Turn on'),
    SET_BUDGET: t('ads_action_budget', 'Budget'),
    ARCHIVE:
      capabilities?.remove?.verb === 'delete'
        ? t('ads_action_delete', 'Delete')
        : t('ads_action_archive', 'Archive'),
    BOOST_POST: t('ads_action_boost', 'Promote a post'),
    CREATE_CAMPAIGN: t('ads_action_campaign', 'New campaign'),
    CREATE_AD: t('ads_action_ad', 'New ad'),
    DUPLICATE: t('ads_action_duplicate', 'Copy'),
    UPDATE: t('ads_action_update', 'Edit'),
    CREATE_AUDIENCE: t('ads_action_audience', 'New audience'),
  };
};

const chipClass =
  'text-[11px] font-[500] px-[6px] py-[1px] rounded-[4px] border border-newTableBorder text-textItemBlur';

// changes asked together are shown as one, where the first of them is
const adsChangeGroups = (changes: AdsChangeInterface[]) => {
  const groups: AdsChangeInterface[][] = [];
  const byId: Record<string, AdsChangeInterface[]> = {};
  for (const change of changes) {
    if (change.groupId && byId[change.groupId]) {
      byId[change.groupId].push(change);
      continue;
    }
    const group = [change];
    if (change.groupId) {
      byId[change.groupId] = group;
    }
    groups.push(group);
  }
  return groups;
};

// the warnings of a change (learning phase, the month's pace): in a box
// above the buttons when it waits for a decision
const AdsChangeWarnings: FC<{ warnings: string[]; waiting?: boolean }> = ({
  warnings,
  waiting,
}) => {
  const t = useT();
  if (!warnings.length) {
    return null;
  }
  return (
    <ul
      aria-label={t('ads_change_warnings', 'Worth knowing before approving')}
      className={clsx(
        'flex flex-col gap-[4px]',
        waiting
          ? 'p-[10px] rounded-[8px] border border-newTableBorder bg-newBgColorInner text-[13px]'
          : 'text-[12px] text-textItemBlur'
      )}
    >
      {warnings.map((warning) => (
        <li key={warning} className="flex items-start gap-[6px]">
          <AdsStatusIcon kind="warning" className="mt-[2px]" />
          <span className="break-words min-w-0">{warning}</span>
        </li>
      ))}
    </ul>
  );
};

// picks a waiting change to approve with others
const AdsChangeCheckbox: FC<{
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}> = ({ checked, label, onChange }) => (
  <label className="w-[24px] h-[24px] flex items-center justify-center shrink-0 cursor-pointer">
    <input
      type="checkbox"
      checked={checked}
      aria-label={label}
      onChange={(event) => onChange(event.target.checked)}
      className="w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
    />
  </label>
);

// what a status or budget change sets again (try again, propose again) or
// back (undo). "before" is the whole snapshot, status included, so the
// action says which part of it counts
const resend = (change: AdsChangeInterface, undo: boolean) => {
  const { set, before, target } = change;
  if (!target || !set) {
    return undefined;
  }
  if (change.action === 'ACTIVATE' || change.action === 'PAUSE') {
    const on = change.action === 'ACTIVATE' ? !undo : undo;
    return { status: on ? ('ACTIVE' as const) : ('PAUSED' as const) };
  }
  if (change.action !== 'SET_BUDGET' || target.level === 'AD') {
    return undefined;
  }
  const daily = set.dailyBudget !== undefined;
  const values = undo ? before : set;
  // undone, a daily budget set to start later is what it replaced
  const amount = daily
    ? values?.nextDailyBudget ?? values?.dailyBudget
    : values?.lifetimeBudget;
  return amount === undefined
    ? undefined
    : {
        budget: {
          type: daily ? ('DAILY' as const) : ('LIFETIME' as const),
          amount,
        },
      };
};

type AdsChangesView = 'all' | 'decide' | 'failed';

const AdsChangeItem: FC<{
  change: AdsChangeInterface;
  // a decision waiting: the whole card, with what it adds and the rule
  waiting?: boolean;
  network: string;
  levels: Record<AdsLevel, string>;
  capabilities?: AdsCapabilitiesInterface;
  hasLimit: boolean;
  highlighted: boolean;
  scrollRef?: React.Ref<HTMLDivElement>;
  busy: boolean;
  // picked to be approved with others
  selected: boolean;
  select: (ids: string[], selected: boolean) => void;
  // why approving it with others didn't work
  approveError?: string;
  decide: (
    change: AdsChangeInterface,
    decision: 'approve' | 'reject',
    note?: string
  ) => void;
  again: (
    change: AdsChangeInterface,
    kind: 'undo' | 'retry' | 'propose'
  ) => void;
}> = (props) => {
  const {
    change,
    waiting,
    network,
    levels,
    capabilities,
    hasLimit,
    highlighted,
    scrollRef,
    busy,
    selected,
    select,
    approveError,
    decide,
    again,
  } = props;
  const t = useT();
  const admin = useAdsAdmin();
  const user = useUser();
  const actor = useAdsActor();
  const valuesOf = useAdsChangeValues();
  const spendOf = useAdsChangeSpend();
  const statuses = useAdsChangeStatuses();
  const [details, setDetails] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');

  const own = !!user?.id && change.createdById === user.id;
  const values = valuesOf(change);
  const spend = spendOf(change, !!values);
  const now: AdsChangeValuesInterface | undefined = change.result?.now;
  const money = (value: number) =>
    formatAdsMoney(value, change.adAccount.currency);

  // "by you", "by Dana", or who it was when the name is gone
  const decidedBy = (id: string | undefined, name: string | undefined) =>
    !!id && id === user?.id
      ? t('ads_by_you', 'by you')
      : name
      ? t('ads_by_name', 'by {{name}}', {
          name,
          interpolation: { escapeValue: false },
        })
      : '';
  const approvedBy = change.approvedById
    ? decidedBy(change.approvedById, change.approvedByName) ||
      t('ads_by_admin', 'by an admin')
    : change.riskClass === 'ADDS_SPEND'
    ? t(
        'ads_approved_by_limit',
        'at once, within the spend limit agents may use'
      )
    : t('ads_approved_at_once', 'at once, it adds no spend');
  const closedBy =
    decidedBy(change.rejectedById, change.rejectedByName) ||
    (change.status === 'REJECTED'
      ? t('ads_by_admin', 'by an admin')
      : t('ads_by_asker', 'by whoever asked'));
  // someone else approved it, or an agent applied it within the limit
  const showApproval =
    !!change.approvedAt &&
    (change.approvedById
      ? change.approvedById !== change.createdById
      : change.createdByAgent && change.riskClass === 'ADDS_SPEND');

  // the next step of a finished status or budget change
  const next: { kind: 'undo' | 'retry' | 'propose'; label: string } | null =
    change.status === 'APPLIED' && resend(change, true)
      ? { kind: 'undo', label: t('ads_undo', 'Undo') }
      : change.status === 'FAILED' && resend(change, false)
      ? { kind: 'retry', label: t('try_again', 'Try again') }
      : ['DRIFTED', 'REJECTED', 'WITHDRAWN', 'EXPIRED'].includes(
          change.status
        ) && resend(change, false)
      ? { kind: 'propose', label: t('ads_propose_again', 'Propose again') }
      : null;
  const noUndo =
    change.status === 'APPLIED' && !next
      ? change.action === 'ARCHIVE'
        ? t('ads_cant_undo_remove', "Can't be undone on {{network}}", {
            network,
            interpolation: { escapeValue: false },
          })
        : ''
      : '';

  const risk =
    change.riskClass === 'ADDS_SPEND'
      ? t('ads_risk_adds', 'Adds spend')
      : change.riskClass === 'REDUCES_SPEND'
      ? t('ads_risk_reduces', 'Reduces spend')
      : change.riskClass === 'DESTRUCTIVE'
      ? capabilities?.remove?.verb === 'delete'
        ? t('ads_risk_deletes', 'Deletes')
        : t('ads_risk_archives', 'Archives')
      : t('ads_risk_none', 'No spend');

  // what the network has now, next to what was asked
  const drift =
    change.status === 'DRIFTED' && now && change.set
      ? change.set.dailyBudget !== undefined && now.dailyBudget !== undefined
        ? t(
            'ads_drift_budget_day',
            '{{network}} now has {{now}} a day, this asked for {{asked}}. Nothing was applied.',
            {
              network,
              now: money(now.dailyBudget),
              asked: money(change.set.dailyBudget),
              interpolation: { escapeValue: false },
            }
          )
        : change.set.lifetimeBudget !== undefined &&
          now.lifetimeBudget !== undefined
        ? t(
            'ads_drift_budget_total',
            '{{network}} now has {{now}} in total, this asked for {{asked}}. Nothing was applied.',
            {
              network,
              now: money(now.lifetimeBudget),
              asked: money(change.set.lifetimeBudget),
              interpolation: { escapeValue: false },
            }
          )
        : t(
            'ads_drift_other',
            'It was changed on {{network}} after this was asked. Nothing was applied.',
            { network, interpolation: { escapeValue: false } }
          )
      : '';

  const error =
    !!change.error &&
    (change.status === 'FAILED' ||
      (change.status === 'APPLIED' && !!change.error) ||
      (change.status === 'DRIFTED' && !drift))
      ? change.error
      : '';

  const canDecide = waiting && adsChangeOpen(change.status) && admin;
  const canWithdraw = waiting && adsChangeOpen(change.status) && own && !admin;

  const actions = (
    <div
      className={clsx(
        'flex items-center gap-[8px] shrink-0',
        waiting ? 'flex-wrap justify-end' : 'mobile:flex-wrap'
      )}
    >
      <button
        type="button"
        aria-expanded={details}
        onClick={() => setDetails(!details)}
        className="text-[12px] text-textItemBlur hover:text-newTextColor underline min-h-[24px]"
      >
        {t('ads_details', 'Details')}
      </button>
      {!!next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => again(change, next.kind)}
          className="text-[12px] text-btnPrimary hover:underline min-h-[24px] disabled:opacity-50"
        >
          {next.label}
        </button>
      )}
      {!!noUndo && (
        <span className="text-[12px] text-textItemBlur">{noUndo}</span>
      )}
      {canWithdraw && (
        <AutomationButton onClick={() => !busy && decide(change, 'reject')}>
          {t('ads_withdraw', 'Withdraw')}
        </AutomationButton>
      )}
      {canDecide && !rejecting && (
        <>
          <AutomationButton onClick={() => setRejecting(true)}>
            {t('ads_reject', 'Reject')}
          </AutomationButton>
          <Button
            loading={busy}
            className={adsButtonClass}
            onClick={() => decide(change, 'approve')}
          >
            {t('ads_approve_apply', 'Approve and apply')}
          </Button>
        </>
      )}
    </div>
  );

  return (
    <div
      ref={scrollRef}
      className={clsx(
        'flex flex-col gap-[8px] rounded-[12px] bg-newTableHeader border',
        waiting ? 'p-[16px]' : 'px-[16px] py-[12px]',
        highlighted ? 'border-newTextColor/60' : 'border-newTableBorder'
      )}
    >
      <div className="flex items-start gap-[12px] mobile:flex-col mobile:items-stretch">
        <div className="flex-1 min-w-0 flex flex-col gap-[4px]">
          <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
            {canDecide && (
              <AdsChangeCheckbox
                checked={selected}
                onChange={(checked) => select([change.id], checked)}
                label={t(
                  'ads_change_select',
                  'Approve with others: {{summary}}',
                  {
                    summary: change.summary,
                    interpolation: { escapeValue: false },
                  }
                )}
              />
            )}
            <AdsChangeStatusLabel status={change.status} />
            {waiting && <span className={chipClass}>{risk}</span>}
            {!!change.findingId && (
              <span className={chipClass}>
                {t('ads_change_from_check', 'From the account check')}
              </span>
            )}
            {!!change.undoOf && (
              <span className={chipClass}>
                {t('ads_change_undo_of', 'Undo of an earlier change')}
              </span>
            )}
            {waiting && !!change.expiresAt && (
              <span className="text-[12px] text-textItemBlur">
                {t('ads_expires', 'Expires {{date}}', {
                  date: newDayjs(change.expiresAt).format('MMM D'),
                })}
              </span>
            )}
          </div>
          <div className="text-[14px] break-words">{change.summary}</div>
          {!!values && (
            <div className="text-[13px] tabular-nums break-words">{values}</div>
          )}
          {!!spend && (
            <div
              className={clsx(
                'tabular-nums',
                waiting
                  ? 'text-[13px] font-[500]'
                  : 'text-[12px] text-textItemBlur'
              )}
            >
              {spend}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-[6px] gap-y-[2px] text-[12px] text-textItemBlur">
            {change.createdByAgent && (
              <span className="text-[11px] font-[600] px-[6px] py-[1px] rounded-[4px] bg-btnPrimary text-white">
                {t('ads_agent', 'Agent')}
              </span>
            )}
            <span>{actor(change)}</span>
            <span aria-hidden="true">·</span>
            <AdsTime date={change.createdAt} />
            {showApproval && !waiting && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {t('ads_change_decided', '{{status}} {{by}}', {
                    status: statuses.APPROVED,
                    by: approvedBy,
                    interpolation: { escapeValue: false },
                  })}
                </span>
              </>
            )}
          </div>
          {!!change.reason && (
            <div className="text-[13px] text-textItemBlur break-words">
              {t('ads_change_why', 'Why: "{{reason}}"', {
                reason: change.reason,
                interpolation: { escapeValue: false },
              })}
            </div>
          )}
          {waiting && change.riskClass === 'ADDS_SPEND' && (
            <div className="text-[12px] text-textItemBlur">
              {[
                hasLimit
                  ? t(
                      'ads_change_within_limit',
                      "Within this ad account's spend limit, checked again before it is applied."
                    )
                  : t(
                      'ads_change_no_limit',
                      'This ad account has no spend limit.'
                    ),
                t(
                  'ads_billed_directly',
                  '{{network}} bills the ad account directly. Postiz takes no fee.',
                  { network, interpolation: { escapeValue: false } }
                ),
              ].join(' ')}
            </div>
          )}
          {!waiting && <AdsChangeWarnings warnings={change.warnings || []} />}
          {!!drift && <div className="text-[13px] text-red-400">{drift}</div>}
          {!!error && (
            <div className="text-[12px] text-red-400 break-words">{error}</div>
          )}
          {(change.status === 'REJECTED' || change.status === 'WITHDRAWN') && (
            <div className="text-[13px] text-textItemBlur break-words">
              {change.status === 'REJECTED' && !!change.note
                ? t(
                    'ads_change_decided_note',
                    '{{status}} {{by}}: "{{note}}"',
                    {
                      status: statuses[change.status],
                      by: closedBy,
                      note: change.note,
                      interpolation: { escapeValue: false },
                    }
                  )
                : t('ads_change_decided', '{{status}} {{by}}', {
                    status: statuses[change.status],
                    by: closedBy,
                    interpolation: { escapeValue: false },
                  })}
            </div>
          )}
          {change.status === 'EXPIRED' && (
            <div className="text-[13px] text-textItemBlur">
              {t('ads_expired_reason', 'Nobody approved it within 14 days')}
            </div>
          )}
          {!!change.result?.recovered && (
            <div className="text-[12px] text-textItemBlur">
              {t(
                'ads_change_recovered',
                'Found on the ad network after its answer was lost'
              )}
            </div>
          )}
          {!waiting && <AdsChangeImpact change={change} />}
        </div>

        {!waiting && actions}
      </div>

      {waiting && (
        <AdsChangeWarnings warnings={change.warnings || []} waiting={true} />
      )}
      {waiting && !!approveError && (
        <div className="text-[13px] text-red-400 break-words">
          {t('ads_change_not_approved', 'Not approved: {{message}}', {
            message: approveError,
            interpolation: { escapeValue: false },
          })}
        </div>
      )}
      {waiting && actions}

      {canDecide && rejecting && (
        <div className="flex flex-col gap-[8px] pt-[8px] border-t border-newTableBorder">
          <label
            htmlFor={`reject-${change.id}`}
            className="text-[13px] font-[500]"
          >
            {t('ads_reject_note_label', 'Note for whoever asked (optional)')}
          </label>
          <div className="flex flex-wrap gap-[6px]">
            {[
              t('ads_reject_reason_spend', 'Too much spend'),
              t('ads_reject_reason_target', 'Wrong target'),
              t('ads_reject_reason_later', 'Not now'),
            ].map((reason) => (
              <button
                type="button"
                key={reason}
                aria-pressed={note === reason}
                onClick={() => setNote(reason)}
                className={clsx(
                  'h-[28px] px-[10px] rounded-[6px] text-[12px] border',
                  note === reason
                    ? 'border-newTextColor/60 bg-boxFocused text-textItemFocused'
                    : 'border-newTableBorder text-textItemBlur hover:text-newTextColor'
                )}
              >
                {reason}
              </button>
            ))}
          </div>
          <textarea
            id={`reject-${change.id}`}
            value={note}
            maxLength={500}
            rows={2}
            onChange={(event) => setNote(event.target.value)}
            className="w-full rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] py-[8px] text-[14px] outline-none focus:border-newTextColor/60"
          />
          <div className="flex justify-end gap-[8px]">
            <AutomationButton
              onClick={() => {
                setRejecting(false);
                setNote('');
              }}
            >
              {t('cancel', 'Cancel')}
            </AutomationButton>
            <Button
              loading={busy}
              className={adsButtonClass}
              onClick={() => decide(change, 'reject', note)}
            >
              {t('ads_reject', 'Reject')}
            </Button>
          </div>
        </div>
      )}

      {details && (
        <ol className="flex flex-col gap-[6px] pt-[8px] border-t border-newTableBorder text-[12px] text-textItemBlur">
          <li className="flex flex-wrap gap-x-[6px]">
            <span className="font-[500] text-newTextColor">
              {t('ads_timeline_asked', 'Asked')}
            </span>
            <span>{actor(change)}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={change.createdAt}>
              {newDayjs(change.createdAt).format('MMM D, YYYY h:mm:ss A')}
            </time>
          </li>
          {!!change.target && (
            <li className="flex flex-wrap gap-x-[6px]">
              <span className="font-[500] text-newTextColor">
                {levels[change.target.level]}
              </span>
              <span className="break-all">
                {change.target.entityName || change.target.entityId}
              </span>
            </li>
          )}
          {!!change.approvedAt && (
            <li className="flex flex-wrap gap-x-[6px]">
              <span className="font-[500] text-newTextColor">
                {t('ads_change_status_approved', 'Approved')}
              </span>
              <span>{approvedBy}</span>
              <span aria-hidden="true">·</span>
              <time dateTime={change.approvedAt}>
                {newDayjs(change.approvedAt).format('MMM D, YYYY h:mm:ss A')}
              </time>
            </li>
          )}
          {['REJECTED', 'WITHDRAWN', 'EXPIRED', 'FAILED', 'DRIFTED'].includes(
            change.status
          ) && (
            <li className="flex flex-wrap gap-x-[6px]">
              <span className="font-[500] text-newTextColor">
                {statuses[change.status]}
              </span>
              {(change.status === 'REJECTED' ||
                change.status === 'WITHDRAWN') && <span>{closedBy}</span>}
              {change.status === 'EXPIRED' && (
                <span>
                  {t('ads_expired_reason', 'Nobody approved it within 14 days')}
                </span>
              )}
              <span aria-hidden="true">·</span>
              <time dateTime={change.updatedAt}>
                {newDayjs(change.updatedAt).format('MMM D, YYYY h:mm:ss A')}
              </time>
            </li>
          )}
          {!!change.appliedAt && (
            <li className="flex flex-wrap gap-x-[6px]">
              <span className="font-[500] text-newTextColor">
                {t('ads_change_status_applied', 'Applied')}
              </span>
              <span>
                {t('ads_applied_on', 'on {{network}}', {
                  network,
                  interpolation: { escapeValue: false },
                })}
              </span>
              <span aria-hidden="true">·</span>
              <time dateTime={change.appliedAt}>
                {newDayjs(change.appliedAt).format('MMM D, YYYY h:mm:ss A')}
              </time>
            </li>
          )}
          {next?.kind === 'undo' && (
            <li>
              {t(
                'ads_undo_note',
                "Undo changes the setting back. It doesn't refund what was already spent."
              )}
            </li>
          )}
        </ol>
      )}
    </div>
  );
};

// Changes asked together (a batch, pause everything) on one card: what they
// are, what they add and the warnings, approved together; opened to see
// each one
const AdsChangeGroup: FC<{
  changes: AdsChangeInterface[];
  waiting?: boolean;
  actions: Record<AdsChangeAction, string>;
  // opened at first: one of them is the one to show
  expanded: boolean;
  busy: boolean;
  selected: Set<string>;
  select: (ids: string[], selected: boolean) => void;
  approve: (changes: AdsChangeInterface[]) => void;
  approveErrors: Record<string, string>;
  children: (change: AdsChangeInterface) => ReactNode;
}> = (props) => {
  const {
    changes,
    waiting,
    actions,
    busy,
    selected,
    select,
    approve,
    approveErrors,
    children,
  } = props;
  const t = useT();
  const admin = useAdsAdmin();
  const actor = useAdsActor();
  const [open, setOpen] = useState(props.expanded);

  const first = changes[0];
  const words = { interpolation: { escapeValue: false } };
  const waitingOnes = waiting ? changes.filter(adsChangeWaiting) : [];
  const decisions = admin ? waitingOnes : [];
  const counts = changes.reduce(
    (all, change) => ({
      ...all,
      [change.status]: (all[change.status] || 0) + 1,
    }),
    {} as Partial<Record<AdsChangeStatus, number>>
  );
  const names = [
    ...new Set(
      changes
        .map((change) => change.target?.entityName)
        .filter((name): name is string => !!name)
    ),
  ];
  const added = waitingOnes.reduce(
    (sum, change) => sum + (change.spend?.addedDaily || 0),
    0
  );
  const addedTotal = waitingOnes.reduce(
    (sum, change) => sum + (change.spend?.addedLifetime || 0),
    0
  );
  const warnings = [
    ...new Set(waitingOnes.flatMap((change) => change.warnings || [])),
  ];
  // the ones still waiting that the last approval left out
  const notApproved = waitingOnes.filter((change) => approveErrors[change.id]);

  return (
    <div
      className={clsx(
        'flex flex-col gap-[8px] rounded-[12px] bg-newTableHeader border border-newTableBorder',
        waiting ? 'p-[16px]' : 'px-[16px] py-[12px]'
      )}
    >
      <div className="flex flex-wrap items-center gap-x-[12px] gap-y-[4px]">
        {!!decisions.length && (
          <AdsChangeCheckbox
            checked={decisions.every((change) => selected.has(change.id))}
            onChange={(checked) =>
              select(
                decisions.map((change) => change.id),
                checked
              )
            }
            label={t('ads_group_select', 'Approve all {{count}} with others', {
              count: decisions.length,
            })}
          />
        )}
        {(Object.keys(counts) as AdsChangeStatus[]).map((status) => (
          <span key={status} className="inline-flex items-center gap-[4px]">
            <AdsChangeStatusLabel status={status} />
            <span className="text-[12px] text-textItemBlur tabular-nums">
              ({counts[status]})
            </span>
          </span>
        ))}
      </div>
      <div className="text-[14px] break-words">
        {changes.every((change) => change.action === first.action)
          ? t(
              'ads_group_title_action',
              '{{action}}: {{count}} changes asked together',
              { ...words, action: actions[first.action], count: changes.length }
            )
          : t('ads_group_title', '{{count}} changes asked together', {
              count: changes.length,
            })}
      </div>
      {!!names.length && (
        <div className="text-[13px] text-textItemBlur break-words">
          {names.length > 3
            ? t('ads_group_names_more', '{{names}} and {{count}} more', {
                ...words,
                names: names.slice(0, 3).join(', '),
                count: names.length - 3,
              })
            : names.join(', ')}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-[6px] gap-y-[2px] text-[12px] text-textItemBlur">
        {first.createdByAgent && (
          <span className="text-[11px] font-[600] px-[6px] py-[1px] rounded-[4px] bg-btnPrimary text-white">
            {t('ads_agent', 'Agent')}
          </span>
        )}
        <span>{actor(first)}</span>
        <span aria-hidden="true">·</span>
        <AdsTime date={first.createdAt} />
      </div>
      {!!first.reason && (
        <div className="text-[13px] text-textItemBlur break-words">
          {t('ads_change_why', 'Why: "{{reason}}"', {
            ...words,
            reason: first.reason,
          })}
        </div>
      )}
      {added > 0 && (
        <div className="text-[13px] font-[500] tabular-nums">
          {t(
            'ads_group_adds_day',
            "Together they add {{amount}} a day to the ad account's daily budgets",
            { amount: formatAdsMoney(added, first.adAccount.currency) }
          )}
        </div>
      )}
      {addedTotal > 0 && (
        <div className="text-[13px] font-[500] tabular-nums">
          {t(
            'ads_group_adds_total',
            "Together they add {{amount}} to the ad account's budgets in total",
            { amount: formatAdsMoney(addedTotal, first.adAccount.currency) }
          )}
        </div>
      )}
      <AdsChangeWarnings warnings={warnings} waiting={waiting} />
      {!open && !!notApproved.length && (
        <ul className="flex flex-col gap-[2px] text-[13px] text-red-400">
          {notApproved.map((change) => (
            <li key={change.id} className="break-words">
              {t(
                'ads_group_not_approved',
                '"{{name}}" was not approved: {{message}}',
                {
                  ...words,
                  name: change.target?.entityName || change.summary,
                  message: approveErrors[change.id],
                }
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-end gap-[8px]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="text-[12px] text-textItemBlur hover:text-newTextColor underline min-h-[24px]"
        >
          {open
            ? t('ads_group_hide', 'Hide the {{count}} changes', {
                count: changes.length,
              })
            : t('ads_group_show', 'Show the {{count}} changes', {
                count: changes.length,
              })}
        </button>
        {!!decisions.length && (
          <Button
            loading={busy}
            className={adsButtonClass}
            onClick={() => approve(decisions)}
          >
            {t('ads_group_approve_all', 'Approve all ({{count}})', {
              count: decisions.length,
            })}
          </Button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-[8px] ps-[12px] border-s-2 border-newTableBorder">
          {changes.map((change) => children(change))}
        </div>
      )}
    </div>
  );
};

// What was asked on the ad account: the decisions waiting on top, then what
// is being applied, then everything else by day
export const AdsChanges: FC<{
  account: AdAccountInterface;
  network: string;
  levels: Record<AdsLevel, string>;
  capabilities?: AdsCapabilitiesInterface;
  // the changes still on their way, all of them
  open: AdsChangeInterface[];
  // the newest ones
  recent: AdsChangeInterface[];
  isLoading: boolean;
  // more than the loaded ones may exist
  more: boolean;
  loadMore: () => void;
  highlight?: string;
  // only the changes of one campaign, ad set or ad
  focus?: { entityId: string; name: string };
  clearFocus: () => void;
  reload: () => void;
}> = (props) => {
  const {
    account,
    network,
    levels,
    capabilities,
    open,
    recent,
    isLoading,
    more,
    loadMore,
    highlight,
    focus,
    clearFocus,
    reload,
  } = props;
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const admin = useAdsAdmin();
  const spendLimit = useAdsSpendLimit(account.id);
  const entityChange = useAdsEntityChange(account, network, capabilities);
  const actions = useAdsChangeActions(capabilities);
  const [view, setView] = useState<AdsChangesView>('all');
  const [askedBy, setAskedBy] = useState<'all' | 'agent' | 'person'>('all');
  const [changeType, setChangeType] = useState<'all' | AdsChangeAction>('all');
  const [busy, setBusy] = useState('');
  // the waiting changes picked to be approved together, and why the ones
  // that were not approved last time weren't
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [approveErrors, setApproveErrors] = useState<Record<string, string>>(
    {}
  );
  const highlighted = useRef<HTMLDivElement>(null);

  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: 'center' });
  }, [highlight, isLoading]);

  // the kinds of change there are to filter by
  const kinds = [
    ...new Set([...open, ...recent].map((change) => change.action)),
  ];
  const filtered = askedBy !== 'all' || changeType !== 'all';
  const matches = (change: AdsChangeInterface) =>
    (!focus || change.target?.entityId === focus.entityId) &&
    (askedBy === 'all' || change.createdByAgent === (askedBy === 'agent')) &&
    (changeType === 'all' || change.action === changeType);
  const openIds = new Set(open.map((change) => change.id));
  // the oldest first: it expires first
  const waiting = open
    .filter((change) => adsChangeWaiting(change) && matches(change))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const moving = open.filter(
    (change) => !adsChangeWaiting(change) && matches(change)
  );
  const history = recent.filter(
    (change) =>
      !openIds.has(change.id) &&
      !adsChangeOpen(change.status) &&
      matches(change)
  );
  const failed = history.filter(
    (change) => change.status === 'FAILED' || change.status === 'DRIFTED'
  );

  const decide = useCallback(
    async (
      change: AdsChangeInterface,
      decision: 'approve' | 'reject',
      note?: string
    ) => {
      // the card says what it costs; only what can't come back asks again
      if (
        decision === 'approve' &&
        change.riskClass === 'DESTRUCTIVE' &&
        !(await deleteDialog(
          t(
            'ads_approve_destructive',
            '{{summary}}. This can not be undone on the ad network.',
            {
              summary: change.summary,
              interpolation: { escapeValue: false },
            }
          ),
          t('ads_approve_apply', 'Approve and apply'),
          t('ads_approve_title', 'Approve this change?'),
          t('cancel', 'Cancel'),
          true
        ))
      ) {
        return;
      }

      setBusy(change.id);
      let response: Response | undefined;
      try {
        response = await fetch(`/ads/changes/${change.id}/${decision}`, {
          method: 'POST',
          ...(decision === 'reject'
            ? {
                body: JSON.stringify(note?.trim() ? { note: note.trim() } : {}),
              }
            : {}),
        });
      } catch (err) {
        // the connection was lost: nothing is known, the list says
      } finally {
        setBusy('');
      }
      if (!response?.ok) {
        const body = await response?.json().catch(() => ({}));
        toaster.show(
          response
            ? adsErrorMessage(
                body,
                t('ads_change_failed', 'The change could not be sent')
              )
            : t(
                'ads_change_not_reached',
                'The change could not be sent: check the connection and try again'
              ),
          'warning'
        );
      } else {
        toaster.show(
          decision === 'approve'
            ? t('ads_change_approved', 'Approved, sending it to the ad network')
            : t('ads_change_rejected', 'Done'),
          'success'
        );
      }
      reload();
    },
    [reload]
  );

  // undo, try again or propose again: always a new change, with the rules
  // of any other
  const again = useCallback(
    async (change: AdsChangeInterface, kind: 'undo' | 'retry' | 'propose') => {
      const target = change.target;
      const send = resend(change, kind === 'undo');
      if (!target || !send) {
        return;
      }
      // an admin's budget change is applied when it is sent: the amount is
      // asked about first, like turning something on
      if (
        admin &&
        'budget' in send &&
        !(await deleteDialog(
          [
            t(
              'ads_confirm_budget',
              'Set the budget of the {{level}} "{{name}}" to {{amount}}?',
              {
                level: levels[target.level].toLowerCase(),
                name: target.entityName || target.entityId,
                amount:
                  send.budget.type === 'DAILY'
                    ? t('ads_amount_a_day', '{{amount}} a day', {
                        amount: formatAdsMoney(
                          send.budget.amount,
                          account.currency
                        ),
                      })
                    : t('ads_amount_in_total', '{{amount}} in total', {
                        amount: formatAdsMoney(
                          send.budget.amount,
                          account.currency
                        ),
                      }),
                interpolation: { escapeValue: false },
              }
            ),
            t(
              'ads_billed_directly',
              '{{network}} bills the ad account directly. Postiz takes no fee.',
              { network, interpolation: { escapeValue: false } }
            ),
          ].join(' '),
          t('ads_save_budget', 'Save budget'),
          t('ads_confirm_budget_title', 'Change the budget?'),
          t('cancel', 'Cancel')
        ))
      ) {
        return;
      }
      setBusy(change.id);
      const sent = await entityChange({
        level: target.level,
        entityId: target.entityId,
        name: target.entityName || target.entityId,
        levelName: levels[target.level].toLowerCase(),
        ...send,
        spend:
          'status' in send && send.status === 'ACTIVE' && change.before
            ? change.before.dailyBudget
              ? { type: 'DAILY', amount: change.before.dailyBudget }
              : change.before.lifetimeBudget
              ? { type: 'LIFETIME', amount: change.before.lifetimeBudget }
              : undefined
            : undefined,
        ...(kind === 'undo' ? { undoOf: change.id } : {}),
      });
      setBusy('');
      if (sent) {
        reload();
      }
    },
    [entityChange, levels, reload, admin, account.currency, network]
  );

  const select = useCallback((ids: string[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  }, []);

  // Several approved at once, after one question with what they add
  // together; each one is approved on its own, and one that can't be says
  // why on its card
  const approveMany = useCallback(
    async (changes: AdsChangeInterface[]) => {
      if (!changes.length) {
        return;
      }
      const added = changes.reduce(
        (sum, change) => sum + (change.spend?.addedDaily || 0),
        0
      );
      const addedTotal = changes.reduce(
        (sum, change) => sum + (change.spend?.addedLifetime || 0),
        0
      );
      const destructive = changes.filter(
        (change) => change.riskClass === 'DESTRUCTIVE'
      ).length;
      if (
        !(await deleteDialog(
          [
            t('ads_approve_many_body', 'Approve and apply {{count}} changes?', {
              count: changes.length,
            }),
            added
              ? t(
                  'ads_approve_many_adds',
                  "Together they add {{amount}} a day to the ad account's daily budgets.",
                  { amount: formatAdsMoney(added, account.currency) }
                )
              : '',
            addedTotal
              ? t(
                  'ads_approve_many_adds_total',
                  "Together they add {{amount}} to the ad account's budgets in total.",
                  { amount: formatAdsMoney(addedTotal, account.currency) }
                )
              : '',
            destructive
              ? t(
                  'ads_approve_many_destructive',
                  '{{count}} of them can not be undone on the ad network.',
                  { count: destructive }
                )
              : '',
            added || addedTotal
              ? t(
                  'ads_billed_directly',
                  '{{network}} bills the ad account directly. Postiz takes no fee.',
                  { network, interpolation: { escapeValue: false } }
                )
              : '',
          ]
            .filter(Boolean)
            .join(' '),
          t('ads_approve_many_button', 'Approve {{count}}', {
            count: changes.length,
          }),
          t('ads_approve_many_title', 'Approve these changes?'),
          t('cancel', 'Cancel'),
          !!destructive
        ))
      ) {
        return;
      }

      setBusy('many');
      const errors: Record<string, string> = {};
      let approved = 0;
      // the server takes up to 100 at once
      for (let index = 0; index < changes.length; index += 100) {
        const ids = changes
          .slice(index, index + 100)
          .map((change) => change.id);
        const response = await fetch('/ads/changes/approve', {
          method: 'POST',
          body: JSON.stringify({ ids }),
        }).catch(() => undefined);
        const body = await response?.json().catch(() => ({}));
        if (!response?.ok) {
          const message = response
            ? adsErrorMessage(
                body,
                t('ads_change_failed', 'The change could not be sent')
              )
            : t(
                'ads_change_not_reached',
                'The change could not be sent: check the connection and try again'
              );
          ids.forEach((id) => (errors[id] = message));
          continue;
        }
        approved += (body.approved || []).length;
        for (const error of (body.errors || []) as Array<{
          id: string;
          message: string;
        }>) {
          errors[error.id] = error.message;
        }
      }
      setBusy('');
      setApproveErrors(errors);
      setSelected(new Set());

      const notApproved = Object.keys(errors).length;
      toaster.show(
        notApproved
          ? t(
              'ads_approve_many_partly',
              'Approved {{approved}}, {{count}} could not be approved',
              { approved, count: notApproved }
            )
          : t(
              'ads_approve_many_done',
              'Approved {{count}}, sending them to the ad network',
              { count: approved }
            ),
        notApproved ? 'warning' : 'success'
      );
      reload();
    },
    [account.currency, network, reload]
  );

  if (isLoading) {
    return (
      <div className="flex justify-center py-[24px]">
        <LoadingComponent />
      </div>
    );
  }

  const item = (change: AdsChangeInterface, isWaiting?: boolean) => (
    <AdsChangeItem
      key={change.id}
      change={change}
      waiting={isWaiting}
      network={network}
      levels={levels}
      capabilities={capabilities}
      hasLimit={!!spendLimit.data?.limit}
      highlighted={change.id === highlight}
      scrollRef={change.id === highlight ? highlighted : undefined}
      busy={busy === change.id || busy === 'many'}
      selected={selected.has(change.id)}
      select={select}
      approveError={approveErrors[change.id]}
      decide={decide}
      again={again}
    />
  );

  // the changes of a section, the ones asked together on one card
  const list = (changes: AdsChangeInterface[], isWaiting?: boolean) =>
    adsChangeGroups(changes).map((group) =>
      group.length === 1 ? (
        item(group[0], isWaiting)
      ) : (
        <AdsChangeGroup
          key={`group-${group[0].id}`}
          changes={group}
          waiting={isWaiting}
          actions={actions}
          expanded={group.some((change) => change.id === highlight)}
          busy={busy === 'many'}
          selected={selected}
          select={select}
          approve={approveMany}
          approveErrors={approveErrors}
        >
          {(change) => item(change, isWaiting)}
        </AdsChangeGroup>
      )
    );
  const chosen = admin
    ? waiting.filter((change) => selected.has(change.id))
    : [];

  // the history by the day it was asked
  const shown = view === 'failed' ? failed : view === 'decide' ? [] : history;
  const days: Array<{ day: string; changes: AdsChangeInterface[] }> = [];
  for (const change of shown) {
    const date = newDayjs(change.createdAt);
    const today = newDayjs();
    const day = date.isSame(today, 'day')
      ? t('today', 'Today')
      : date.isSame(today.subtract(1, 'day'), 'day')
      ? t('yesterday', 'Yesterday')
      : date.format('MMMM D, YYYY');
    const last = days[days.length - 1];
    if (last?.day === day) {
      last.changes.push(change);
    } else {
      days.push({ day, changes: [change] });
    }
  }

  const heading =
    'text-[12px] font-[600] uppercase tracking-[0.04em] text-textItemBlur';
  const nothing = !open.length && !recent.length;

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[13px] text-textItemBlur">
        {[
          t(
            'ads_changes_rule',
            'Changes that add spend wait for an admin. Pausing and lowering a budget apply right away.'
          ),
          spendLimit.data?.limit?.agentApply
            ? t(
                'ads_changes_rule_agents',
                "Agents can apply changes within this account's spend limit."
              )
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
      </div>

      {!nothing && (
        <div className="flex items-center gap-[8px] flex-wrap">
          <AdsSegments
            value={view}
            onChange={setView}
            options={[
              { value: 'all', label: t('ads_changes_all', 'All') },
              {
                value: 'decide',
                label: t('ads_changes_decide', 'Needs a decision ({{count}})', {
                  count: waiting.length,
                }),
              },
              {
                value: 'failed',
                label: t('ads_changes_failed', 'Failed ({{count}})', {
                  count: failed.length,
                }),
              },
            ]}
          />
          {!!focus && (
            <button
              type="button"
              onClick={clearFocus}
              aria-label={t('ads_changes_clear_focus', 'Show all changes')}
              className="h-[32px] px-[10px] inline-flex items-center gap-[6px] rounded-[8px] border border-newTableBorder text-[13px] hover:border-newTextColor/60"
            >
              {t('ads_changes_focus', 'Changes to "{{name}}"', {
                name: focus.name,
                interpolation: { escapeValue: false },
              })}
              <span aria-hidden="true">×</span>
            </button>
          )}
          <select
            value={askedBy}
            onChange={(event) =>
              setAskedBy(event.target.value as 'all' | 'agent' | 'person')
            }
            aria-label={t('ads_changes_filter_actor', 'Who asked')}
            className="h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px] text-[13px] outline-none focus:border-newTextColor/60"
          >
            <option value="all">{t('ads_changes_anyone', 'Anyone')}</option>
            <option value="person">{t('ads_changes_people', 'People')}</option>
            <option value="agent">{t('ads_changes_agents', 'Agents')}</option>
          </select>
          <select
            value={changeType}
            onChange={(event) =>
              setChangeType(event.target.value as 'all' | AdsChangeAction)
            }
            aria-label={t('ads_changes_filter_action', 'Type of change')}
            className="h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px] text-[13px] outline-none focus:border-newTextColor/60"
          >
            <option value="all">
              {t('ads_changes_all_types', 'All types')}
            </option>
            {kinds.map((value) => (
              <option key={value} value={value}>
                {actions[value]}
              </option>
            ))}
          </select>
        </div>
      )}

      {nothing ? (
        <div className="text-[14px] text-textItemBlur py-[16px]">
          {t(
            'ads_no_changes',
            'Changes you, your team or your agents make to these ads appear here.'
          )}
        </div>
      ) : (
        <>
          {view !== 'failed' && (
            <section className="flex flex-col gap-[8px]">
              <div className="flex flex-wrap items-center justify-between gap-[8px]">
                <h3 className={heading}>
                  {admin
                    ? t('ads_changes_waiting_you', 'Waiting for you')
                    : t('ads_changes_waiting_admin', 'Waiting for an admin')}
                </h3>
                {admin && waiting.length > 1 && (
                  <div className="flex flex-wrap items-center gap-[8px]">
                    {!!chosen.length && (
                      <Button
                        loading={busy === 'many'}
                        className={adsButtonClass}
                        onClick={() => approveMany(chosen)}
                      >
                        {t(
                          'ads_approve_selected',
                          'Approve selected ({{count}})',
                          { count: chosen.length }
                        )}
                      </Button>
                    )}
                    <AutomationButton
                      onClick={() => busy !== 'many' && approveMany(waiting)}
                    >
                      {t(
                        'ads_approve_all_waiting',
                        'Approve all waiting ({{count}})',
                        { count: waiting.length }
                      )}
                    </AutomationButton>
                  </div>
                )}
              </div>
              {waiting.length ? (
                list(waiting, true)
              ) : (
                <div className="text-[13px] text-textItemBlur">
                  {t(
                    'ads_changes_nothing_waiting',
                    'Nothing is waiting for a decision.'
                  )}
                </div>
              )}
            </section>
          )}

          {view === 'all' && !!moving.length && (
            <section className="flex flex-col gap-[8px]">
              <h3 className={heading}>
                {t('ads_changes_in_progress', 'In progress')}
              </h3>
              {list(moving)}
            </section>
          )}

          {days.map(({ day, changes }) => (
            <section key={day} className="flex flex-col gap-[8px]">
              <h3 className={heading}>{day}</h3>
              {list(changes)}
            </section>
          ))}
          {view === 'failed' && !failed.length && (
            <div className="text-[13px] text-textItemBlur">
              {t('ads_changes_none_failed', 'Nothing failed.')}
            </div>
          )}
          {view === 'all' && filtered && !moving.length && !days.length && (
            <div className="text-[13px] text-textItemBlur">
              {t('ads_changes_none_match', 'No changes match these filters.')}
            </div>
          )}

          {view !== 'decide' &&
            (more ? (
              <div>
                <AutomationButton onClick={loadMore}>
                  {t('ads_changes_more', 'Show earlier changes')}
                </AutomationButton>
              </div>
            ) : (
              !!history.length && (
                <div className="text-[12px] text-textItemBlur">
                  {t('ads_changes_no_more', 'No earlier changes')}
                </div>
              )
            ))}
        </>
      )}
    </div>
  );
};
