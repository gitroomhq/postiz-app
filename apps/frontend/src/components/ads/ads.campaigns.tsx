'use client';

import {
  createContext,
  FC,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useClickOutside, useMediaQuery } from '@mantine/hooks';
import { Button } from '@gitroom/react/form/button';
import { Slider } from '@gitroom/react/form/slider';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { BottomSheet } from '@gitroom/frontend/components/ui/bottom.sheet.component';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  ChevronRightIcon,
  PencilIcon,
} from '@gitroom/frontend/components/ui/icons';
import {
  AdsMenu,
  AdsMenuItem,
  useKeepOnScreen,
  adsButtonClass,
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
  useAdsEntityDuplicate,
  useAdsEntityEdit,
} from '@gitroom/frontend/components/ads/ads.campaigns.edit';
import {
  AdsBulkBar,
  AdsBulkNotice,
  AdsBulkResultInterface,
} from '@gitroom/frontend/components/ads/ads.campaigns.bulk';
import { AdsNetworkHistory } from '@gitroom/frontend/components/ads/ads.campaigns.history';
import {
  inputClass,
  readable,
} from '@gitroom/frontend/components/ads/ads.launch.fields';
import { useAdsResultTypes } from '@gitroom/frontend/components/ads/ads.overview.results';
import {
  AdAccountInterface,
  AdsCapabilitiesInterface,
  AdsChangeInterface,
  AdsDateRange,
  AdsDeliveryInterface,
  AdsEntityInterface,
  AdsGoal,
  AdsLevel,
  AdsMetricsInterface,
  adsChangeWaiting,
  adsDeliveryOf,
  formatAdsMoney,
  formatAdsNumber,
  parseAdsAmount,
  useAdsEntities,
  useAdsSpendLimit,
} from '@gitroom/frontend/components/ads/use.ads';

// a network's code ("FUNDING_PROBLEM") as words, its sentences as they are
const networkWords = (text: string) =>
  /^[A-Z_, ]+$/.test(text) ? readable(text) : text;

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

// a campaign's or an ad set's delivery in words, and why it isn't delivering
export const useDeliveryWords = () => {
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

  return {
    labels,
    reason,
    // the network is still finding who to show it to, or can't finish
    learning: t('ads_learning', 'Learning'),
    learningLimited: t('ads_learning_limited', 'Learning limited'),
  };
};

// the goal a campaign was made for, as the Create ad popup names it
export const useGoalNames = (): Record<AdsGoal, string> => {
  const t = useT();
  return {
    AWARENESS: t('ads_goal_awareness_short', 'Awareness'),
    TRAFFIC: t('ads_goal_traffic_short', 'Traffic'),
    ENGAGEMENT: t('ads_goal_engagement_short', 'Engagement'),
    VIDEO_VIEWS: t('ads_goal_video_views', 'Video views'),
    LEADS: t('ads_goal_leads', 'Leads'),
    SALES: t('ads_goal_sales', 'Sales'),
  };
};

// "1,204" over "Link clicks", or — when the network counts none (the
// attribution is said once, under the account's numbers)
const AdsResults: FC<{ metrics?: AdsMetricsInterface }> = ({ metrics }) => {
  const words = useAdsResultTypes();
  if (metrics?.results === undefined) {
    return <>—</>;
  }
  const what = metrics.resultType ? words[metrics.resultType] : '';
  return (
    <>
      {formatAdsNumber(metrics.results)}
      {!!what && (
        <div className="text-[12px] text-textItemBlur whitespace-nowrap">
          {what}
        </div>
      )}
    </>
  );
};

// "2.35×": what each unit of spend brought back
const formatRoas = (roas?: number) =>
  roas === undefined ? '—' : `${formatAdsNumber(roas, 2)}×`;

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
      <div className="flex items-center gap-[6px] flex-wrap">
        <span
          className={clsx(
            'inline-flex items-center gap-[6px] font-[500] whitespace-nowrap',
            adsToneClass[look.tone]
          )}
        >
          <AdsStatusIcon kind={look.icon} />
          {words.labels[delivery.state]}
        </span>
        {(delivery.learning === 'LEARNING' ||
          delivery.learning === 'LIMITED') && (
          <span className="inline-flex items-center gap-[4px] h-[20px] px-[6px] rounded-[4px] border border-newTableBorder text-[11px] font-[500] text-textItemBlur whitespace-nowrap">
            <AdsStatusIcon
              kind={delivery.learning === 'LIMITED' ? 'warning' : 'hourglass'}
              className="w-[12px] h-[12px]"
            />
            {delivery.learning === 'LIMITED'
              ? words.learningLimited
              : words.learning}
          </span>
        )}
      </div>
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
  | 'cpc'
  | 'results'
  | 'costPerResult'
  | 'roas';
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

// what moves the switch (or removes it), waiting or applying
const statusActions: Array<AdsChangeInterface['action']> = [
  'ACTIVATE',
  'PAUSE',
  'ARCHIVE',
];

// a switch of its own: not removed, and promoted posts on X have none
const switchableOf = (
  entity: AdsEntityInterface,
  capabilities?: AdsCapabilitiesInterface
) => {
  const delivery = adsDeliveryOf(entity);
  return (
    delivery.switch !== null &&
    !removedStates.includes(delivery.state) &&
    !(entity.level === 'AD' && capabilities?.adStatus === false)
  );
};

// a row the bulk bar can pause or turn on: a switch, and nothing on its way
// for it already
const selectableOf = (
  entity: AdsEntityInterface,
  capabilities: AdsCapabilitiesInterface | undefined,
  pending: Record<string, AdsChangeInterface[]>
) =>
  switchableOf(entity, capabilities) &&
  !(pending[entity.id] || []).some((c) => statusActions.includes(c.action));

// the campaigns, or every ad set or ad of the account, or what changed on
// the network: tabs of the page, next to Changes
export type AdsView = AdsLevel | 'HISTORY';

export const adsViews = (
  capabilities?: AdsCapabilitiesInterface
): AdsView[] => [
  'CAMPAIGN',
  ...(capabilities?.listWithoutParent ? (['ADSET', 'AD'] as const) : []),
  ...(capabilities?.history ? (['HISTORY'] as const) : []),
];

// the metric columns shown only when the network counts them
interface AdsResultColumnsInterface {
  results: boolean;
  costPerResult: boolean;
  roas: boolean;
}

interface AdsTableContextInterface {
  account: AdAccountInterface;
  // the campaigns as last loaded
  campaigns: AdsEntityInterface[];
  network: string;
  levels: Record<AdsLevel, string>;
  capabilities?: AdsCapabilitiesInterface;
  range: AdsDateRange;
  view: AdsLevel;
  // the changes still on their way, by the campaign, ad set or ad they change
  pending: Record<string, AdsChangeInterface[]>;
  sort: AdsSort;
  expanded: string[];
  toggle: (id: string) => void;
  // how many cells a row has, and which result columns are among them
  columns: number;
  resultColumns: AdsResultColumnsInterface;
  // the rows picked for the bulk bar that are shown and can still be
  // picked, all of one level
  selection: { level: AdsLevel; ids: string[] };
  select: (entity: AdsEntityInterface, on: boolean) => void;
  // the ad sets or ads shown under an open row (none: it closed), so the
  // bulk bar acts on them as they are now
  showChildren: (parentId: string, rows?: AdsEntityInterface[]) => void;
  // why the last batch couldn't send a row, by its id
  failed: Record<string, string>;
  onSent: () => void;
  addAd?: (adSet: AdsEntityInterface) => void;
  edit: (entity: AdsEntityInterface) => void;
  duplicate: (entity: AdsEntityInterface) => void;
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
    edit,
    duplicate,
    showChanges,
    preview,
  } = context;
  const change = useAdsEntityChange(account, network, capabilities);
  const statuses = useAdsChangeStatuses();
  const budgetText = useBudgetText();
  const goals = useGoalNames();

  const delivery = adsDeliveryOf(entity);
  const removed = removedStates.includes(delivery.state);
  const levelName = levels[entity.level].toLowerCase();
  const open = pending[entity.id] || [];
  const statusPending = open.some((c) => statusActions.includes(c.action));
  const budgetPending = open.some((c) => c.action === 'SET_BUDGET');
  const updatePending = open.some((c) => c.action === 'UPDATE');
  const switchable = switchableOf(entity, capabilities);
  const budget = entity.dailyBudget || entity.lifetimeBudget;
  const editableBudget = !!budget && entity.level !== 'AD' && !removed;
  // what the network lets change at this level besides status and budget
  const fields = capabilities?.edit?.[entity.level];
  const editable =
    !removed &&
    !updatePending &&
    !!fields &&
    (fields.name || fields.endTime || fields.excludeLocations);
  // "Campaign · Traffic", with its campaign where the tree doesn't show it
  const subtitle = [
    levels[entity.level],
    entity.goal ? goals[entity.goal] : '',
    parent && context.view !== 'CAMPAIGN' && parent.level === 'CAMPAIGN'
      ? t('ads_in_parent', 'in {{name}}', {
          name: parent.name,
          interpolation: { escapeValue: false },
        })
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  // one switch at a time: a second click while it is sent does nothing
  const switching = useRef(false);
  const setSwitch = useCallback(
    async (on: boolean) => {
      if (switching.current) {
        return;
      }
      switching.current = true;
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
        idempotencyKey: makeId(32),
      });
      switching.current = false;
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
        : c.action === 'UPDATE'
        ? t('ads_chip_edit', 'Edit')
        : c.action === 'DUPLICATE'
        ? t('ads_chip_copy', 'Copy')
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
    ...(editable
      ? [{ label: t('ads_edit', 'Edit'), onClick: () => edit(entity) }]
      : []),
    ...(capabilities?.duplicate && !removed
      ? [
          {
            label: t('ads_duplicate', 'Duplicate'),
            onClick: () => duplicate(entity),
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
    subtitle,
    chips,
    setSwitch,
    preview,
    menu,
  };
};

// picks a row for the bulk bar (one level at a time), a 24px target around
// the box
const AdsRowCheckbox: FC<{
  entity: AdsEntityInterface;
  // a phone's row: a 44px target
  large?: boolean;
}> = ({ entity, large }) => {
  const t = useT();
  const { capabilities, pending, selection, select } =
    useContext(AdsTableContext);
  const otherLevel = !!selection.ids.length && selection.level !== entity.level;
  if (!selectableOf(entity, capabilities, pending)) {
    return (
      <span
        className={clsx('shrink-0', large ? 'w-[44px]' : 'w-[24px]')}
        aria-hidden="true"
      />
    );
  }
  return (
    <label
      className={clsx(
        'shrink-0 flex items-center justify-center',
        large ? 'w-[44px] h-[44px]' : 'w-[24px] h-[24px]',
        otherLevel ? 'cursor-not-allowed' : 'cursor-pointer'
      )}
    >
      <input
        type="checkbox"
        checked={selection.ids.includes(entity.id)}
        disabled={otherLevel}
        onChange={(event) => select(entity, event.target.checked)}
        aria-label={t('ads_select_row', 'Select {{name}}', {
          name: entity.name,
          interpolation: { escapeValue: false },
        })}
        className="w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-[inherit] disabled:opacity-40"
      />
    </label>
  );
};

// why the last batch didn't send this row
const AdsRowFailed: FC<{ entityId: string }> = ({ entityId }) => {
  const t = useT();
  const { failed } = useContext(AdsTableContext);
  if (!failed[entityId]) {
    return null;
  }
  return (
    <div className="mt-[4px] flex items-start gap-[6px] text-[12px] text-red-400">
      <AdsStatusIcon kind="warning" className="mt-[1px]" />
      <span className="break-words">
        {t('ads_bulk_not_sent', 'Not sent: {{message}}', {
          message: failed[entityId],
          interpolation: { escapeValue: false },
        })}
      </span>
    </div>
  );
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
  const decimals = capabilities?.currencyDecimals ?? 2;
  const [amount, setAmount] = useState(String(current));
  const [sending, setSending] = useState(false);
  // one change per opening: Enter twice, or Enter and a click, send it once
  const [idempotencyKey] = useState(() => makeId(32));
  const inFlight = useRef(false);
  const [place, setPlace] = useState(position);
  const box = useRef<HTMLDivElement>(null);
  const outside = useClickOutside<HTMLDivElement>(() => position && close());

  // above the row when it doesn't fit under it
  useKeepOnScreen(box, place, setPlace, 40);

  // "1,000" or more decimals than the currency has are refused, never read
  // as another amount
  const parsed = parseAdsAmount(amount, decimals);
  const value = parsed ?? 0;
  const valid = value > 0;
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
    : parsed === null
    ? decimals
      ? t(
          'ads_budget_digits',
          'Enter digits only, without thousands separators, like 1500 or {{example}}',
          { example: (1500.5).toFixed(decimals) }
        )
      : t(
          'ads_budget_digits_whole',
          'Enter a whole amount in digits only, without thousands separators, like 1500'
        )
    : !valid
    ? t('ads_budget_invalid', 'Enter an amount above 0')
    : highest && value > highest
    ? daily
      ? t(
          'ads_budget_above_daily',
          "Above this ad account's highest daily budget ({{max}})",
          { max: money(highest) }
        )
      : t(
          'ads_budget_above_total',
          "Above this ad account's highest budget in total ({{max}})",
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
    if (!valid || error || inFlight.current) {
      return;
    }
    if (value === current) {
      close();
      return;
    }
    inFlight.current = true;
    setSending(true);
    const sent = await change({
      level: entity.level,
      entityId: entity.id,
      name: entity.name,
      levelName: levels[entity.level].toLowerCase(),
      budget: { type: daily ? 'DAILY' : 'LIFETIME', amount: value },
      idempotencyKey,
    });
    inFlight.current = false;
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
          className={clsx(inputClass, 'tabular-nums')}
        />
        <div id={`${id}-hint`} className="flex flex-col gap-[4px]">
          {valid && value !== current && (
            <div className="tabular-nums">
              {daily
                ? t('ads_budget_from_to_day', '{{from}} → {{to}} a day', {
                    from: money(current),
                    to: money(value),
                  })
                : t('ads_budget_from_to_total', '{{from}} → {{to}} in total', {
                    from: money(current),
                    to: money(value),
                  })}{' '}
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
            className={adsButtonClass}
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

const AdsEntityRow: FC<{
  entity: AdsEntityInterface;
  depth: number;
  parent?: AdsEntityInterface;
}> = ({ entity, depth, parent }) => {
  const t = useT();
  const context = useContext(AdsTableContext);
  const { levels, expanded, toggle, resultColumns } = context;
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
          <div className="flex items-center gap-[6px] min-w-0">
            <AdsRowCheckbox entity={entity} />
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
                  {row.subtitle}
                </div>
              </div>
            </div>
          </div>
        </th>
        <td className="px-[16px] py-[10px] min-w-[260px]">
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
              <AdsRowFailed entityId={entity.id} />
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
            {row.editableBudget ? (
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
            ) : (
              // the amounts line up with those that have one
              <span className="w-[24px] shrink-0" aria-hidden="true" />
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
        {resultColumns.results && (
          <td className="px-[16px] py-[10px] text-end tabular-nums">
            <AdsResults metrics={metrics} />
          </td>
        )}
        {resultColumns.costPerResult && (
          <td className="px-[16px] py-[10px] text-end tabular-nums">
            {formatAdsMoney(metrics?.costPerResult, context.account.currency)}
          </td>
        )}
        {resultColumns.roas && (
          <td className="px-[16px] py-[10px] text-end tabular-nums">
            {formatRoas(metrics?.roas)}
          </td>
        )}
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
  const { account, levels, range, sort, columns, showChildren } =
    useContext(AdsTableContext);
  const { data, error, isLoading, mutate } = useAdsEntities(
    account.id,
    level,
    parent.id,
    range
  );
  useEffect(() => {
    showChildren(parent.id, data || []);
    return () => showChildren(parent.id);
  }, [parent.id, data, showChildren]);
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

// the results the network counts, next to the other numbers of the
// phone's sheet
const AdsResultTiles: FC<{
  metrics?: AdsMetricsInterface;
  currency: string;
}> = ({ metrics, currency }) => {
  const t = useT();
  const words = useAdsResultTypes();
  const tiles = [
    ...(metrics?.results !== undefined
      ? [
          {
            label: metrics.resultType
              ? words[metrics.resultType]
              : t('ads_results', 'Results'),
            value: formatAdsNumber(metrics.results),
          },
        ]
      : []),
    ...(metrics?.costPerResult !== undefined
      ? [
          {
            label: t('ads_cost_per_result', 'Cost per result'),
            value: formatAdsMoney(metrics.costPerResult, currency),
          },
        ]
      : []),
    ...(metrics?.roas !== undefined
      ? [{ label: t('ads_roas', 'ROAS'), value: formatRoas(metrics.roas) }]
      : []),
  ];
  if (!tiles.length) {
    return null;
  }
  return (
    <div className="flex flex-col gap-[6px]">
      <div className="grid grid-cols-3 mobile:!grid-cols-2 gap-[8px] text-[14px]">
        {tiles.map((item) => (
          <div
            key={item.label}
            className="flex flex-col gap-[2px] p-[10px] rounded-[8px] bg-newTableHeader"
          >
            <span className="text-[12px] text-textItemBlur">{item.label}</span>
            <span className="tabular-nums font-[600]">{item.value}</span>
          </div>
        ))}
      </div>
      {!!metrics?.attribution?.label && (
        <div className="text-[12px] text-textItemBlur">
          {t('ads_attribution', 'Attribution: {{label}}', {
            label: metrics.attribution.label,
            interpolation: { escapeValue: false },
          })}
        </div>
      )}
    </div>
  );
};

interface AdsSheetItemInterface {
  entity: AdsEntityInterface;
  parent?: AdsEntityInterface;
  // the list it was opened from: 'all' for the ad sets or ads of the
  // account, none for the children of parent (or the campaigns)
  list?: string;
}

// A phone shows a list, and one campaign, ad set or ad at a time in a sheet
const AdsEntitySheet: FC<{
  stack: AdsSheetItemInterface[];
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
    opened.entity.level === 'CAMPAIGN' ? '' : opened.list || parent?.id || '',
    range
  );
  const entity =
    (opened.entity.level === 'CAMPAIGN'
      ? campaigns.find((item) => item.id === opened.entity.id)
      : siblings.data?.find((item) => item.id === opened.entity.id)) ||
    opened.entity;
  const row = useAdsRow(entity, parent);
  // the one whose budget is being edited: moving to another closes it, so
  // an amount typed for one is never saved on the next
  const [editing, setEditing] = useState('');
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
        <div className="text-[13px] text-textItemBlur">{row.subtitle}</div>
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
            <AdsRowFailed entityId={entity.id} />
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
            (editing === entity.id ? (
              <AdsBudgetEditor
                key={entity.id}
                entity={entity}
                close={() => setEditing('')}
              />
            ) : (
              <AutomationButton onClick={() => setEditing(entity.id)}>
                {t('ads_edit_budget', 'Edit budget')}
              </AutomationButton>
            ))}
        </div>

        <AdsMetricsGrid entity={entity} currency={account.currency} />
        <AdsResultTiles metrics={metrics} currency={account.currency} />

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

const AdsListRow: FC<{
  entity: AdsEntityInterface;
  onOpen: () => void;
  // a box for the bulk bar in front of it
  selectable?: boolean;
}> = ({ entity, onOpen, selectable }) => {
  const { account, levels } = useContext(AdsTableContext);
  const button = (
    <button
      type="button"
      onClick={onOpen}
      className={clsx(
        'w-full min-h-[56px] py-[10px] flex items-center gap-[12px] text-start rounded-[8px] hover:bg-boxHover',
        selectable ? 'pe-[12px] min-w-0' : 'px-[12px]'
      )}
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
  if (!selectable) {
    return button;
  }
  return (
    <div className="flex flex-col min-w-0">
      <div className="flex items-center min-w-0">
        <AdsRowCheckbox entity={entity} large />
        <div className="flex-1 min-w-0">{button}</div>
      </div>
      <div className="ps-[44px] pe-[12px]">
        <AdsRowFailed entityId={entity.id} />
      </div>
    </div>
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
  // the tab chosen on the page (adsViews)
  view: AdsView;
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
    view,
  } = props;
  const t = useT();
  const preview = useAdsCreativePreview(account, network);
  const edit = useAdsEntityEdit(account, levels, capabilities, onSent);
  const duplicate = useAdsEntityDuplicate(account, levels, onSent);
  const phone = useMediaQuery('(max-width: 1025px)');
  // every ad set or ad of the account, asked only while its view is open
  const adSets = useAdsEntities(
    account.id,
    'ADSET',
    view === 'ADSET' ? 'all' : '',
    range
  );
  const ads = useAdsEntities(
    account.id,
    'AD',
    view === 'AD' ? 'all' : '',
    range
  );
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<AdsStatusFilter>('live');
  const [sort, setSort] = useState<AdsSort>({
    key: 'spend',
    direction: 'desc',
  });
  // kept when a parent closes, so it opens the way it was
  const [expanded, setExpanded] = useState<string[]>([]);
  const [sheet, setSheet] = useState<AdsSheetItemInterface[]>([]);
  // the ids picked: the rows they stand for are read from what is shown now
  const [selection, setSelection] = useState<
    AdsTableContextInterface['selection']
  >({ level: 'CAMPAIGN', ids: [] });
  // the ad sets and ads shown under open rows, by the row they are under
  const [children, setChildren] = useState<
    Record<string, AdsEntityInterface[]>
  >({});
  const [result, setResult] = useState<AdsBulkResultInterface>();

  const level: AdsLevel = view === 'HISTORY' ? 'CAMPAIGN' : view;
  const list = view === 'ADSET' ? adSets : view === 'AD' ? ads : undefined;
  const source = useMemo(
    () => (level === 'CAMPAIGN' ? campaigns : list?.data || []),
    [level, campaigns, list?.data]
  );

  const toggle = useCallback((id: string) => {
    setExpanded((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    );
  }, []);

  const select = useCallback((entity: AdsEntityInterface, on: boolean) => {
    setSelection((current) => {
      const ids = (current.level === entity.level ? current.ids : []).filter(
        (id) => id !== entity.id
      );
      return { level: entity.level, ids: on ? [...ids, entity.id] : ids };
    });
  }, []);

  const showChildren = useCallback(
    (parentId: string, rows?: AdsEntityInterface[]) => {
      setChildren((current) => {
        const next = { ...current };
        if (rows) {
          next[parentId] = rows;
        } else {
          delete next[parentId];
        }
        return next;
      });
    },
    []
  );

  // the rows it couldn't send stay picked, to try them again
  const onResult = useCallback((outcome: AdsBulkResultInterface) => {
    setResult(outcome);
    setSelection((current) => ({
      level: current.level,
      ids: current.ids.filter((id) =>
        outcome.errors.some((item) => item.entityId === id)
      ),
    }));
  }, []);

  const clearSelection = useCallback(() => {
    setSelection({ level: 'CAMPAIGN', ids: [] });
    setResult(undefined);
  }, []);

  const failed = useMemo(
    () =>
      Object.fromEntries(
        (result?.errors || []).map((item) => [item.entityId, item.message])
      ),
    [result]
  );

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
      source.filter(
        (entity) =>
          filters[filter](adsDeliveryOf(entity)) &&
          (!words || entity.name.toLowerCase().includes(words))
      ),
      sort
    );
  }, [source, search, filter, sort]);

  // an ad set's campaign, where the tree doesn't show it
  const parentOf = useCallback(
    (entity: AdsEntityInterface) =>
      entity.level === 'ADSET'
        ? campaigns.find((campaign) => campaign.id === entity.parentId)
        : undefined,
    [campaigns]
  );

  // over every row of the view, so filtering doesn't move the columns
  const resultColumns = useMemo(
    () => ({
      results: source.some((row) => row.metrics?.results !== undefined),
      costPerResult: source.some(
        (row) => row.metrics?.costPerResult !== undefined
      ),
      roas: source.some((row) => row.metrics?.roas !== undefined),
    }),
    [source]
  );
  const columns =
    9 +
    Number(resultColumns.results) +
    Number(resultColumns.costPerResult) +
    Number(resultColumns.roas);

  // of the rows shown, never across ad accounts
  const totals = useMemo(() => {
    const measured = rows.filter((row) => row.metrics);
    if (measured.length < 2) {
      return undefined;
    }
    const sum = (value: (metrics: AdsMetricsInterface) => number) =>
      measured.reduce((total, row) => total + value(row.metrics!), 0);
    const spend = sum((metrics) => metrics.spend);
    const impressions = sum((metrics) => metrics.impressions);
    const clicks = sum((metrics) => metrics.clicks);
    // results add up only when every row counts the same thing the same way
    const first = measured[0].metrics!;
    const same = measured.every(
      (row) =>
        row.metrics!.results !== undefined &&
        row.metrics!.resultType === first.resultType &&
        row.metrics!.attribution?.label === first.attribution?.label
    );
    const results = same ? sum((metrics) => metrics.results!) : undefined;
    const valued = measured.every(
      (row) =>
        row.metrics!.conversionValue !== undefined ||
        row.metrics!.roas !== undefined
    );
    const value = valued
      ? sum(
          (metrics) => metrics.conversionValue ?? metrics.roas! * metrics.spend
        )
      : undefined;
    return {
      spend,
      impressions,
      clicks,
      ctr: impressions ? (clicks / impressions) * 100 : undefined,
      cpc: clicks ? spend / clicks : undefined,
      results: {
        spend,
        impressions,
        clicks,
        results,
        resultType: first.resultType,
        attribution: first.attribution,
      } as AdsMetricsInterface,
      costPerResult: results ? spend / results : undefined,
      roas: value !== undefined && spend ? value / spend : undefined,
    };
  }, [rows]);

  // the box in the Name header picks every row shown that can be picked
  const selectableRows = useMemo(
    () => rows.filter((row) => selectableOf(row, capabilities, byTarget)),
    [rows, capabilities, byTarget]
  );
  // the picked rows as they are now: a row hidden by the search or the
  // filter, under a closed row, or with a change on its way is left out
  const selected = useMemo(() => {
    const shown = new Map(
      [...rows, ...Object.values(children).flat()].map((row) => [row.id, row])
    );
    return selection.ids.flatMap((id) => {
      const row = shown.get(id);
      return row &&
        row.level === selection.level &&
        selectableOf(row, capabilities, byTarget)
        ? [row]
        : [];
    });
  }, [rows, children, selection, capabilities, byTarget]);
  const picked = useMemo(
    () => ({ level: selection.level, ids: selected.map((row) => row.id) }),
    [selection.level, selected]
  );
  const otherLevel = !!selected.length && selection.level !== level;
  const pickedShown = otherLevel
    ? 0
    : selectableRows.filter((row) => picked.ids.includes(row.id)).length;
  const selectAll = (on: boolean) =>
    setSelection((current) => {
      const shown = selectableRows.map((row) => row.id);
      const ids = (current.level === level ? current.ids : []).filter(
        (id) => !shown.includes(id)
      );
      return { level, ids: on ? [...ids, ...shown] : ids };
    });

  const context: AdsTableContextInterface = useMemo(
    () => ({
      account,
      campaigns,
      network,
      levels,
      capabilities,
      range,
      view: level,
      pending: byTarget,
      sort,
      expanded,
      toggle,
      columns,
      resultColumns,
      selection: picked,
      select,
      showChildren,
      failed,
      onSent,
      addAd,
      edit,
      duplicate,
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
      level,
      byTarget,
      sort,
      expanded,
      toggle,
      columns,
      resultColumns,
      picked,
      select,
      showChildren,
      failed,
      onSent,
      addAd,
      edit,
      duplicate,
      showChanges,
      showChange,
      preview,
    ]
  );

  const header = (
    key: AdsSortKey,
    label: string,
    start?: boolean,
    before?: ReactNode
  ) => {
    const active = sort.key === key;
    const button = (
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
    );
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
        {before ? (
          <div className="flex items-center gap-[6px]">
            {before}
            {button}
          </div>
        ) : (
          button
        )}
      </th>
    );
  };

  const selectAllBox = selectableRows.length ? (
    <label
      className={clsx(
        'shrink-0 w-[24px] h-[24px] flex items-center justify-center',
        otherLevel ? 'cursor-not-allowed' : 'cursor-pointer'
      )}
    >
      <input
        type="checkbox"
        checked={pickedShown === selectableRows.length}
        ref={(box) => {
          if (box) {
            box.indeterminate =
              !!pickedShown && pickedShown < selectableRows.length;
          }
        }}
        disabled={otherLevel}
        onChange={(event) => selectAll(event.target.checked)}
        aria-label={t('ads_select_all_shown', 'Select the {{count}} shown', {
          count: selectableRows.length,
        })}
        className="w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-[inherit] disabled:opacity-40"
      />
    </label>
  ) : (
    <span className="shrink-0 w-[24px]" aria-hidden="true" />
  );

  const resultHeaders = (
    <>
      {resultColumns.results && header('results', t('ads_results', 'Results'))}
      {resultColumns.costPerResult &&
        header('costPerResult', t('ads_cost_per_result', 'Cost per result'))}
      {resultColumns.roas && header('roas', t('ads_roas', 'ROAS'))}
    </>
  );

  // the search and filter of a list (the network's history has none)
  const toolbar: ReactNode = view !== 'HISTORY' && (
    <div className="flex items-center gap-[8px] flex-wrap">
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('ads_search_campaigns', 'Search {{level}}s', {
          level: levels[level].toLowerCase(),
        })}
        aria-label={t('ads_search_campaigns', 'Search {{level}}s', {
          level: levels[level].toLowerCase(),
        })}
        className="h-[36px] w-[240px] mobile:flex-1 mobile:w-auto rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[13px] outline-none focus:border-newTextColor/60"
      />
      <select
        value={filter}
        onChange={(event) => setFilter(event.target.value as AdsStatusFilter)}
        aria-label={t('ads_filter_by_status', 'Filter by status')}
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
      {!list?.isLoading && !list?.error && (
        <div
          role="status"
          className="ms-auto mobile:ms-0 text-[12px] text-textItemBlur"
        >
          {t('ads_showing_count', 'Showing {{shown}} of {{count}}', {
            shown: rows.length,
            count: source.length,
          })}
        </div>
      )}
    </div>
  );

  const body: ReactNode =
    view === 'HISTORY' ? (
      <AdsNetworkHistory
        account={account}
        network={network}
        levels={levels}
        range={range}
      />
    ) : list?.isLoading ? (
      <div className="flex justify-center py-[24px]">
        <LoadingComponent />
      </div>
    ) : list?.error ? (
      <div className="flex items-center gap-[8px] flex-wrap text-[14px] text-red-400 py-[8px]">
        {list.error.message}
        <button
          type="button"
          onClick={() => list.mutate()}
          className="underline text-newTextColor"
        >
          {t('try_again', 'Try again')}
        </button>
      </div>
    ) : !source.length ? (
      <div className="text-[14px] text-textItemBlur py-[16px]">
        {t('ads_no_children', 'No {{level}}s yet', {
          level: levels[level].toLowerCase(),
        })}
      </div>
    ) : !rows.length ? (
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
            selectable
            onOpen={() =>
              setSheet([
                {
                  entity,
                  parent: parentOf(entity),
                  list: level === 'CAMPAIGN' ? undefined : 'all',
                },
              ])
            }
          />
        ))}
      </div>
    ) : (
      <div
        role="region"
        aria-labelledby="ads-campaigns-caption"
        tabIndex={0}
        className="rounded-[12px] border border-newTableBorder bg-newTableHeader relative overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-btnPrimary"
      >
        <table className="w-full text-[13px]">
          <caption id="ads-campaigns-caption" className="sr-only">
            {t('ads_campaigns_of', '{{level}}s of {{account}}', {
              level: levels[level],
              account: account.name,
              interpolation: { escapeValue: false },
            })}
          </caption>
          <thead>
            <tr className="text-textItemBlur">
              {header('name', t('ads_name', 'Name'), true, selectAllBox)}
              <th
                scope="col"
                className="text-start font-[500] px-[16px] py-[10px]"
              >
                {t('ads_status', 'Status')}
              </th>
              {header('budget', t('ads_budget', 'Budget'))}
              {header('spend', t('ads_spend', 'Spend'))}
              {resultHeaders}
              {header('impressions', t('ads_impressions', 'Impressions'))}
              {header('clicks', t('ads_clicks', 'Clicks'))}
              {header('ctr', t('ads_ctr', 'CTR'))}
              {header('cpc', t('ads_cpc', 'Cost per click'))}
              <th scope="col" className="px-[8px] py-[10px]">
                <span className="sr-only">{t('ads_actions', 'Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-newTableBorder border-t border-newTableBorder">
            {rows.map((entity) => (
              <AdsEntityRow
                key={entity.id}
                entity={entity}
                depth={0}
                parent={parentOf(entity)}
              />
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
                {resultColumns.results && (
                  <td className="px-[16px] py-[10px] text-end tabular-nums">
                    <AdsResults metrics={totals.results} />
                  </td>
                )}
                {resultColumns.costPerResult && (
                  <td className="px-[16px] py-[10px] text-end tabular-nums">
                    {formatAdsMoney(totals.costPerResult, account.currency)}
                  </td>
                )}
                {resultColumns.roas && (
                  <td className="px-[16px] py-[10px] text-end tabular-nums">
                    {formatRoas(totals.roas)}
                  </td>
                )}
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
    );

  return (
    <AdsTableContext.Provider value={context}>
      <div className="flex flex-col gap-[8px]">
        {toolbar}
        {view !== 'HISTORY' && !!selected.length && (
          <AdsBulkBar
            account={account}
            network={network}
            level={selection.level}
            selected={selected}
            clear={clearSelection}
            onResult={onResult}
          />
        )}
        {view !== 'HISTORY' && !!result && (
          <AdsBulkNotice result={result} dismiss={() => setResult(undefined)} />
        )}
        {body}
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
