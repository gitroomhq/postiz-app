'use client';

import { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useFormContext, useWatch } from 'react-hook-form';
import { useClickOutside } from '@mantine/hooks';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { AutomationModal } from '@gitroom/frontend/components/automations/automation.modal';
import { AutomationSummary } from '@gitroom/frontend/components/automations/automation.summary';
import { AutomationNote } from '@gitroom/frontend/components/automations/automation.note';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  DropdownArrowIcon,
  PlusIcon,
} from '@gitroom/frontend/components/ui/icons';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import {
  AutomationInterface,
  useAutomationRuns,
  useAutomations,
  useAutomationTypes,
} from '@gitroom/frontend/components/automations/use.automations';

const RunStat: FC<{ label: string; value: number; tone?: string }> = (
  props
) => {
  const { label, value, tone } = props;
  return (
    <div className="flex-1 flex flex-col gap-[2px] px-[10px] py-[8px] rounded-[8px] bg-newBgColorInner border border-newTableBorder">
      <div className="text-[11px] font-[500] uppercase tracking-[0.04em] text-textItemBlur">
        {label}
      </div>
      <div className={clsx('text-[16px] font-[600] tabular-nums', tone)}>
        {value}
      </div>
    </div>
  );
};

// The automation that answers the comments of the post on this channel, kept
// in the channel's settings form and saved on the post
export const AutomationSelect: FC = () => {
  const t = useT();
  const form = useFormContext();
  const modals = useModals();
  const { integration, value } = useIntegration();
  const existingData = useExistingData();
  const { data: types } = useAutomationTypes();
  const { data: automations, mutate } = useAutomations();
  const automationId: string =
    useWatch({ control: form.control, name: 'automationId' }) || '';
  const [open, setOpen] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const ref = useClickOutside(() => setOpen(false));

  const type = (types || []).find(
    (p) => p.identifier === integration?.identifier
  );

  // the actions the channel's permissions allow
  const allowed: string[] = (integration as any)?.automations || [];
  const blocked = (automation: AutomationInterface) =>
    [automation.reply.length ? 'reply' : '', automation.dm.length ? 'dm' : '']
      .filter(Boolean)
      .some((action) => !allowed.includes(action));

  const list = useMemo(
    () =>
      (automations || []).filter(
        (automation) =>
          automation.platform === integration?.identifier &&
          (automation.activated || automation.id === automationId)
      ),
    [automations, integration?.identifier, automationId]
  );
  const selected = list.find((p) => p.id === automationId);

  // the post this channel already has, to show who its automation reached
  const postId =
    existingData?.integration === integration?.id
      ? existingData?.posts?.[0]?.id
      : existingData?.siblings?.find((p) => p.integration === integration?.id)
          ?.posts?.[0]?.id;
  const { data: runs } = useAutomationRuns(
    postId && automationId ? postId : undefined
  );

  // an automation that runs on every post of this channel
  const channelAutomation = list.find(
    (automation) =>
      automation.activated &&
      (automation.channels || []).includes(integration?.id || '')
  );

  // the post does not tell people which word to comment
  const content = stripHtmlValidation(
    'none',
    value?.[0]?.content || ''
  ).toLowerCase();
  const missingKeyword =
    !!selected &&
    selected.trigger.match !== 'any' &&
    !!selected.trigger.keywords.length &&
    !!content.trim() &&
    !selected.trigger.keywords.some((p) => content.includes(p.toLowerCase()))
      ? selected.trigger.keywords[0]
      : '';

  const pick = useCallback(
    (id: string) => {
      form.setValue('automationId', id, { shouldDirty: true });
      setOpen(false);
    },
    [form]
  );

  const create = useCallback(() => {
    if (!type) {
      return;
    }
    setOpen(false);
    modals.openModal({
      title: t('create_automation', 'Create automation'),
      withCloseButton: true,
      size: '1040px',
      maxSize: '96vw',
      children: (
        <AutomationModal
          type={type}
          draft={{ scope: 'posts' }}
          reload={mutate}
          onSaved={pick}
        />
      ),
    });
  }, [type, mutate, pick]);

  if (!type) {
    return null;
  }

  const channels = integration
    ? [
        {
          id: integration.id,
          name: integration.name,
          picture: integration.picture,
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-[8px] py-[12px]">
      <input type="hidden" {...form.register('automationId')} />
      <div className="flex flex-col gap-[2px]">
        <div className="text-[14px] font-[500]">
          {t('automation', 'Automation')}
        </div>
        <div className="text-[13px] text-textItemBlur">
          {t(
            'automation_select_description',
            'Reply to comments on this post and send a private message to the people who comment.'
          )}
        </div>
      </div>

      <div
        className="relative"
        ref={ref}
        onKeyDown={(event) => {
          // the composer closes on Escape too
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="w-full flex items-center gap-[10px] min-h-[48px] px-[12px] py-[8px] rounded-[8px] border border-newTableBorder bg-newBgColorInner text-start hover:border-newTextColor/60"
        >
          <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
            {selected ? (
              <>
                <span className="text-[14px] font-[500] truncate">
                  {selected.name}
                </span>
                <AutomationSummary automation={selected} channels={channels} />
              </>
            ) : (
              <span className="text-[14px] text-textItemBlur">
                {t('no_automation', 'No automation')}
              </span>
            )}
          </div>
          <DropdownArrowIcon rotated={open} className="shrink-0" />
        </button>
        {open && (
          <div className="mt-[4px] flex flex-col p-[4px] rounded-[8px] border border-newTableBorder bg-newBgColorInner max-h-[320px] overflow-y-auto">
            <div className="flex flex-col">
              <button
                type="button"
                aria-pressed={!automationId}
                onClick={() => pick('')}
                className={clsx(
                  'w-full text-start px-[10px] min-h-[40px] rounded-[6px] text-[14px] hover:bg-boxHover',
                  !automationId && 'bg-boxHover'
                )}
              >
                {t('no_automation', 'No automation')}
              </button>
              {list.map((automation) => {
                const disabled =
                  blocked(automation) && automation.id !== automationId;
                return (
                  <button
                    type="button"
                    key={automation.id}
                    aria-pressed={automation.id === automationId}
                    disabled={disabled}
                    onClick={() => pick(automation.id)}
                    className={clsx(
                      'w-full text-start px-[10px] py-[8px] rounded-[6px] flex flex-col gap-[2px]',
                      disabled
                        ? 'opacity-50 cursor-not-allowed'
                        : 'hover:bg-boxHover',
                      automation.id === automationId && 'bg-boxHover'
                    )}
                  >
                    <span className="text-[14px] font-[500] truncate">
                      {automation.name}
                    </span>
                    <AutomationSummary
                      automation={automation}
                      channels={channels}
                    />
                    {disabled && (
                      <span className="text-[12px] text-textItemBlur">
                        {t(
                          'automation_needs_reconnect',
                          'Reconnect this channel to use it'
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="h-[1px] bg-newTableBorder my-[4px]" />
            <button
              type="button"
              onClick={create}
              className="w-full flex items-center gap-[6px] text-start px-[10px] min-h-[40px] rounded-[6px] text-[14px] font-[500] hover:bg-boxHover"
            >
              <PlusIcon size={14} />
              {t('create_a_new_automation', 'Create a new automation')}
            </button>
          </div>
        )}
      </div>

      {!!missingKeyword && (
        <div className="text-[13px] text-textItemBlur">
          {t(
            'automation_mention_keyword',
            'Tip: ask people to comment {{keyword}} in your post, so they know what to write.',
            {
              keyword: missingKeyword,
              interpolation: { escapeValue: false },
            }
          )}
        </div>
      )}
      {!automationId && !!channelAutomation && (
        <div className="text-[13px] text-textItemBlur">
          {t(
            'automation_channel_default',
            'Every post of this channel uses {{name}}',
            {
              name: channelAutomation.name,
              interpolation: { escapeValue: false },
            }
          )}
        </div>
      )}
      {!!selected && !selected.activated && (
        <AutomationNote>
          {t(
            'automation_selected_paused',
            'This automation is paused. Turn it on in Automations to answer the comments of this post.'
          )}
        </AutomationNote>
      )}
      {list.some(blocked) && (
        <AutomationNote>
          {t(
            'automation_reconnect_channel',
            'Reconnect this channel (preferences in the calendar) to allow automated replies and private messages.'
          )}
        </AutomationNote>
      )}

      {!!runs?.stats && (
        <div className="flex flex-col gap-[8px]">
          <div className="flex gap-[8px]">
            <RunStat label={t('run_sent', 'Sent')} value={runs.stats.sent} />
            <RunStat
              label={t('run_failed', 'Failed')}
              value={runs.stats.failed}
              tone={runs.stats.failed ? 'text-red-400' : undefined}
            />
            <RunStat
              label={t('run_waiting', 'Waiting')}
              value={runs.stats.queued}
            />
          </div>
          {!!runs.runs?.length && (
            <AutomationButton onClick={() => setShowRuns(!showRuns)}>
              {showRuns
                ? t('hide_details', 'Hide details')
                : t('show_details', 'Show details')}
            </AutomationButton>
          )}
        </div>
      )}
      {showRuns && !!runs?.runs?.length && (
        <ul className="flex flex-col divide-y divide-newTableBorder max-h-[240px] overflow-y-auto rounded-[8px] border border-newTableBorder">
          {runs.runs.map((run) => (
            <li
              key={run.id}
              className="flex flex-col gap-[2px] px-[10px] py-[8px] text-[13px] min-w-0"
            >
              <div className="flex gap-[8px] items-center min-w-0">
                <span
                  className={clsx(
                    'shrink-0 text-[11px] font-[600] uppercase tracking-[0.04em]',
                    run.status === 'SENT' && 'text-newTextColor',
                    run.status === 'FAILED' && 'text-red-400',
                    (run.status === 'SKIPPED' || run.status === 'QUEUED') &&
                      'text-textItemBlur'
                  )}
                >
                  {run.status === 'SENT'
                    ? t('run_sent', 'Sent')
                    : run.status === 'FAILED'
                    ? t('run_failed', 'Failed')
                    : run.status === 'SKIPPED'
                    ? t('run_skipped', 'Skipped')
                    : t('run_waiting', 'Waiting')}
                </span>
                <span className="font-[500] shrink-0">
                  {run.senderName || t('someone', 'Someone')}
                </span>
                <span className="truncate text-textItemBlur">{run.text}</span>
              </div>
              {!!run.reason && (
                <div className="text-[12px] text-textItemBlur break-words">
                  {run.reason}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
