'use client';

import {
  createContext,
  FC,
  ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useClickOutside, useMediaQuery } from '@mantine/hooks';
import { Button } from '@gitroom/react/form/button';
import { Slider } from '@gitroom/react/form/slider';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { BottomSheet } from '@gitroom/frontend/components/ui/bottom.sheet.component';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  ChevronRightIcon,
  PencilIcon,
} from '@gitroom/frontend/components/ui/icons';
import {
  AdsMenu,
  AdsMenuItem,
} from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdsCreativeThumb,
  AdsCreativeView,
  AdsMetricsGrid,
  useAdsCreativePreview,
} from '@gitroom/frontend/components/ads/ads.creative';
import {
  AdsIconKind,
  AdsStatusIcon,
  adsToneClass,
  useAdsAdmin,
  useAdsChangeStatuses,
  useAdsEntityChange,
} from '@gitroom/frontend/components/ads/ads.changes';
import {
  AdAccountInterface,
  AdsCapabilitiesInterface,
  AdsChangeInterface,
  AdsDateRange,
  AdsDeliveryInterface,
  AdsEntityInterface,
  AdsLevel,
  adsChangeWaiting,
  adsDeliveryOf,
  formatAdsMoney,
  formatAdsNumber,
  useAdsEntities,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

export const useAdsStatuses = (): Record<
  AdsEntityInterface['status'],
  string
> => {
  const t = useT();
  return {
    ACTIVE: t('ads_campaign_active', 'Active'),
    PAUSED: t('ads_campaign_paused', 'Paused'),
    IN_REVIEW: t('ads_campaign_in_review', 'In review'),
    REJECTED: t('ads_campaign_rejected', 'Rejected'),
    ISSUES: t('ads_campaign_issues', 'Has issues'),
    ARCHIVED: t('ads_campaign_archived', 'Archived'),
  };
};

// a network's code ("FUNDING_PROBLEM") as words, its sentences as they are
const networkWords = (text: string) =>
  /^[A-Z_, ]+$/.test(text)
    ? text
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/^./, (c) => c.toUpperCase())
    : text;

const deliveryLooks: Record<
  AdsDeliveryInterface['state'],
  { icon: AdsIconKind; tone: keyof typeof adsToneClass }
> = {
  ACTIVE: { icon: 'dot', tone: 'strong' },
  OFF: { icon: 'bars', tone: 'muted' },
  SCHEDULED: { icon: 'clock', tone: 'muted' },
  IN_REVIEW: { icon: 'clock', tone: 'muted' },
  REJECTED: { icon: 'warning', tone: 'danger' },
  NOT_DELIVERING: { icon: 'warning', tone: 'danger' },
  COMPLETED: { icon: 'tick', tone: 'muted' },
  DRAFT: { icon: 'dash', tone: 'muted' },
  ARCHIVED: { icon: 'dash', tone: 'muted' },
  DELETED: { icon: 'dash', tone: 'muted' },
};

const useDeliveryWords = () => {
  const t = useT();
  const labels: Record<AdsDeliveryInterface['state'], string> = {
    ACTIVE: t('ads_delivery_active', 'Active'),
    OFF: t('ads_delivery_off', 'Off'),
    SCHEDULED: t('ads_delivery_scheduled', 'Scheduled'),
    IN_REVIEW: t('ads_delivery_in_review', 'In review'),
    REJECTED: t('ads_delivery_rejected', 'Rejected'),
    NOT_DELIVERING: t('ads_delivery_not_delivering', 'Not delivering'),
    COMPLETED: t('ads_delivery_completed', 'Completed'),
    DRAFT: t('ads_delivery_draft', 'Draft'),
    ARCHIVED: t('ads_delivery_archived', 'Archived'),
    DELETED: t('ads_delivery_deleted', 'Deleted'),
  };

  // why it isn't delivering, in a few words
  const reason = (
    entity: AdsEntityInterface,
    delivery: AdsDeliveryInterface,
    levels: Record<AdsLevel, string>
  ) => {
    switch (delivery.reason) {
      case 'PARENT_OFF':
        return entity.level === 'ADSET'
          ? t('ads_reason_campaign_off', '{{campaign}} is off', {
              campaign: levels.CAMPAIGN,
            })
          : t('ads_reason_parent_off', '{{adSet}} or {{campaign}} is off', {
              adSet: levels.ADSET,
              campaign: levels.CAMPAIGN.toLowerCase(),
            });
      case 'ENDED':
        return entity.stopTime
          ? t('ads_reason_ended_on', 'Ended {{date}}', {
              date: newDayjs(entity.stopTime).format('MMM D, YYYY'),
            })
          : t('ads_reason_ended', 'Its end date passed');
      case 'BUDGET_SPENT':
        return t('ads_reason_budget_spent', 'Its budget is spent');
      case 'BILLING':
        return t('ads_reason_billing', 'A payment problem on the ad account');
      case 'POLICY':
        return delivery.text
          ? networkWords(delivery.text)
          : t('ads_reason_policy', "It didn't pass the ad network's review");
      case 'ACCOUNT':
        return t('ads_reason_account', 'The ad account is disabled');
      case 'OTHER':
        return networkWords(delivery.text || entity.platformStatus || '');
    }
    if (delivery.state === 'SCHEDULED' && entity.startTime) {
      return t('ads_reason_starts', 'Starts {{date}}', {
        date: newDayjs(entity.startTime).format('MMM D, YYYY'),
      });
    }
    return '';
  };

  return { labels, reason };
};

// what a row is doing, as a shape, a word and the reason when it needs one
export const AdsDeliveryStatus: FC<{
  entity: AdsEntityInterface;
  levels: Record<AdsLevel, string>;
}> = ({ entity, levels }) => {
  const delivery = adsDeliveryOf(entity);
  const words = useDeliveryWords();
  const look = deliveryLooks[delivery.state] || deliveryLooks.NOT_DELIVERING;
  const reason = words.reason(entity, delivery, levels);
  return (
    <div className="flex flex-col gap-[2px] min-w-0">
      <span
        className={clsx(
          'inline-flex items-center gap-[6px] font-[500] whitespace-nowrap',
          adsToneClass[look.tone]
        )}
      >
        <AdsStatusIcon kind={look.icon} />
        {words.labels[delivery.state]}
      </span>
      {!!reason && (
        <span className="text-[12px] text-textItemBlur break-words">
          {reason}
        </span>
      )}
    </div>
  );
};

type AdsSortKey =
  | 'name'
  | 'budget'
  | 'spend'
  | 'impressions'
  | 'clicks'
  | 'ctr'
  | 'cpc';
type AdsSort = { key: AdsSortKey; direction: 'asc' | 'desc' };

const sortValue = (entity: AdsEntityInterface, key: AdsSortKey) =>
  key === 'name'
    ? entity.name.toLowerCase()
    : key === 'budget'
    ? entity.dailyBudget?.amount ?? entity.lifetimeBudget?.amount ?? -1
    : entity.metrics?.[key] ?? -1;

const sortRows = (rows: AdsEntityInterface[], sort: AdsSort) =>
  [...rows].sort((a, b) => {
    const x = sortValue(a, sort.key);
    const y = sortValue(b, sort.key);
    const order = x < y ? -1 : x > y ? 1 : 0;
    return sort.direction === 'asc' ? order : -order;
  });

const removedStates: Array<AdsDeliveryInterface['state']> = [
  'ARCHIVED',
  'DELETED',
];

interface AdsTableContextInterface {
  account: AdAccountInterface;
  // the campaigns as last loaded
  campaigns: AdsEntityInterface[];
  network: string;
  levels: Record<AdsLevel, string>;
  capabilities?: AdsCapabilitiesInterface;
  range: AdsDateRange;
  // the changes still on their way, by the campaign, ad set or ad they change
  pending: Record<string, AdsChangeInterface[]>;
  sort: AdsSort;
  expanded: string[];
  toggle: (id: string) => void;
  onSent: () => void;
  addAd?: (adSet: AdsEntityInterface) => void;
  showChanges: (entity: AdsEntityInterface) => void;
  showChange: (changeId: string) => void;
  // what an ad shows, in a popup
  preview: (entity: AdsEntityInterface) => void;
}

const AdsTableContext = createContext<AdsTableContextInterface>(
  null as unknown as AdsTableContextInterface
);

// the budget in the words of the Create ad popup
const useBudgetText = () => {
  const t = useT();
  return (
    entity: AdsEntityInterface,
    levels: Record<AdsLevel, string>,
    parent?: AdsEntityInterface
  ) =>
    entity.dailyBudget
      ? t('ads_amount_a_day', '{{amount}} a day', {
          amount: formatAdsMoney(
            entity.dailyBudget.amount,
            entity.dailyBudget.currency
          ),
        })
      : entity.lifetimeBudget
      ? t('ads_amount_in_total', '{{amount}} in total', {
          amount: formatAdsMoney(
            entity.lifetimeBudget.amount,
            entity.lifetimeBudget.currency
          ),
        })
      : entity.level === 'ADSET' &&
        (parent?.dailyBudget || parent?.lifetimeBudget)
      ? t('ads_uses_campaign_budget', 'Uses the {{campaign}} budget', {
          campaign: levels.CAMPAIGN.toLowerCase(),
        })
      : entity.level === 'CAMPAIGN'
      ? t('ads_budget_on_children', 'Set on each {{adSet}}', {
          adSet: levels.ADSET.toLowerCase(),
        })
      : '—';
};

// Everything a row can show and do, for the table and the phone's sheet
const useAdsRow = (entity: AdsEntityInterface, parent?: AdsEntityInterface) => {
  const t = useT();
  const user = useUser();
  const context = useContext(AdsTableContext);
  const {
    account,
    network,
    levels,
    capabilities,
    pending,
    onSent,
    addAd,
    showChanges,
    preview,
  } = context;
  const change = useAdsEntityChange(account, network, capabilities);
  const statuses = useAdsChangeStatuses();
  const budgetText = useBudgetText();

  const delivery = adsDeliveryOf(entity);
  const removed = removedStates.includes(delivery.state);
  const levelName = levels[entity.level].toLowerCase();
  const open = pending[entity.id] || [];
  const statusPending = open.some((c) =>
    ['ACTIVATE', 'PAUSE', 'ARCHIVE'].includes(c.action)
  );
  const budgetPending = open.some((c) => c.action === 'SET_BUDGET');
  // promoted posts on X have no switch of their own
  const switchable =
    delivery.switch !== null &&
    !removed &&
    !(entity.level === 'AD' && capabilities?.adStatus === false);
  const budget = entity.dailyBudget || entity.lifetimeBudget;
  const editableBudget = !!budget && entity.level !== 'AD' && !removed;

  const setSwitch = useCallback(
    async (on: boolean) => {
      const sent = await change({
        level: entity.level,
        entityId: entity.id,
        name: entity.name,
        levelName,
        status: on ? 'ACTIVE' : 'PAUSED',
        spend:
          on && budget
            ? {
                type: entity.dailyBudget ? 'DAILY' : 'LIFETIME',
                amount: budget.amount,
              }
            : undefined,
      });
      if (sent) {
        onSent();
      }
    },
    [change, entity, levelName, budget]
  );

  const remove = useCallback(async () => {
    if (
      await change({
        level: entity.level,
        entityId: entity.id,
        name: entity.name,
        levelName,
        status: 'ARCHIVED',
      })
    ) {
      onSent();
    }
  }, [change, entity, levelName]);

  // "Waiting for approval · Turn on · asked by Claude"
  const chips = open.map((c) => {
    const what =
      c.action === 'ACTIVATE'
        ? t('ads_turn_on', 'Turn on')
        : c.action === 'PAUSE'
        ? t('ads_pause', 'Pause')
        : c.action === 'ARCHIVE'
        ? capabilities?.remove?.verb === 'delete'
          ? t('ads_delete', 'Delete')
          : t('ads_archive', 'Archive')
        : c.action === 'SET_BUDGET' && c.set
        ? t('ads_chip_budget', 'Budget to {{amount}}', {
            amount: formatAdsMoney(
              c.set.dailyBudget ?? c.set.lifetimeBudget,
              account.currency
            ),
          })
        : c.action === 'CREATE_AD'
        ? t('ads_chip_new_ad', 'New {{ad}}', {
            ad: levels.AD.toLowerCase(),
          })
        : '';
    const who = c.createdByAgent
      ? c.agentName || t('ads_chip_an_agent', 'an agent')
      : c.createdById && c.createdById === user?.id
      ? t('ads_chip_you', 'you')
      : t('ads_chip_team', 'a team member');
    return {
      id: c.id,
      waiting: adsChangeWaiting(c),
      text: [
        c.status === 'APPROVED' || c.status === 'APPLYING'
          ? t('ads_chip_applying', 'Applying…')
          : statuses[c.status],
        what,
        t('ads_chip_asked_by', 'asked by {{who}}', {
          who,
          interpolation: { escapeValue: false },
        }),
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });

  // the phone's sheet shows the ad already, without Preview
  const menu = (
    options: { editBudget?: () => void; preview?: boolean } = {}
  ): AdsMenuItem[] => [
    ...(entity.level === 'AD' && options.preview !== false
      ? [{ label: t('ads_preview', 'Preview'), onClick: () => preview(entity) }]
      : []),
    ...(addAd && entity.level === 'ADSET' && !removed
      ? [{ label: t('ads_add_ad', 'Add ad'), onClick: () => addAd(entity) }]
      : []),
    ...(editableBudget && options.editBudget && !budgetPending
      ? [
          {
            label: t('ads_edit_budget', 'Edit budget'),
            onClick: options.editBudget,
          },
        ]
      : []),
    {
      label: t('ads_show_changes', 'Show changes'),
      onClick: () => showChanges(entity),
    },
    ...(!removed && !statusPending
      ? [
          {
            label:
              capabilities?.remove?.verb === 'delete'
                ? t('ads_delete', 'Delete')
                : t('ads_archive', 'Archive'),
            onClick: remove,
            danger: true,
          },
        ]
      : []),
  ];

  return {
    delivery,
    removed,
    levelName,
    switchable,
    statusPending,
    budgetPending,
    editableBudget,
    budgetText: budgetText(entity, levels, parent),
    chips,
    setSwitch,
    preview,
    menu,
  };
};

const AdsPendingChips: FC<{
  chips: Array<{ id: string; waiting: boolean; text: string }>;
}> = ({ chips }) => {
  const { showChange } = useContext(AdsTableContext);
  if (!chips.length) {
    return null;
  }
  return (
    <div className="flex flex-col items-start gap-[4px] mt-[4px]">
      {chips.map((chip) => (
        <button
          type="button"
          key={chip.id}
          onClick={() => showChange(chip.id)}
          className="inline-flex items-center gap-[6px] min-h-[24px] px-[8px] rounded-[6px] border border-newTableBorder text-[12px] text-textItemBlur hover:text-newTextColor hover:border-newTextColor/60 text-start"
        >
          <AdsStatusIcon kind={chip.waiting ? 'clock' : 'arrow'} />
          {chip.text}
        </button>
      ))}
    </div>
  );
};

// A new budget, next to the cell it changes (or inside the phone's sheet):
// from → to, checked against the spend limit while it is typed
const AdsBudgetEditor: FC<{
  entity: AdsEntityInterface;
  // where it opens; none: in the flow of the page
  position?: { x: number; y: number };
  close: () => void;
}> = ({ entity, position, close }) => {
  const t = useT();
  const admin = useAdsAdmin();
  const { account, network, levels, capabilities, onSent } =
    useContext(AdsTableContext);
  const limit = useAdsSpendLimit(account.id);
  const change = useAdsEntityChange(account, network, capabilities);
  const daily = !!entity.dailyBudget;
  const current = (entity.dailyBudget || entity.lifetimeBudget)!.amount;
  const [amount, setAmount] = useState(String(current));
  const [sending, setSending] = useState(false);
  const [place, setPlace] = useState(position);
  const box = useRef<HTMLDivElement>(null);
  const outside = useClickOutside<HTMLDivElement>(() => position && close());

  // keep it inside the screen
  useLayoutEffect(() => {
    if (!place || !box.current) {
      return;
    }
    const rect = box.current.getBoundingClientRect();
    const padding = 10;
    const x = Math.max(
      padding,
      Math.min(place.x, window.innerWidth - rect.width - padding)
    );
    const y =
      rect.bottom > window.innerHeight - padding
        ? Math.max(padding, place.y - rect.height - 40)
        : place.y;
    if (Math.abs(x - place.x) > 1 || Math.abs(y - place.y) > 1) {
      setPlace({ x, y });
    }
  }, [place]);

  const value = Number(amount.replace(',', '.'));
  const valid = amount.trim() !== '' && value > 0;
  const raise = valid && value > current;
  const delta = valid ? value - current : 0;
  const percent = valid ? Math.round((delta / current) * 100) : 0;
  const money = (n: number) => formatAdsMoney(n, account.currency);
  const highest = daily
    ? limit.data?.limit?.maxDailyBudget
    : limit.data?.limit?.maxLifetimeBudget;
  const highestRaise = limit.data?.limit?.maxIncreasePercent;
  const error = !amount.trim()
    ? ''
    : !valid
    ? t('ads_budget_invalid', 'Enter an amount above 0')
    : highest && value > highest
    ? t(
        daily ? 'ads_budget_above_daily' : 'ads_budget_above_total',
        daily
          ? "Above this ad account's highest daily budget ({{max}})"
          : "Above this ad account's highest budget in total ({{max}})",
        { max: money(highest) }
      )
    : raise && highestRaise && percent > highestRaise
    ? t(
        'ads_budget_above_raise',
        'At most a {{max}}% raise at once on this ad account',
        { max: highestRaise }
      )
    : '';
  const id = `budget-${entity.id}`;

  const save = async () => {
    if (!valid || error) {
      return;
    }
    if (value === current) {
      close();
      return;
    }
    setSending(true);
    const sent = await change({
      level: entity.level,
      entityId: entity.id,
      name: entity.name,
      levelName: levels[entity.level].toLowerCase(),
      budget: { type: daily ? 'DAILY' : 'LIFETIME', amount: value },
    });
    setSending(false);
    if (sent) {
      onSent();
      close();
    }
  };

  return (
    <div ref={outside}>
      <div
        ref={box}
        role={position ? 'dialog' : undefined}
        aria-labelledby={`${id}-label`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        }}
        style={place ? { left: place.x, top: place.y } : undefined}
        className={clsx(
          'flex flex-col gap-[10px] text-[13px] text-start',
          place &&
            'fixed z-[100] w-[300px] p-[16px] rounded-[12px] bg-newBgColorInner border border-newTableBorder shadow-menu'
        )}
      >
        <label id={`${id}-label`} htmlFor={id} className="font-[500]">
          {daily
            ? t('ads_new_daily_budget', 'New daily budget ({{currency}})', {
                currency: account.currency,
              })
            : t('ads_new_total_budget', 'New budget in total ({{currency}})', {
                currency: account.currency,
              })}
        </label>
        <input
          id={id}
          autoFocus
          value={amount}
          inputMode="decimal"
          aria-invalid={!!error}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setAmount(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              save();
            }
          }}
          className="w-full h-[40px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[14px] outline-none focus:border-newTextColor/60 aria-[invalid=true]:border-red-400 tabular-nums"
        />
        <div id={`${id}-hint`} className="flex flex-col gap-[4px]">
          {valid && value !== current && (
            <div className="tabular-nums">
              {t(
                daily ? 'ads_budget_from_to_day' : 'ads_budget_from_to_total',
                daily
                  ? '{{from}} → {{to}} a day'
                  : '{{from}} → {{to}} in total',
                { from: money(current), to: money(value) }
              )}{' '}
              <span className="text-textItemBlur">
                ({delta > 0 ? '+' : '−'}
                {money(Math.abs(delta))}, {delta > 0 ? '+' : '−'}
                {Math.abs(percent)}%)
              </span>
            </div>
          )}
          {!!error && (
            <div role="alert" className="text-red-400">
              {error}
            </div>
          )}
          {raise && !error && !admin && (
            <div className="text-textItemBlur">
              {t(
                'ads_budget_raise_wait',
                'A raise adds spend: an admin approves it first.'
              )}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-[8px]">
          <AutomationButton onClick={close}>
            {t('cancel', 'Cancel')}
          </AutomationButton>
          <Button
            loading={sending}
            disabled={!valid || !!error}
            onClick={save}
            className="rounded-[8px] h-[36px]"
          >
            {raise && !admin
              ? t('ads_send_for_approval', 'Send for approval')
              : t('ads_save_budget', 'Save budget')}
          </Button>
        </div>
      </div>
    </div>
  );
};

const columns = 9;

const AdsEntityRow: FC<{
  entity: AdsEntityInterface;
  depth: number;
  parent?: AdsEntityInterface;
}> = ({ entity, depth, parent }) => {
  const t = useT();
  const context = useContext(AdsTableContext);
  const { levels, expanded, toggle } = context;
  const row = useAdsRow(entity, parent);
  const [editing, setEditing] = useState<{ x: number; y: number }>();
  const pencil = useRef<HTMLButtonElement>(null);
  const expandable = entity.level !== 'AD';
  const open = expanded.includes(entity.id);
  const childLevel = entity.level === 'CAMPAIGN' ? 'ADSET' : 'AD';
  const metrics = entity.metrics;

  const editBudget = () => {
    const rect = pencil.current?.getBoundingClientRect();
    setEditing(
      rect ? { x: rect.left - 240, y: rect.bottom + 6 } : { x: 100, y: 100 }
    );
  };

  return (
    <>
      <tr className={clsx(depth > 0 && 'bg-newBgColorInner')}>
        <th
          scope="row"
          className={clsx(
            'sticky start-0 z-[1] text-start font-[400] px-[16px] py-[10px] max-w-[320px]',
            depth > 0 ? 'bg-newBgColorInner' : 'bg-newTableHeader'
          )}
        >
          <div
            className="flex items-center gap-[6px] min-w-0"
            style={{ paddingInlineStart: depth * 20 }}
          >
            {expandable ? (
              <button
                type="button"
                aria-expanded={open}
                aria-label={
                  open
                    ? t(
                        'ads_hide_children',
                        'Hide the {{level}}s of {{name}}',
                        {
                          level: levels[childLevel].toLowerCase(),
                          name: entity.name,
                          interpolation: { escapeValue: false },
                        }
                      )
                    : t(
                        'ads_show_children',
                        'Show the {{level}}s of {{name}}',
                        {
                          level: levels[childLevel].toLowerCase(),
                          name: entity.name,
                          interpolation: { escapeValue: false },
                        }
                      )
                }
                onClick={() => toggle(entity.id)}
                className="w-[24px] h-[24px] shrink-0 rounded-[4px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
              >
                <ChevronRightIcon
                  size={16}
                  aria-hidden="true"
                  className={clsx(
                    'transition-transform',
                    open ? 'rotate-90' : 'rtl:rotate-180'
                  )}
                />
              </button>
            ) : (
              <span className="w-[24px] shrink-0" />
            )}
            {entity.level === 'AD' && (
              <button
                type="button"
                aria-label={t('ads_preview_of', 'Preview {{name}}', {
                  name: entity.name,
                  interpolation: { escapeValue: false },
                })}
                onClick={() => row.preview(entity)}
                className="shrink-0 rounded-[8px] hover:opacity-80"
              >
                <AdsCreativeThumb
                  creative={entity.creative}
                  className="w-[36px] h-[36px]"
                  small
                />
              </button>
            )}
            <div className="min-w-0">
              <div className="font-[600] truncate">{entity.name}</div>
              <div className="text-[12px] text-textItemBlur truncate">
                {levels[entity.level]}
              </div>
            </div>
          </div>
        </th>
        <td className="px-[16px] py-[10px] min-w-[220px]">
          <div className="flex items-start gap-[10px]">
            {row.switchable ? (
              <Slider
                fill
                value={row.delivery.switch === 'ON' ? 'on' : 'off'}
                disabled={row.statusPending}
                label={t('ads_switch_label', '{{name}} on or off', {
                  name: entity.name,
                  interpolation: { escapeValue: false },
                })}
                onChange={(value) => row.setSwitch(value === 'on')}
              />
            ) : (
              <span className="w-[57px] shrink-0" />
            )}
            <div className="min-w-0 pt-[6px]">
              <AdsDeliveryStatus entity={entity} levels={levels} />
              <AdsPendingChips chips={row.chips} />
            </div>
          </div>
        </td>
        <td className="px-[16px] py-[10px] text-end whitespace-nowrap">
          <div className="inline-flex items-center gap-[4px] tabular-nums">
            <span
              className={clsx(
                !entity.dailyBudget &&
                  !entity.lifetimeBudget &&
                  'text-textItemBlur text-[12px]'
              )}
            >
              {row.budgetText}
            </span>
            {row.editableBudget && (
              <button
                ref={pencil}
                type="button"
                disabled={row.budgetPending}
                aria-label={t(
                  'ads_edit_budget_of',
                  'Edit the budget of {{name}}',
                  {
                    name: entity.name,
                    interpolation: { escapeValue: false },
                  }
                )}
                onClick={editBudget}
                className="w-[24px] h-[24px] rounded-[4px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover disabled:opacity-40"
              >
                <PencilIcon size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          {!!editing && (
            <AdsBudgetEditor
              entity={entity}
              position={editing}
              close={() => {
                setEditing(undefined);
                pencil.current?.focus();
              }}
            />
          )}
        </td>
        <td className="px-[16px] py-[10px] text-end tabular-nums">
          {metrics
            ? formatAdsMoney(metrics.spend, context.account.currency)
            : '—'}
        </td>
        <td className="px-[16px] py-[10px] text-end tabular-nums">
          {formatAdsNumber(metrics?.impressions)}
        </td>
        <td className="px-[16px] py-[10px] text-end tabular-nums">
          {formatAdsNumber(metrics?.clicks)}
        </td>
        <td className="px-[16px] py-[10px] text-end tabular-nums">
          {metrics?.ctr === undefined
            ? '—'
            : `${formatAdsNumber(metrics.ctr, 2)}%`}
        </td>
        <td className="px-[16px] py-[10px] text-end tabular-nums">
          {metrics?.cpc === undefined
            ? '—'
            : formatAdsMoney(metrics.cpc, context.account.currency)}
        </td>
        <td className="px-[8px] py-[10px]">
          <div className="flex justify-end">
            <AdsMenu name={entity.name} items={row.menu({ editBudget })} />
          </div>
        </td>
      </tr>
      {open && expandable && (
        <AdsChildRows parent={entity} level={childLevel} depth={depth + 1} />
      )}
    </>
  );
};

// the ad sets of a campaign, or the ads of an ad set
const AdsChildRows: FC<{
  parent: AdsEntityInterface;
  level: 'ADSET' | 'AD';
  depth: number;
}> = ({ parent, level, depth }) => {
  const t = useT();
  const { account, levels, range, sort } = useContext(AdsTableContext);
  const { data, error, isLoading, mutate } = useAdsEntities(
    account.id,
    level,
    parent.id,
    range
  );
  const indent = { paddingInlineStart: 16 + depth * 20 + 30 };
  const name = levels[level].toLowerCase();

  if (isLoading) {
    return (
      <>
        {[0, 1].map((index) => (
          <tr key={index} className="bg-newBgColorInner">
            <td colSpan={columns} className="py-[12px]" style={indent}>
              {!index && (
                <span role="status" className="sr-only">
                  {t('ads_loading_children', 'Loading the {{level}}s', {
                    level: name,
                  })}
                </span>
              )}
              <div className="h-[12px] w-[40%] max-w-[360px] rounded-[4px] bg-newTableBorder animate-pulse" />
            </td>
          </tr>
        ))}
      </>
    );
  }

  if (error || !data?.length) {
    return (
      <tr className="bg-newBgColorInner">
        <td
          colSpan={columns}
          className={clsx(
            'py-[10px] text-[12px]',
            error ? 'text-red-400' : 'text-textItemBlur'
          )}
          style={indent}
        >
          {error ? (
            <span className="inline-flex items-center gap-[8px]">
              {t('ads_children_failed', "Couldn't load the {{level}}s.", {
                level: name,
              })}
              <button
                type="button"
                onClick={() => mutate()}
                className="underline text-newTextColor"
              >
                {t('try_again', 'Try again')}
              </button>
            </span>
          ) : (
            t('ads_no_children', 'No {{level}}s yet', { level: name })
          )}
        </td>
      </tr>
    );
  }

  return (
    <>
      {sortRows(data, sort).map((entity) => (
        <AdsEntityRow
          key={entity.id}
          entity={entity}
          depth={depth}
          parent={parent}
        />
      ))}
    </>
  );
};

// A phone shows a list, and one campaign, ad set or ad at a time in a sheet
const AdsEntitySheet: FC<{
  stack: Array<{ entity: AdsEntityInterface; parent?: AdsEntityInterface }>;
  push: (entity: AdsEntityInterface, parent: AdsEntityInterface) => void;
  pop: () => void;
  close: () => void;
}> = ({ stack, push, pop, close }) => {
  const t = useT();
  const context = useContext(AdsTableContext);
  const { account, levels, range, campaigns } = context;
  const opened = stack[stack.length - 1];
  const parent = opened.parent;
  // the list it was opened from, as it is now (after a change applied)
  const siblings = useAdsEntities(
    account.id,
    opened.entity.level === 'AD' ? 'AD' : 'ADSET',
    opened.entity.level === 'CAMPAIGN' ? '' : parent?.id || '',
    range
  );
  const entity =
    (opened.entity.level === 'CAMPAIGN'
      ? campaigns.find((item) => item.id === opened.entity.id)
      : siblings.data?.find((item) => item.id === opened.entity.id)) ||
    opened.entity;
  const row = useAdsRow(entity, parent);
  const [editing, setEditing] = useState(false);
  const childLevel = entity.level === 'CAMPAIGN' ? 'ADSET' : 'AD';
  const children = useAdsEntities(
    account.id,
    childLevel,
    entity.level === 'AD' ? '' : entity.id,
    range
  );
  const metrics = entity.metrics;

  return (
    <BottomSheet title={entity.name} onClose={close}>
      <div className="flex flex-col gap-[16px] pb-[8px] text-[14px]">
        {stack.length > 1 && (
          <button
            type="button"
            onClick={pop}
            className="self-start min-h-[44px] text-[14px] text-btnPrimary"
          >
            {t('ads_back_to', 'Back to {{name}}', {
              name: stack[stack.length - 2].entity.name,
              interpolation: { escapeValue: false },
            })}
          </button>
        )}
        <div className="text-[13px] text-textItemBlur">
          {levels[entity.level]}
        </div>
        {entity.level === 'AD' && (
          <AdsCreativeView
            key={entity.id}
            creative={entity.creative}
            network={context.network}
          />
        )}
        <div className="flex items-start justify-between gap-[12px]">
          <div className="min-w-0">
            <AdsDeliveryStatus entity={entity} levels={levels} />
            <AdsPendingChips chips={row.chips} />
          </div>
          {row.switchable && (
            <Slider
              fill
              value={row.delivery.switch === 'ON' ? 'on' : 'off'}
              disabled={row.statusPending}
              label={t('ads_switch_label', '{{name}} on or off', {
                name: entity.name,
                interpolation: { escapeValue: false },
              })}
              onChange={(value) => row.setSwitch(value === 'on')}
            />
          )}
        </div>

        <div className="flex flex-col gap-[8px] p-[12px] rounded-[12px] border border-newTableBorder">
          <div className="flex items-center justify-between gap-[12px]">
            <span className="text-textItemBlur">
              {t('ads_budget', 'Budget')}
            </span>
            <span className="tabular-nums">{row.budgetText}</span>
          </div>
          {row.editableBudget &&
            !row.budgetPending &&
            (editing ? (
              <AdsBudgetEditor
                entity={entity}
                close={() => setEditing(false)}
              />
            ) : (
              <AutomationButton onClick={() => setEditing(true)}>
                {t('ads_edit_budget', 'Edit budget')}
              </AutomationButton>
            ))}
        </div>

        <AdsMetricsGrid entity={entity} currency={account.currency} />

        <div className="flex flex-col">
          {row.menu({ preview: false }).map((item) => (
            <button
              type="button"
              key={item.label}
              onClick={() => {
                item.onClick();
                if (!item.danger) {
                  close();
                }
              }}
              className={clsx(
                'min-h-[44px] text-start border-b border-newTableBorder last:border-b-0',
                item.danger && 'text-red-400'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {entity.level !== 'AD' && (
          <div className="flex flex-col gap-[4px]">
            <div className="text-[12px] font-[600] uppercase tracking-[0.04em] text-textItemBlur">
              {t('ads_children_of', '{{level}}s', {
                level: levels[childLevel],
              })}
            </div>
            {children.isLoading ? (
              <div className="h-[44px] rounded-[8px] bg-newTableBorder animate-pulse" />
            ) : children.error ? (
              <button
                type="button"
                onClick={() => children.mutate()}
                className="min-h-[44px] text-start text-red-400"
              >
                {t(
                  'ads_children_failed_retry',
                  "Couldn't load them. Try again"
                )}
              </button>
            ) : !children.data?.length ? (
              <div className="text-textItemBlur">
                {t('ads_no_children', 'No {{level}}s yet', {
                  level: levels[childLevel].toLowerCase(),
                })}
              </div>
            ) : (
              children.data.map((child) => (
                <AdsListRow
                  key={child.id}
                  entity={child}
                  onOpen={() => push(child, entity)}
                />
              ))
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};

const AdsListRow: FC<{ entity: AdsEntityInterface; onOpen: () => void }> = ({
  entity,
  onOpen,
}) => {
  const { account, levels } = useContext(AdsTableContext);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full min-h-[56px] px-[12px] py-[10px] flex items-center gap-[12px] text-start rounded-[8px] hover:bg-boxHover"
    >
      {entity.level === 'AD' && (
        <AdsCreativeThumb
          creative={entity.creative}
          className="w-[44px] h-[44px]"
          small
        />
      )}
      <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
        <div className="font-[600] truncate">{entity.name}</div>
        <div className="text-[13px]">
          <AdsDeliveryStatus entity={entity} levels={levels} />
        </div>
      </div>
      <div className="tabular-nums text-[14px]">
        {entity.metrics
          ? formatAdsMoney(entity.metrics.spend, account.currency)
          : '—'}
      </div>
    </button>
  );
};

type AdsStatusFilter = 'live' | 'delivering' | 'attention' | 'off' | 'all';

const filters: Record<
  AdsStatusFilter,
  (delivery: AdsDeliveryInterface) => boolean
> = {
  live: (delivery) => !removedStates.includes(delivery.state),
  delivering: (delivery) =>
    delivery.state === 'ACTIVE' || delivery.state === 'SCHEDULED',
  attention: (delivery) =>
    delivery.state === 'NOT_DELIVERING' || delivery.state === 'REJECTED',
  off: (delivery) =>
    delivery.state === 'OFF' ||
    delivery.state === 'COMPLETED' ||
    delivery.state === 'DRAFT',
  all: () => true,
};

export const AdsCampaignsTable: FC<{
  account: AdAccountInterface;
  network: string;
  levels: Record<AdsLevel, string>;
  capabilities?: AdsCapabilitiesInterface;
  campaigns: AdsEntityInterface[];
  range: AdsDateRange;
  // the changes still on their way
  pending: AdsChangeInterface[];
  onSent: () => void;
  addAd?: (adSet: AdsEntityInterface) => void;
  showChanges: (entity: AdsEntityInterface) => void;
  showChange: (changeId: string) => void;
}> = (props) => {
  const {
    account,
    network,
    levels,
    capabilities,
    campaigns,
    range,
    pending,
    onSent,
    addAd,
    showChanges,
    showChange,
  } = props;
  const t = useT();
  const preview = useAdsCreativePreview(account, network);
  const phone = useMediaQuery('(max-width: 1025px)');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<AdsStatusFilter>('live');
  const [sort, setSort] = useState<AdsSort>({
    key: 'spend',
    direction: 'desc',
  });
  // kept when a parent closes, so it opens the way it was
  const [expanded, setExpanded] = useState<string[]>([]);
  const [sheet, setSheet] = useState<
    Array<{ entity: AdsEntityInterface; parent?: AdsEntityInterface }>
  >([]);

  const toggle = useCallback((id: string) => {
    setExpanded((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    );
  }, []);

  const byTarget = useMemo(() => {
    const map: Record<string, AdsChangeInterface[]> = {};
    for (const change of pending) {
      if (change.target) {
        (map[change.target.entityId] ||= []).push(change);
      }
    }
    return map;
  }, [pending]);

  const rows = useMemo(() => {
    const words = search.trim().toLowerCase();
    return sortRows(
      campaigns.filter(
        (campaign) =>
          filters[filter](adsDeliveryOf(campaign)) &&
          (!words || campaign.name.toLowerCase().includes(words))
      ),
      sort
    );
  }, [campaigns, search, filter, sort]);

  // of the campaigns shown, never across ad accounts
  const totals = useMemo(() => {
    const measured = rows.filter((row) => row.metrics);
    if (measured.length < 2) {
      return undefined;
    }
    const spend = measured.reduce((sum, row) => sum + row.metrics!.spend, 0);
    const impressions = measured.reduce(
      (sum, row) => sum + row.metrics!.impressions,
      0
    );
    const clicks = measured.reduce((sum, row) => sum + row.metrics!.clicks, 0);
    return {
      spend,
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
    };
  }, [rows]);

  const context: AdsTableContextInterface = useMemo(
    () => ({
      account,
      campaigns,
      network,
      levels,
      capabilities,
      range,
      pending: byTarget,
      sort,
      expanded,
      toggle,
      onSent,
      addAd,
      showChanges,
      showChange,
      preview,
    }),
    [
      account,
      campaigns,
      network,
      levels,
      capabilities,
      range,
      byTarget,
      sort,
      expanded,
      toggle,
      onSent,
      addAd,
      showChanges,
      showChange,
      preview,
    ]
  );

  const header = (key: AdsSortKey, label: string, start?: boolean) => {
    const active = sort.key === key;
    return (
      <th
        scope="col"
        aria-sort={
          active
            ? sort.direction === 'asc'
              ? 'ascending'
              : 'descending'
            : undefined
        }
        className={clsx(
          'font-[500] px-[16px] py-[10px] whitespace-nowrap',
          start
            ? 'text-start sticky start-0 z-[2] bg-newTableHeader'
            : 'text-end'
        )}
      >
        <button
          type="button"
          onClick={() =>
            setSort({
              key,
              direction:
                active && sort.direction === 'desc'
                  ? 'asc'
                  : key === 'name'
                  ? 'asc'
                  : 'desc',
            })
          }
          className="inline-flex items-center gap-[4px] hover:text-newTextColor"
        >
          {label}
          <span aria-hidden="true" className={clsx(!active && 'opacity-0')}>
            {active && sort.direction === 'asc' ? '↑' : '↓'}
          </span>
        </button>
      </th>
    );
  };

  const toolbar: ReactNode = (
    <div className="flex items-center gap-[8px] flex-wrap">
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('ads_search_campaigns', 'Search {{level}}s', {
          level: levels.CAMPAIGN.toLowerCase(),
        })}
        aria-label={t('ads_search_campaigns', 'Search {{level}}s', {
          level: levels.CAMPAIGN.toLowerCase(),
        })}
        className="h-[36px] w-[240px] mobile:flex-1 mobile:w-auto rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[13px] outline-none focus:border-newTextColor/60"
      />
      <select
        value={filter}
        onChange={(event) => setFilter(event.target.value as AdsStatusFilter)}
        aria-label={t('ads_filter_status', 'Show')}
        className="h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[10px] text-[13px] outline-none focus:border-newTextColor/60"
      >
        <option value="live">{t('ads_filter_live', 'Not archived')}</option>
        <option value="delivering">
          {t('ads_filter_delivering', 'Delivering')}
        </option>
        <option value="attention">
          {t('ads_filter_attention', 'Needs attention')}
        </option>
        <option value="off">{t('ads_filter_off', 'Off or ended')}</option>
        <option value="all">{t('ads_filter_all', 'All')}</option>
      </select>
      <div
        role="status"
        className="ms-auto mobile:ms-0 text-[12px] text-textItemBlur"
      >
        {t('ads_showing_count', 'Showing {{shown}} of {{count}}', {
          shown: rows.length,
          count: campaigns.length,
        })}
      </div>
    </div>
  );

  return (
    <AdsTableContext.Provider value={context}>
      <div className="flex flex-col gap-[8px]">
        {toolbar}
        {!rows.length ? (
          <div className="text-[14px] text-textItemBlur py-[16px] flex items-center gap-[8px]">
            {t('ads_no_matches', 'Nothing matches.')}
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
              className="underline text-newTextColor"
            >
              {t('ads_clear_filters', 'Clear the search and filter')}
            </button>
          </div>
        ) : phone ? (
          <div className="flex flex-col rounded-[12px] border border-newTableBorder bg-newTableHeader p-[4px]">
            {rows.map((entity) => (
              <AdsListRow
                key={entity.id}
                entity={entity}
                onOpen={() => setSheet([{ entity }])}
              />
            ))}
          </div>
        ) : (
          <div
            role="region"
            aria-labelledby="ads-campaigns-caption"
            tabIndex={0}
            className="rounded-[12px] border border-newTableBorder bg-newTableHeader overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-btnPrimary"
          >
            <table className="w-full text-[13px]">
              <caption id="ads-campaigns-caption" className="sr-only">
                {t('ads_campaigns_of', '{{level}}s of {{account}}', {
                  level: levels.CAMPAIGN,
                  account: account.name,
                  interpolation: { escapeValue: false },
                })}
              </caption>
              <thead>
                <tr className="text-textItemBlur">
                  {header('name', t('ads_name', 'Name'), true)}
                  <th
                    scope="col"
                    className="text-start font-[500] px-[16px] py-[10px]"
                  >
                    {t('ads_status', 'Status')}
                  </th>
                  {header('budget', t('ads_budget', 'Budget'))}
                  {header('spend', t('ads_spend', 'Spend'))}
                  {header('impressions', t('ads_impressions', 'Impressions'))}
                  {header('clicks', t('ads_clicks', 'Clicks'))}
                  {header('ctr', t('ads_ctr', 'CTR'))}
                  {header('cpc', t('ads_cpc', 'Cost per click'))}
                  <th scope="col" className="px-[8px] py-[10px]">
                    <span className="sr-only">
                      {t('ads_actions', 'Actions')}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-newTableBorder border-t border-newTableBorder">
                {rows.map((entity) => (
                  <AdsEntityRow key={entity.id} entity={entity} depth={0} />
                ))}
              </tbody>
              {!!totals && (
                <tfoot className="border-t border-newTableBorder font-[600]">
                  <tr>
                    <th
                      scope="row"
                      colSpan={3}
                      className="sticky start-0 bg-newTableHeader text-start px-[16px] py-[10px]"
                    >
                      {t('ads_total_shown', 'Total of the {{count}} shown', {
                        count: rows.length,
                      })}
                    </th>
                    <td className="px-[16px] py-[10px] text-end tabular-nums">
                      {formatAdsMoney(totals.spend, account.currency)}
                    </td>
                    <td className="px-[16px] py-[10px] text-end tabular-nums">
                      {formatAdsNumber(totals.impressions)}
                    </td>
                    <td className="px-[16px] py-[10px] text-end tabular-nums">
                      {formatAdsNumber(totals.clicks)}
                    </td>
                    <td className="px-[16px] py-[10px] text-end tabular-nums">
                      {totals.ctr === undefined
                        ? '—'
                        : `${formatAdsNumber(totals.ctr, 2)}%`}
                    </td>
                    <td className="px-[16px] py-[10px] text-end tabular-nums">
                      {totals.cpc === undefined
                        ? '—'
                        : formatAdsMoney(totals.cpc, account.currency)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
      {phone && !!sheet.length && (
        <AdsEntitySheet
          stack={sheet}
          push={(entity, parent) =>
            setSheet((current) => [...current, { entity, parent }])
          }
          pop={() => setSheet((current) => current.slice(0, -1))}
          close={() => setSheet([])}
        />
      )}
    </AdsTableContext.Provider>
  );
};
