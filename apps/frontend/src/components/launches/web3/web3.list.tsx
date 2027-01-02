import { FC } from 'react';
import {
  Web3ProviderInterface,
  Web3ReconnectInterface,
} from '@gitroom/frontend/components/launches/web3/web3.provider.interface';
import { WrapcasterProvider } from '@gitroom/frontend/components/launches/web3/providers/wrapcaster.provider';
import { TelegramProvider } from '@gitroom/frontend/components/launches/web3/providers/telegram.provider';
import {
  MoltbookProvider,
  MoltbookReconnect,
} from '@gitroom/frontend/components/launches/web3/providers/moltbook.provider';
export const web3List: {
  identifier: string;
  component: FC<Web3ProviderInterface>;
  reconnect?: FC<Web3ReconnectInterface>;
}[] = [
  {
    identifier: 'telegram',
    component: TelegramProvider,
  },
  {
    identifier: 'wrapcast',
    component: WrapcasterProvider,
  },
  {
    identifier: 'moltbook',
    component: MoltbookProvider,
    reconnect: MoltbookReconnect,
  },
];
