'use client';

import React, { FC, useCallback, useState } from 'react';
import { Web3ProviderInterface } from '@gitroom/frontend/components/launches/web3/web3.provider.interface';
import { TopTitle } from '@gitroom/frontend/components/launches/helpers/top.title.component';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { Input } from '@gitroom/react/form/input';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const LineProvider: FC<Web3ProviderInterface> = (props) => {
  const { onComplete, nonce } = props;
  const { lineBotName } = useVariables();
  const modal = useModals();
  const [groupId, setGroupId] = useState('');
  const toaster = useToaster();
  const t = useT();

  const handleConnect = useCallback(() => {
    if (groupId.trim()) {
      onComplete(groupId.trim(), nonce);
    } else {
      toaster.show('Please enter a valid Group ID', 'warning');
    }
  }, [groupId, nonce, onComplete, toaster]);

  return (
    <div className="rounded-[4px] border border-customColor6 bg-sixth px-[16px] pb-[16px] relative w-[700px]">
      <TopTitle title={`Add LINE`} />
      <button
        className="outline-none absolute end-[20px] top-[20px] mantine-UnstyledButton-root mantine-ActionIcon-root hover:bg-tableBorder cursor-pointer mantine-Modal-close mantine-1dcetaa"
        type="button"
        onClick={() => modal.closeAll()}
      >
        <svg
          viewBox="0 0 15 15"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
        >
          <path
            d="M11.7816 4.03157C12.0062 3.80702 12.0062 3.44295 11.7816 3.2184C11.5571 2.99385 11.193 2.99385 10.9685 3.2184L7.50005 6.68682L4.03164 3.2184C3.80708 2.99385 3.44301 2.99385 3.21846 3.2184C2.99391 3.44295 2.99391 3.80702 3.21846 4.03157L6.68688 7.49999L3.21846 10.9684C2.99391 11.193 2.99391 11.557 3.21846 11.7816C3.44301 12.0061 3.80708 12.0061 4.03164 11.7816L7.50005 8.31316L10.9685 11.7816C11.193 12.0061 11.5571 12.0061 11.7816 11.7816C12.0062 11.557 12.0062 11.193 11.7816 10.9684L8.31322 7.49999L11.7816 4.03157Z"
            fill="currentColor"
            fillRule="evenodd"
            clipRule="evenodd"
          ></path>
        </svg>
      </button>
      <div className="justify-center items-center flex flex-col pt-[16px]">
        <div className="text-center mb-[16px]">
          <p className="mb-[8px]">
            {t('to_connect_line', 'To connect your LINE group:')}
          </p>
          <ol className="text-left text-sm space-y-[8px] mb-[16px]">
            <li>
              1.{' '}
              {t(
                'add_line_bot_to_group',
                `Add @${lineBotName || 'your LINE bot'} to your LINE group`
              )}
            </li>
            <li>
              2.{' '}
              {t(
                'get_group_id_from_webhook',
                'Get your Group ID from the LINE webhook event or use LINE Official Account Manager'
              )}
            </li>
            <li>
              3. {t('enter_group_id_below', 'Enter the Group ID below')}
            </li>
          </ol>
        </div>
        <div className="w-full">
          <Input
            label={t('line_group_id', 'LINE Group ID')}
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
            name="groupId"
            placeholder={t(
              'enter_line_group_id',
              'Enter your LINE Group ID (starts with C...)'
            )}
            disableForm={true}
          />
          <div className="mt-[16px]">
            <Button
              onClick={handleConnect}
              className="w-full bg-[#00B900] hover:bg-[#00A000]"
            >
              <div className="flex items-center justify-center gap-[8px]">
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 32 32"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M26.9231 12.7692C26.9231 7.84615 22.0769 4 16 4C9.92308 4 5.07692 7.84615 5.07692 12.7692C5.07692 17.2308 9.07692 20.8462 14.4615 21.5385C14.8462 21.6154 15.3846 21.7692 15.5385 22.0769C15.6923 22.3077 15.6154 22.6923 15.5385 22.9231L15.2308 24.3846C15.1538 24.7692 14.9231 25.5385 16 25.0769C17.0769 24.6154 22.3077 21.3846 24.8462 18.4615C26.4615 16.6923 26.9231 14.8462 26.9231 12.7692Z"
                    fill="white"
                  />
                </svg>
                <span>{t('connect_line', 'Connect LINE')}</span>
              </div>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
