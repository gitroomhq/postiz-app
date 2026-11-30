'use client';

import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useFormContext, useWatch } from 'react-hook-form';
import Link from 'next/link';
import { Select } from '@gitroom/react/form/select';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import {
  AutomationInterface,
  useAutomationRuns,
  useAutomations,
  useAutomationTypes,
} from '@gitroom/frontend/components/automations/use.automations';

// The automation that answers the comments of the post on this channel, kept
// in the channel's settings form and saved on the post
export const AutomationSelect: FC = () => {
  const t = useT();
  const form = useFormContext();
  const { integration } = useIntegration();
  const existingData = useExistingData();
  const { data: types } = useAutomationTypes();
  const { data: automations } = useAutomations();
  const automationId = useWatch({
    control: form.control,
    name: 'automationId',
  });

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

  // the post this channel already has, to show who its automation reached
  const postId =
    existingData?.integration === integration?.id
      ? existingData?.posts?.[0]?.id
      : existingData?.siblings?.find((p) => p.integration === integration?.id)
          ?.posts?.[0]?.id;
  const { data: runs } = useAutomationRuns(
    postId && automationId ? postId : undefined
  );
  const [showRuns, setShowRuns] = useState(false);

  // an automation that runs on every post of this channel
  const channelAutomation = list.find(
    (automation) =>
      automation.activated &&
      (automation.channels || []).includes(integration?.id || '')
  );

  if (!type) {
    return null;
  }

  if (!list.length) {
    return (
      <div className="flex flex-col gap-[6px] py-[12px] text-[14px]">
        <div>{t('automation', 'Automation')}</div>
        <div className="text-[13px] text-textItemBlur">
          {t(
            'no_automation_for_channel',
            'Reply to comments and send private messages automatically.'
          )}{' '}
          <Link href="/automations" className="underline">
            {t('create_an_automation', 'Create an automation')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[6px] py-[12px]">
      <Select
        label={t('automation', 'Automation')}
        name="automationId"
        hideErrors={true}
      >
        <option value="">{t('no_automation', 'No automation')}</option>
        {list.map((automation) => (
          <option
            key={automation.id}
            value={automation.id}
            disabled={blocked(automation) && automation.id !== automationId}
          >
            {automation.name}
          </option>
        ))}
      </Select>
      {!automationId && !!channelAutomation && (
        <div className="text-[13px] text-textItemBlur">
          {t(
            'automation_channel_default',
            'Every post of this channel uses {{name}}',
            { name: channelAutomation.name }
          )}
        </div>
      )}
      {list.some(blocked) && (
        <div className="text-[13px] text-orange-400">
          {t(
            'automation_reconnect_channel',
            'Reconnect this channel (preferences in the calendar) to allow automated replies and private messages.'
          )}
        </div>
      )}
      {!!runs?.stats && (
        <div className="text-[13px] text-textItemBlur flex gap-[8px] flex-wrap">
          <span>
            {t(
              'automation_post_stats',
              'Reached {{sent}} people, {{failed}} failed, {{queued}} waiting',
              {
                sent: runs.stats.sent,
                failed: runs.stats.failed,
                queued: runs.stats.queued,
              }
            )}
          </span>
          {!!runs.runs?.length && (
            <span
              className="underline cursor-pointer"
              onClick={() => setShowRuns(!showRuns)}
            >
              {showRuns
                ? t('hide_details', 'Hide details')
                : t('show_details', 'Show details')}
            </span>
          )}
        </div>
      )}
      {showRuns && !!runs?.runs?.length && (
        <div className="flex flex-col gap-[6px] max-h-[220px] overflow-y-auto border border-newTableBorder rounded-[8px] p-[8px]">
          {runs.runs.map((run) => (
            <div key={run.id} className="flex flex-col text-[12px] min-w-0">
              <div className="flex gap-[6px] items-center min-w-0">
                <span
                  className={clsx(
                    'shrink-0 font-[600]',
                    run.status === 'SENT' && 'text-green-500',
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
                <span className="truncate">
                  {run.senderName || t('someone', 'Someone')}: {run.text}
                </span>
              </div>
              {!!run.reason && (
                <div className="text-textItemBlur break-words">
                  {run.reason}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
