'use client';

import { FC, useCallback, useEffect, useRef, useState } from 'react';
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
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdAccountInterface,
  AdsCapabilitiesInterface,
  AdsChangeInterface,
  AdsChangeStatus,
  AdsChangeValuesInterface,
  AdsLevel,
  adsChangeOpen,
  adsChangeWaiting,
  formatAdsMoney,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

export const useAdsAdmin = () => {
  const user = useUser();
  return user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
};

// Every change to the ads is sent as a proposal: what happens next depends
// on what it does to the spend and who sent it
export const useSendAdsChange = () => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();

  return useCallback(
    async (
      adAccountId: string,
      kind: 'status' | 'budget' | 'boost' | 'campaign' | 'ad',
      body: Record<string, unknown>,
      // shows the refusal itself (next to the form) instead of a toast
      onError?: (message: string) => void
    ): Promise<AdsChangeInterface | null> => {
      const response = await fetch(
        `/ads/accounts/${adAccountId}/changes/${kind}`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      const change = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          typeof change?.message === 'string'
            ? change.message
            : t('ads_change_failed', 'The change could not be sent');
        if (onError) {
          onError(message);
        } else {
          toaster.show(message, 'warning');
        }
        return null;
      }

      toaster.show(
        change.status === 'PROPOSED'
          ? t(
              'ads_change_waiting_approval',
              'Sent for approval, an admin approves it in Changes'
            )
          : change.status === 'WAITING_FOR_POST'
          ? t(
              'ads_change_waiting_post',
              'It is applied once the post is published'
            )
          : t('ads_change_applying', 'Sending it to the ad network…'),
        'success'
      );
      return change;
    },
    []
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
              amount: Math.round(change.budget.amount * 100) / 100,
              ...(change.undoOf ? { undoOf: change.undoOf } : {}),
            }
          : {
              level: change.level,
              entityId: change.entityId,
              status: change.status,
              ...(change.undoOf ? { undoOf: change.undoOf } : {}),
            }
      );
    },
    [admin, account.id, account.currency, network, capabilities]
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

// "Claude (agent), connected by you", "you" or "a team member"
export const useAdsActor = () => {
  const t = useT();
  const user = useUser();
  return useCallback(
    (change: AdsChangeInterface) => {
      const own = !!user?.id && change.createdById === user.id;
      if (!change.createdByAgent) {
        return own
          ? t('ads_change_by_you', 'Asked by you')
          : t('ads_change_by_team', 'Asked by a team member');
      }
      const agent = change.agentName || t('ads_change_an_agent', 'An agent');
      return !change.createdById
        ? t('ads_change_by_agent_key', '{{agent}} through an API key', {
            agent,
            interpolation: { escapeValue: false },
          })
        : own
        ? t('ads_change_by_agent_you', '{{agent}}, connected by you', {
            agent,
            interpolation: { escapeValue: false },
          })
        : t(
            'ads_change_by_agent_team',
            '{{agent}}, connected by a team member',
            { agent, interpolation: { escapeValue: false } }
          );
    },
    [user?.id]
  );
};

// The change as from → to, with what it adds or takes from the spend
export const useAdsChangeValues = () => {
  const t = useT();
  return useCallback((change: AdsChangeInterface) => {
    const { set, before } = change;
    if (!set || !before) {
      return '';
    }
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
    if (set.status === 'ACTIVE' && before.dailyBudget) {
      return t('ads_change_lets_spend_day', 'Lets it spend {{amount}} a day', {
        amount: money(before.dailyBudget),
      });
    }
    if (set.status === 'ACTIVE' && before.lifetimeBudget) {
      return t(
        'ads_change_lets_spend_total',
        'Lets it spend {{amount}} in total',
        { amount: money(before.lifetimeBudget) }
      );
    }
    return '';
  }, []);
};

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
  const amount = daily ? values?.dailyBudget : values?.lifetimeBudget;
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
    decide,
    again,
  } = props;
  const t = useT();
  const admin = useAdsAdmin();
  const user = useUser();
  const actor = useAdsActor();
  const valuesOf = useAdsChangeValues();
  const statuses = useAdsChangeStatuses();
  const [details, setDetails] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');

  const own = !!user?.id && change.createdById === user.id;
  const values = valuesOf(change);
  const result = (() => {
    try {
      return JSON.parse(change.result || '{}');
    } catch {
      return {};
    }
  })();
  const now: AdsChangeValuesInterface | undefined = result.now;
  const money = (value: number) =>
    formatAdsMoney(value, change.adAccount.currency);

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
            <AdsChangeStatusLabel status={change.status} />
            {waiting && (
              <span className="text-[11px] font-[500] px-[6px] py-[1px] rounded-[4px] border border-newTableBorder text-textItemBlur">
                {risk}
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
          {!!values && <div className="text-[13px] tabular-nums">{values}</div>}
          <div className="flex flex-wrap items-center gap-x-[6px] gap-y-[2px] text-[12px] text-textItemBlur">
            {change.createdByAgent && (
              <span className="text-[11px] font-[600] px-[6px] py-[1px] rounded-[4px] bg-btnPrimary text-white">
                {t('ads_agent', 'Agent')}
              </span>
            )}
            <span>{actor(change)}</span>
            <span aria-hidden="true">·</span>
            <AdsTime date={change.createdAt} />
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
          {!!drift && <div className="text-[13px] text-red-400">{drift}</div>}
          {!!error && (
            <div className="text-[12px] text-red-400 break-words">{error}</div>
          )}
          {change.status === 'REJECTED' && !!change.note && (
            <div className="text-[13px] text-textItemBlur break-words">
              {t('ads_change_reject_note', 'Note: "{{note}}"', {
                note: change.note,
                interpolation: { escapeValue: false },
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-[8px] shrink-0 mobile:flex-wrap">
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
                className="rounded-[8px] h-[36px]"
                onClick={() => decide(change, 'approve')}
              >
                {t('ads_approve_apply', 'Approve and apply')}
              </Button>
            </>
          )}
        </div>
      </div>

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
              className="rounded-[8px] h-[36px]"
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
              <span>
                {change.approvedById
                  ? change.approvedById === user?.id
                    ? t('ads_by_you', 'by you')
                    : t('ads_by_admin', 'by an admin')
                  : change.riskClass === 'ADDS_SPEND'
                  ? t(
                      'ads_approved_by_limit',
                      'at once, within the spend limit agents may use'
                    )
                  : t('ads_approved_at_once', 'at once, it adds no spend')}
              </span>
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
                change.status === 'WITHDRAWN') && (
                <span>
                  {change.rejectedById === user?.id
                    ? t('ads_by_you', 'by you')
                    : change.status === 'REJECTED'
                    ? t('ads_by_admin', 'by an admin')
                    : t('ads_by_asker', 'by whoever asked')}
                </span>
              )}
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
  const [view, setView] = useState<AdsChangesView>('all');
  const [busy, setBusy] = useState('');
  const highlighted = useRef<HTMLDivElement>(null);

  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: 'center' });
  }, [highlight, isLoading]);

  const matches = (change: AdsChangeInterface) =>
    !focus || change.target?.entityId === focus.entityId;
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
      const response = await fetch(`/ads/changes/${change.id}/${decision}`, {
        method: 'POST',
        ...(decision === 'reject'
          ? { body: JSON.stringify(note?.trim() ? { note: note.trim() } : {}) }
          : {}),
      });
      setBusy('');
      if (!response.ok) {
        const { message } = await response.json().catch(() => ({}));
        toaster.show(
          typeof message === 'string'
            ? message
            : t('ads_change_failed', 'The change could not be sent'),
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
    [entityChange, levels, reload]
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
      busy={busy === change.id}
      decide={decide}
      again={again}
    />
  );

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
              <h3 className={heading}>
                {admin
                  ? t('ads_changes_waiting_you', 'Waiting for you')
                  : t('ads_changes_waiting_admin', 'Waiting for an admin')}
              </h3>
              {waiting.length ? (
                waiting.map((change) => item(change, true))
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
              {moving.map((change) => item(change))}
            </section>
          )}

          {days.map(({ day, changes }) => (
            <section key={day} className="flex flex-col gap-[8px]">
              <h3 className={heading}>{day}</h3>
              {changes.map((change) => item(change))}
            </section>
          ))}
          {view === 'failed' && !failed.length && (
            <div className="text-[13px] text-textItemBlur">
              {t('ads_changes_none_failed', 'Nothing failed.')}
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
