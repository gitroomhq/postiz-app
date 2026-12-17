'use client';

import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import { Web3ProviderInterface } from '@gitroom/frontend/components/launches/web3/web3.provider.interface';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { timer } from '@gitroom/helpers/utils/timer';
import { Input } from '@gitroom/react/form/input';
import { Button } from '@gitroom/react/form/button';
import copy from 'copy-to-clipboard';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import useSWR from 'swr';
import clsx from 'clsx';

interface TelegramLink {
  url: string;
  qrCode: string;
}

const TelegramIcon: FC = () => (
  <svg
    width="51"
    height="22"
    viewBox="0 0 72 63"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M71.85 3.00001L60.612 60.378C60.612 60.378 60.129 63 56.877 63C55.149 63 54.258 62.178 54.258 62.178L29.916 41.979L18.006 35.976L2.721 31.911C2.721 31.911 0 31.125 0 28.875C0 27 2.799 26.106 2.799 26.106L66.747 0.70201C66.747 0.70201 68.7 -0.00299041 70.125 9.58803e-06C71.001 9.58803e-06 72 0.37501 72 1.50001C72 2.25001 71.85 3.00001 71.85 3.00001Z"
      fill="white"
    />
    <path
      d="M39.0005 49.5147L28.7225 59.6367C28.7225 59.6367 28.2755 59.9817 27.6785 59.9967C27.4715 60.0027 27.2495 59.9697 27.0215 59.8677L29.9135 41.9727L39.0005 49.5147Z"
      fill="#B0BEC5"
    />
    <path
      d="M59.691 12.5877C59.184 11.9277 58.248 11.8077 57.588 12.3087L18 35.9997C18 35.9997 24.318 53.6757 25.281 56.7357C26.247 59.7987 27.021 59.8707 27.021 59.8707L29.913 41.9757L59.409 14.6877C60.069 14.1867 60.192 13.2477 59.691 12.5877Z"
      fill="#CFD8DC"
    />
  </svg>
);

const useTelegramLinks = () => {
  const fetch = useFetch();
  return useSWR<{
    username: string;
    channel: TelegramLink;
    group: TelegramLink;
  }>(
    '/integrations/telegram/links',
    async () => {
      return (await fetch('/integrations/telegram/links')).json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    }
  );
};
export const TelegramProvider: FC<Web3ProviderInterface> = (props) => {
  const { onComplete, nonce } = props;
  const [pairWord, state] = nonce.split('||');
  const { telegramBotName } = useVariables();
  const fetch = useFetch();
  const word = useRef(pairWord);
  const stop = useRef(false);
  const run = useRef(0);
  const [step, setStep] = useState(false);
  const [tab, setTab] = useState<'channel' | 'group'>('channel');
  const [slow, setSlow] = useState(false);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { data: links, isLoading } = useTelegramLinks();
  const toaster = useToaster();
  async function* load() {
    let id = '';
    while (true) {
      const data = await (
        await fetch(
          `/integrations/telegram/updates?word=${word.current}${
            id ? `&id=${id}` : ''
          }`
        )
      ).json();
      if (data.lastChatId) {
        id = data.lastChatId;
      }
      yield data;
    }
  }
  const t = useT();

  const loadAll = async () => {
    stop.current = false;
    const current = ++run.current;
    setStep(true);
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setSlow(true), 60000);
    const generator = load();
    for await (const data of generator) {
      if (stop.current || current !== run.current) {
        return;
      }
      if (data.chatId) {
        onComplete(data.chatId, state);
        return;
      }
      await timer(2000);
    }
  };
  const back = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    run.current++;
    clearTimeout(slowTimer.current);
    setSlow(false);
    setStep(false);
  }, []);
  const copyText = useCallback(() => {
    copy(`/connect ${word.current}`);
    toaster.show('Copied to clipboard', 'success');
  }, []);
  useEffect(() => {
    return () => {
      stop.current = true;
      clearTimeout(slowTimer.current);
    };
  }, []);
  return (
    <>
      <div
        className={clsx(
          'justify-center items-center flex flex-col',
          (step || !links?.[tab]?.url) && 'pt-[16px]'
        )}
      >
        {!step && !!links?.[tab]?.url && (
          <div className="flex flex-col gap-[16px] pb-[4px] w-full">
            <div className="flex w-full">
              {(['channel', 'group'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={clsx(
                    'flex-1 cursor-pointer h-[40px] text-[14px] font-[500] border-b-[2px] transition-colors',
                    tab === m
                      ? 'border-[#612BD3] text-textColor'
                      : 'border-transparent text-textColor opacity-60 hover:opacity-100'
                  )}
                  onClick={() => setTab(m)}
                >
                  {m === 'channel'
                    ? t('telegram_channel_tab', 'Channel')
                    : t('telegram_group_tab', 'Group')}
                </button>
              ))}
            </div>
            <div className="flex flex-col items-center gap-[10px]">
              <div className="text-[12px] opacity-70">
                {t('telegram_option_qr', 'Scan the QR code with your phone')}
              </div>
              <img
                src={links[tab].qrCode}
                alt=""
                className="w-[200px] h-[200px] rounded-[8px] bg-white"
              />
            </div>
            <div className="flex items-center gap-[12px] w-full text-[12px]">
              <div className="flex-1 h-[1px] bg-textColor opacity-30" />
              <div className="opacity-70">{t('or', 'or')}</div>
              <div className="flex-1 h-[1px] bg-textColor opacity-30" />
            </div>
            <div className="flex flex-col items-center gap-[10px]">
              <div className="text-[12px] opacity-70">
                {t(
                  'telegram_option_link',
                  'Open the link on a device where Telegram is installed'
                )}
              </div>
              <div
                className="cursor-pointer bg-[#2EA6DD] h-[44px] px-[16px] rounded-[4px] flex justify-center items-center text-white gap-[4px]"
                onClick={() => window.open(links[tab].url, '_blank')}
              >
                <TelegramIcon />
                <div>{t('telegram_open_in_telegram', 'Open in Telegram')}</div>
              </div>
            </div>
            <div className="flex items-center gap-[12px] w-full text-[12px]">
              <div className="flex-1 h-[1px] bg-textColor opacity-30" />
              <div className="opacity-70">{t('or', 'or')}</div>
              <div className="flex-1 h-[1px] bg-textColor opacity-30" />
            </div>
            <div className="flex flex-col items-center gap-[10px]">
              <div className="text-[12px] flex items-center gap-[6px]">
                <span className="opacity-70">
                  {tab === 'channel'
                    ? t(
                        'telegram_option_search_channel',
                        'Search for the bot in Telegram and add it as an admin of your channel'
                      )
                    : t(
                        'telegram_option_search_group',
                        'Search for the bot in Telegram and add it as an admin of your group'
                      )}
                </span>
                <span
                  data-tooltip-id="tooltip"
                  data-tooltip-content={t(
                    'telegram_search_risk',
                    'Make sure the bot you add has exactly the username shown here.\nAdding any other bot gives a third party access to your channel or group.'
                  )}
                  className="cursor-help flex"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                  >
                    <path
                      d="M12 3L22 20H2L12 3Z"
                      fill="#FFC107"
                      stroke="#FFC107"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M12 10V14.5M12 17.5V17.6"
                      stroke="#1A1919"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
              </div>
              <strong>@{links.username}</strong>
            </div>
            <div className="flex justify-end pt-[8px]">
              <Button onClick={loadAll}>
                {t('telegram_bot_added', 'I added the bot, continue')} →
              </Button>
            </div>
          </div>
        )}
        {!isLoading && !links?.[tab]?.url && (
          <div>
            {t('please_add', 'Please add')} <strong>@{telegramBotName}</strong>{' '}
            {t(
              'to_your_telegram_group_channel_and_click_here',
              'to your\n          telegram group / channel and click here:'
            )}
          </div>
        )}
        {!step ? (
          <div
            className={clsx(
              'w-full mt-[16px]',
              (isLoading || links?.[tab]?.url) && 'hidden'
            )}
            onClick={loadAll}
          >
            <div
              className={`cursor-pointer bg-[#2EA6DD] h-[44px] rounded-[4px] flex justify-center items-center text-white gap-[4px]`}
            >
              <TelegramIcon />
              <div>{t('connect_telegram', 'Connect Telegram')}</div>
            </div>
          </div>
        ) : (
          <div className="w-full text-center" onClick={copyText}>
            {t(
              'please_add_the_following_command_in_your_chat',
              'Please add the following command in your chat:'
            )}
            <div className="mt-[16px] flex">
              <div className="flex-1">
                <Input
                  label=""
                  value={`/connect ${word.current}`}
                  readOnly
                  name=""
                  disableForm={true}
                />
              </div>
              <Button>{t('copy', 'Copy')}</Button>
            </div>
            {!!links?.[tab]?.url && (
              <div
                className="mt-[16px] cursor-pointer text-sm underline"
                onClick={back}
              >
                {t('back', 'Back')}
              </div>
            )}
            {slow && (
              <div className="mt-[16px] text-sm opacity-70">
                {t(
                  'telegram_still_waiting',
                  'Still waiting? Check that the bot is an admin of the chat where you posted the command.'
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};
