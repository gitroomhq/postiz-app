'use client';

import React, { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import useCookie from 'react-use-cookie';
import { useRouter } from 'next/navigation';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { Slider } from '@gitroom/react/form/slider';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { SVGLine } from '@gitroom/frontend/components/launches/launches.component';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { AutomationModal } from '@gitroom/frontend/components/automations/automation.modal';
import {
  AutomationInterface,
  AutomationTypeInterface,
  useAutomations,
  useAutomationTypes,
} from '@gitroom/frontend/components/automations/use.automations';

const AutomationCard: FC<{
  automation: AutomationInterface;
  edit: () => void;
  reload: () => void;
}> = (props) => {
  const { automation, edit, reload } = props;
  const fetch = useFetch();
  const toaster = useToaster();
  const t = useT();

  const changeActivation = useCallback(
    async (status: 'on' | 'off') => {
      await fetch(`/automations/${automation.id}/activate`, {
        method: 'PUT',
        body: JSON.stringify({ status: status === 'on' }),
      });
      reload();
    },
    [automation.id, reload]
  );

  const deleteAutomation = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'are_you_sure_you_want_to_delete',
          `Are you sure you want to delete ${automation.name}?`,
          { name: automation.name }
        )
      ))
    ) {
      return;
    }

    await fetch(`/automations/${automation.id}`, { method: 'DELETE' });
    toaster.show(t('automation_deleted', 'Automation deleted'), 'success');
    reload();
  }, [automation, reload]);

  const trigger =
    automation.trigger.match === 'any'
      ? t('every_comment', 'Every comment')
      : automation.trigger.keywords.join(', ');

  const sends = [
    automation.reply.length ? t('public_reply', 'Public reply') : '',
    automation.dm.length ? t('private_message', 'Private message') : '',
  ]
    .filter(Boolean)
    .join(' + ');

  return (
    <div className="flex flex-col gap-[12px] p-[16px] bg-newTableHeader rounded-[8px] min-w-0">
      <div className="flex items-center gap-[12px]">
        <div className="text-[16px] font-[600] flex-1 truncate">
          {automation.name}
        </div>
        <Slider
          value={automation.activated ? 'on' : 'off'}
          onChange={changeActivation}
          fill={true}
        />
      </div>
      <div className="flex flex-col gap-[4px] text-[14px] min-w-0">
        <div className="truncate">
          <span className="text-textItemBlur">{t('trigger', 'Trigger')}: </span>
          {trigger}
        </div>
        <div className="truncate">
          <span className="text-textItemBlur">{t('sends', 'Sends')}: </span>
          {sends}
        </div>
        <div className="truncate">
          <span className="text-textItemBlur">
            {t('automation_runs_on', 'Runs on')}:{' '}
          </span>
          {automation.channels?.length
            ? t(
                'automation_every_post_of_channels',
                'Every post of {{count}} channels',
                {
                  count: automation.channels.length,
                }
              )
            : t('automation_picked_posts', 'The posts it is picked for')}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-[1px] rounded-[8px] overflow-hidden bg-newTableBorder">
        <div className="flex flex-col gap-[2px] p-[12px] bg-newBgColorInner">
          <div className="text-[12px] font-[500] uppercase tracking-[0.04em] text-textItemBlur">
            {t('reached_30_days', 'Reached, 30 days')}
          </div>
          <div className="text-[20px] font-[600] tabular-nums">
            {automation.stats.sent}
          </div>
        </div>
        <div className="flex flex-col gap-[2px] p-[12px] bg-newBgColorInner">
          <div className="text-[12px] font-[500] uppercase tracking-[0.04em] text-textItemBlur">
            {t('failed', 'Failed')}
          </div>
          <div
            className={clsx(
              'text-[20px] font-[600] tabular-nums',
              !!automation.stats.failed && 'text-red-400'
            )}
          >
            {automation.stats.failed}
          </div>
        </div>
      </div>
      <div className="flex gap-[8px]">
        <Button className="flex-1" onClick={edit}>
          {t('edit', 'Edit')}
        </Button>
        <Button secondary={true} onClick={deleteAutomation}>
          {t('delete', 'Delete')}
        </Button>
      </div>
    </div>
  );
};

const AutomationsList: FC<{
  type: AutomationTypeInterface;
  automations: AutomationInterface[];
  needsReconnect: boolean;
  reload: () => void;
}> = (props) => {
  const { type, automations, needsReconnect, reload } = props;
  const modals = useModals();
  const t = useT();

  const openAutomation = useCallback(
    (automation?: AutomationInterface) => () => {
      modals.openModal({
        title: automation
          ? t('edit_automation', 'Edit automation')
          : t('create_automation', 'Create automation'),
        withCloseButton: true,
        size: '600px',
        children: (
          <AutomationModal
            type={type}
            automation={automation}
            reload={reload}
          />
        ),
      });
    },
    [type, reload]
  );

  return (
    <div className="flex-1 flex flex-col gap-[16px]">
      <div className="flex items-center justify-between gap-[12px] mobile:flex-col mobile:items-stretch">
        <div className="flex flex-col min-w-0">
          <div className="text-[18px] font-[600] truncate">
            {type.name.split('\n')[0]}
          </div>
          <div className="text-[13px] text-textItemBlur">
            {t(
              'automations_description',
              'Reply to comments and send private messages automatically. Pick the automation of a post when you schedule it.'
            )}
          </div>
        </div>
        <Button onClick={openAutomation()}>
          {t('create_automation', 'Create automation')}
        </Button>
      </div>
      {needsReconnect && (
        <div className="text-[14px] text-orange-400 border border-orange-400/40 rounded-[8px] p-[12px]">
          {t(
            'automations_reconnect_channel',
            'Some of your channels were connected before automations. Reconnect them from the calendar (channel preferences) to allow replies and private messages.'
          )}
        </div>
      )}
      {!automations.length ? (
        <div className="flex flex-col gap-[12px] items-center justify-center text-center py-[60px] text-textItemBlur">
          <div className="text-[16px]">
            {t(
              'no_automations_yet',
              'No automations yet. Create one, then pick it on a post: everyone who comments a keyword gets your reply and your message.'
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 tablet:grid-cols-2 mobile:grid-cols-1 gap-[16px]">
          {automations.map((automation) => (
            <AutomationCard
              key={automation.id}
              automation={automation}
              edit={openAutomation(automation)}
              reload={reload}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const Automations = () => {
  const t = useT();
  const router = useRouter();
  const [current, setCurrent] = useState(0);
  const [collapseMenu, setCollapseMenu] = useCookie('collapseMenu', '0');
  const { data: types, isLoading: typesLoading } = useAutomationTypes();
  const { data: channels, isLoading: channelsLoading } = useIntegrationList();
  const { data: automations, mutate } = useAutomations();
  const user = useUser();
  const { billingEnabled } = useVariables();

  // only the platforms the organization has a channel of
  const platforms = useMemo(
    () =>
      (types || []).filter((type) =>
        (channels || []).some(
          (channel: any) => channel.identifier === type.identifier
        )
      ),
    [types, channels]
  );

  const currentPlatform = platforms[current] || platforms[0];

  const needsReconnect = useMemo(
    () =>
      !!currentPlatform &&
      (channels || []).some(
        (channel: any) =>
          channel.identifier === currentPlatform.identifier &&
          !channel.disabled &&
          currentPlatform.actions.some(
            (action) => !(channel.automations || []).includes(action.type)
          )
      ),
    [channels, currentPlatform]
  );

  if (typesLoading || channelsLoading) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  // the plan has no automations, creating one would only fail
  if (billingEnabled && user && !user.tier?.automation_runs) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center text-center">
        <div className="text-[24px]">
          {t(
            'automations_need_a_plan',
            'Automations are part of the paid plans'
          )}
        </div>
        <Button onClick={() => router.push('/billing')}>
          {t('upgrade', 'Upgrade')}
        </Button>
      </div>
    );
  }

  if (!currentPlatform) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center text-center">
        <div className="text-[24px]">
          {t(
            'automations_need_a_channel',
            'Connect a channel that supports automations to start using them'
          )}
        </div>
        <Button onClick={() => router.push('/launches')}>
          {t(
            'go_to_the_calendar_to_add_channels',
            'Go to the calendar to add channels'
          )}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 gap-[1px] mobile:flex-col">
      <div
        className={clsx(
          'bg-newBgColorInner p-[20px] mobile:p-[12px] flex flex-col gap-[15px] transition-all',
          collapseMenu === '1'
            ? 'group sidebar w-[100px] mobile:w-full'
            : 'w-[260px] mobile:w-full'
        )}
      >
        <div className="flex items-center mobile:hidden">
          <h2 className="group-[.sidebar]:hidden flex-1 text-[20px] font-[500]">
            {t('platforms', 'Platforms')}
          </h2>
          <div
            onClick={() => setCollapseMenu(collapseMenu === '1' ? '0' : '1')}
            className="group-[.sidebar]:rotate-[180deg] group-[.sidebar]:mx-auto text-btnText bg-btnSimple rounded-[6px] w-[24px] h-[24px] flex items-center justify-center cursor-pointer select-none"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="7"
              height="13"
              viewBox="0 0 7 13"
              fill="none"
            >
              <path
                d="M6 11.5L1 6.5L6 1.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>
        <div className="flex gap-[15px] mobile:gap-[12px] flex-col mobile:flex-row mobile:overflow-x-auto">
          {platforms.map((platform, index) => (
            <div
              key={platform.identifier}
              onClick={() => setCurrent(index)}
              className={clsx(
                'flex gap-[8px] items-center group/profile hover:bg-boxHover rounded-e-[8px] mobile:shrink-0',
                currentPlatform.identifier !== platform.identifier &&
                  'opacity-20 hover:opacity-100 cursor-pointer'
              )}
            >
              <div className="relative flex items-center gap-[8px]">
                <div className="h-full w-[4px] -ms-[12px] rounded-s-[3px] opacity-0 group-hover/profile:opacity-100 transition-opacity mobile:hidden">
                  <SVGLine />
                </div>
                <SafeImage
                  src={`/icons/platforms/${platform.identifier}.png`}
                  className="rounded-[8px]"
                  alt={platform.identifier}
                  width={36}
                  height={36}
                />
              </div>
              <div className="flex-1 overflow-hidden group-[.sidebar]:hidden">
                <div className="whitespace-nowrap text-ellipsis overflow-hidden">
                  {platform.name.split('\n')[0]}
                </div>
                {!!platform.name.split('\n')[1] && (
                  <div className="text-[12px] opacity-60 whitespace-nowrap text-ellipsis overflow-hidden">
                    {platform.name.split('\n')[1]}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="bg-newBgColorInner flex-1 min-w-0 flex flex-col p-[20px] mobile:p-[12px]">
        <AutomationsList
          key={currentPlatform.identifier}
          type={currentPlatform}
          automations={(automations || []).filter(
            (automation) => automation.platform === currentPlatform.identifier
          )}
          needsReconnect={needsReconnect}
          reload={mutate}
        />
      </div>
    </div>
  );
};
