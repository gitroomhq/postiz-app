import React, { FC, useCallback, useEffect, useMemo } from 'react';
import { HttpStatusCode } from 'axios';
import { useRouter, useSearchParams } from 'next/navigation';
import { TopTitle } from '@gitroom/frontend/components/launches/helpers/top.title.component';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import dayjs from 'dayjs';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
export const Null: FC<{
  onSave: (data: any) => Promise<void>;
  existingId: string[];
}> = () => null;
export const ContinueProvider: FC = () => {
  const { mutate } = useSWRConfig();
  const fetch = useFetch();
  const searchParams = useSearchParams();
  const added = searchParams.get('added');
  const continueId = searchParams.get('continue');
  const router = useRouter();
  const user = useUser();
  const load = useCallback(async (path: string) => {
    const list = (await (await fetch(path)).json()).integrations;
    return list;
  }, []);
  const { data: integrations, isLoading } = useSWR('/integrations/list', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: [],
  });
  const refreshList = useCallback(() => {
    mutate('/integrations/list');
    const url = new URL(window.location.href);
    url.searchParams.delete('added');
    url.searchParams.delete('continue');
    router.push(url.toString());
  }, []);
  const Provider = useMemo(() => {
    if (!added) {
      return Null;
    }
    return (
      continueProviderList[added as keyof typeof continueProviderList] || Null
    );
  }, [added]);

  // the modal reads the list once, when it opens
  if (!added || !continueId || !integrations || isLoading) {
    return null;
  }

  return (
    <ContinueModal
      refreshList={refreshList}
      added={added}
      continueId={continueId}
      integrations={integrations.map((p: any) => p.internalId)}
      channelQuota={{
        // counted like the channel limit check, without this login's slot
        used: integrations.filter((p: any) => !p.refreshNeeded).length - 1,
        total: user?.totalChannels || 0,
      }}
      provider={Provider}
    />
  );
};

const ModalContent: FC<{
  continueId: string;
  added: any;
  provider: any;
  closeModal: () => void;
  integrations: string[];
  channelQuota: { used: number; total: number };
}> = ({
  continueId,
  added,
  provider: Provider,
  closeModal,
  integrations,
  channelQuota,
}) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const t = useT();

  const onSave = useCallback(
    async (data: any) => {
      const response = await fetch(
        `/integrations/provider/${continueId}/connect`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
      if (
        response.status !== HttpStatusCode.Ok &&
        response.status !== HttpStatusCode.Created
      ) {
        if (response.status !== HttpStatusCode.PaymentRequired) {
          const errorData = await response.json().catch(() => ({}));
          toaster.show(
            errorData.message || 'Failed to save channel configuration',
            'warning'
          );
        }
        closeModal();
        return;
      }
      if (data?.pages) {
        const { failed } = await response.json().catch(() => ({}));
        if (failed?.length) {
          toaster.show(
            t(
              'some_pages_could_not_be_added',
              '{{count}} of the selected pages could not be added: {{error}}',
              {
                count: failed.length,
                error: failed[0].error,
                interpolation: { escapeValue: false },
              }
            ),
            'warning'
          );
        }
      }
      closeModal();
    },
    [continueId, closeModal, toaster, t]
  );

  return (
    <IntegrationContext.Provider
      value={{
        date: newDayjs(),
        value: [],
        allIntegrations: [],
        integration: {
          editor: 'normal',
          additionalSettings: '',
          display: '',
          time: [
            {
              time: 0,
            },
          ],
          id: continueId,
          type: '',
          name: '',
          picture: '',
          inBetweenSteps: true,
          changeNickName: false,
          changeProfilePicture: false,
          identifier: added,
        },
      }}
    >
      <Provider
        onSave={onSave}
        existingId={integrations}
        allowMultiple={!!channelQuota.total}
        maxNew={Math.max(1, channelQuota.total - channelQuota.used)}
        connectedIds={integrations}
        channelQuota={channelQuota}
      />
    </IntegrationContext.Provider>
  );
};

const ContinueModal: FC<{
  continueId: string;
  added: any;
  provider: any;
  integrations: string[];
  channelQuota: { used: number; total: number };
  refreshList: () => void;
}> = (props) => {
  const modals = useModals();

  useEffect(() => {
    modals.openModal({
      title: 'Configure Channel',
      children: (close) => (
        <ModalContent
          {...props}
          closeModal={() => {
            props.refreshList();
            close();
          }}
        />
      ),
    });
  }, []);

  return null;
};
