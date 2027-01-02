'use client';

import { FC, useCallback, useEffect, useMemo, useState } from 'react';
import { HttpStatusCode } from 'axios';
import { useRouter } from 'next/navigation';
import {
  Redirect,
  useRedirect,
} from '@gitroom/frontend/components/layout/redirect';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { ToolTip } from '@gitroom/frontend/components/layout/top.tip';
import { Row } from '@gitroom/frontend/components/launches/connect.link';
import {
  ReconnectPage,
  reconnectPagePath,
} from '@gitroom/frontend/components/launches/reconnect.suggested';
import useSWR from 'swr';

interface TwoStepState {
  integrationId: string;
  onboarding: boolean;
  pages: any[];
  returnURL?: string;
  multiAdd?: boolean;
  maxNew?: number;
}

interface SuccessState {
  message: string;
}

// This browser did not ask for the connection: where the channel goes
interface ConfirmState {
  platform: string;
  workspace: string;
}

const failedReturnURL = (returnURL: string, provider: string, msg: string) =>
  `${returnURL}${
    returnURL.includes('?') ? '&' : '?'
  }failed=${provider}&msg=${encodeURIComponent(msg)}`;

const useSelf = (logged: boolean) => {
  const fetch = useFetch();
  return useSWR(logged ? '/user/self' : null, async (path: string) =>
    (await fetch(path)).json()
  );
};

const useChannelList = (logged: boolean) => {
  const fetch = useFetch();
  return useSWR(
    logged ? '/integrations/list' : null,
    async (path: string) => (await (await fetch(path)).json()).integrations
  );
};

export const ContinueIntegration: FC<{
  provider: string;
  searchParams: any;
  logged: boolean;
}> = (props) => {
  const { provider, searchParams, logged } = props;
  const { push } = useRouter();
  const redirect = useRedirect();
  const t = useT();
  const fetch = useFetch();
  const { extensionId, backendUrl } = useVariables();
  const [error, setError] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorReturnURL, setErrorReturnURL] = useState<string | null>(null);
  const [twoStepState, setTwoStepState] = useState<TwoStepState | null>(null);
  const [successState, setSuccessState] = useState<SuccessState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { data: self } = useSelf(logged);
  // loaded once the login's row exists, to tell it is in this workspace
  const { data: channels } = useChannelList(logged && !!twoStepState);

  // Helper to handle navigation - redirects if logged or returnURL exists, otherwise shows inline
  const navigateOrShow = useCallback(
    (path: string, returnURL: string | undefined, successMessage: string) => {
      if (returnURL) {
        // If returnURL exists, always redirect to it with the path params
        const params = path.includes('?') ? path.split('?')[1] : '';
        // a returnURL of the public API may carry its own query string
        const separator = returnURL.includes('?') ? '&' : '?';
        redirect(params ? `${returnURL}${separator}${params}` : returnURL);
      } else if (logged) {
        // If logged in without returnURL, use normal navigation
        push(path);
      } else {
        // If not logged in without returnURL, show success inline
        setSuccessState({ message: successMessage });
      }
    },
    [logged, push, redirect]
  );
  const modifiedParams = useMemo(() => {
    if (provider === 'mewe') {
      return {
        state: searchParams.state || '',
        code: searchParams.loginRequestToken || '',
        refresh: searchParams.refresh || '',
      };
    }
    if (provider === 'x') {
      return {
        // a sign-in cancelled on X comes back with only `denied`, the oauth_token
        state:
          searchParams.oauth_token ||
          searchParams.denied ||
          searchParams.state ||
          '',
        code: searchParams.oauth_verifier || searchParams.code || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'tiktok-business') {
      // The TikTok Business API redirects back with `auth_code` instead of `code`
      return {
        state: searchParams.state || '',
        code: searchParams.auth_code || searchParams.code || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'vk') {
      return {
        ...searchParams,
        state: searchParams.state || '',
        code: searchParams.code + '&&&&' + searchParams.device_id,
      };
    }

    if (provider === 'mewe') {
      const hash =
        typeof window !== 'undefined' ? window.location.hash.substring(1) : '';
      const hashParams = new URLSearchParams(hash);
      return {
        state: hashParams.get('state') || searchParams.state || '',
        code: hashParams.get('loginRequestToken') || '',
        refresh: searchParams.refresh || '',
      };
    }

    // A sign-in cancelled or denied on the platform comes back without a code
    return { ...searchParams, code: searchParams.code || '' };
  }, []);

  const connect = useCallback((confirmed: boolean) => {
    (async () => {
      const timezone = String(newDayjs().utcOffset());

      // Try public endpoint first (handles both public and fallback scenarios)
      let data = await fetch(`/integrations/social-connect/${provider}`, {
        method: 'POST',
        // after the page's parameters: only the button below confirms
        body: JSON.stringify({ ...modifiedParams, timezone, confirmed }),
      });

      // If public endpoint fails with specific errors, try authenticated endpoint
      if (data.status === HttpStatusCode.BadRequest) {
        const errorData = await data.json().catch(() => ({}));
        // "Invalid connection type" means this wasn't started as a public flow
        if (
          errorData.message?.includes('Invalid connection type') ||
          errorData.message?.includes('Invalid or expired state')
        ) {
          data = await fetch(`/integrations/social-connect/${provider}`, {
            method: 'POST',
            // after the page's parameters: only the button below confirms
            body: JSON.stringify({ ...modifiedParams, timezone, confirmed }),
          });
        }
      }

      if (data.status === HttpStatusCode.PreconditionRequired) {
        const { confirm } = await data.json().catch(() => ({}));
        setConfirmState({
          platform: confirm?.platform || provider,
          workspace: confirm?.workspace || '',
        });
        return;
      }

      if (data.status === HttpStatusCode.PreconditionFailed) {
        const { returnURL } = await data.json().catch(() => ({}));
        navigateOrShow(
          `/launches?precondition=true`,
          returnURL,
          'Precondition failed'
        );
        return;
      }

      if (data.status === HttpStatusCode.NotAcceptable) {
        const { msg, returnURL } = await data.json();
        navigateOrShow(`/launches?msg=${msg}`, returnURL, msg);
        return;
      }

      if (
        data.status !== HttpStatusCode.Ok &&
        data.status !== HttpStatusCode.Created
      ) {
        const errorData = await data.json().catch(() => ({}));
        const message =
          errorData.message || errorData.msg || 'Could not add provider';
        setErrorMessage(message);
        if (errorData.returnURL) {
          setErrorReturnURL(
            failedReturnURL(errorData.returnURL, provider, message)
          );
        }
        setError(true);
        return;
      }

      const {
        inBetweenSteps,
        id,
        disabled,
        onboarding: resOnboarding,
        pages,
        returnURL,
        page,
        extensionToken,
        multiAdd,
        maxNew,
      } = await data.json();
      const onboarding = resOnboarding || searchParams.onboarding === 'true';

      // Store refresh token in extension for background cookie refresh
      if (
        extensionToken &&
        extensionId &&
        typeof chrome !== 'undefined' &&
        chrome?.runtime?.sendMessage
      ) {
        try {
          chrome.runtime.sendMessage(
            extensionId,
            {
              type: 'STORE_REFRESH_TOKEN',
              provider,
              integrationId: id,
              jwt: extensionToken,
              backendUrl,
            },
            () => {
              if (chrome.runtime.lastError) {
                return;
              }
            }
          );
        } catch {
          // Silently ignore — extension may not be available
        }
      }

      // If it's a two-step provider, show the selection UI inline
      if (inBetweenSteps && !searchParams.refresh) {
        setTwoStepState({
          integrationId: id,
          onboarding,
          pages: pages || [],
          returnURL,
          multiAdd,
          maxNew,
        });
        return;
      }

      // a reconnect that started on another page goes back to it, a disabled
      // channel goes to the calendar, which offers to enable it
      const backTo = reconnectPagePath[page as ReconnectPage];
      navigateOrShow(
        backTo && !disabled
          ? backTo
          : `/launches?added=${provider}&msg=Channel Updated${
              onboarding ? '&onboarding=true' : ''
            }${disabled && !returnURL ? `&reconnected=${id}` : ''}`,
        returnURL,
        'Channel Updated'
      );
    })();
  }, []);

  useEffect(() => {
    connect(false);
  }, []);

  const onSave = useCallback(
    async (data: any) => {
      if (!twoStepState) return;

      setIsSaving(true);

      try {
        // Use public or authenticated endpoint based on the flow
        const endpoint = logged
          ? `/integrations/provider/${twoStepState.integrationId}/connect`
          : `/integrations/public/provider/${twoStepState.integrationId}/connect`;

        const body = JSON.stringify(
          data?.pages
            ? {
                ...modifiedParams,
                pages: data.pages.map((page: any) => ({
                  ...modifiedParams,
                  ...page,
                })),
              }
            : { ...modifiedParams, ...data }
        );
        let response = await fetch(endpoint, {
          method: 'POST',
          body,
        });

        // Logged into another organization than the one the channel is added
        // to (a connect link or an invite link): save it by the connection state
        if (logged && response.status === HttpStatusCode.NotFound) {
          response = await fetch(
            `/integrations/public/provider/${twoStepState.integrationId}/connect`,
            {
              method: 'POST',
              body,
            }
          );
        }

        if (
          response.status !== HttpStatusCode.Ok &&
          response.status !== HttpStatusCode.Created
        ) {
          const errorData = await response.json().catch(() => ({}));
          const message =
            errorData.message || 'Failed to save channel configuration';
          setErrorMessage(message);
          if (twoStepState.returnURL) {
            setErrorReturnURL(
              failedReturnURL(twoStepState.returnURL, provider, message)
            );
          }
          setError(true);
          return;
        }

        const { failed } = data?.pages
          ? await response.json().catch(() => ({}))
          : { failed: [] };
        if (failed?.length && failed.length >= data.pages.length) {
          setErrorMessage(failed[0].error);
          if (twoStepState.returnURL) {
            setErrorReturnURL(
              failedReturnURL(twoStepState.returnURL, provider, failed[0].error)
            );
          }
          setError(true);
          return;
        }
        navigateOrShow(
          `/launches?added=${provider}&msg=${
            failed?.length
              ? encodeURIComponent(
                  `${data.pages.length - failed.length} of ${
                    data.pages.length
                  } channels added, ${failed[0].error}`
                )
              : 'Channel Added'
          }${
            twoStepState.onboarding ? '&onboarding=true' : ''
          }`,
          twoStepState.returnURL,
          'Channel Added'
        );
      } finally {
        setIsSaving(false);
      }
    },
    [twoStepState, fetch, modifiedParams, provider, navigateOrShow]
  );

  // Several pages when the provider supports it, in the app and through
  // connect links alike: the login's answer marks the pages that are already
  // channels and caps the new ones
  const multiple = useMemo(() => {
    if (
      !twoStepState?.multiAdd ||
      !continueProviderList[provider as keyof typeof continueProviderList]
        ?.multiple
    ) {
      return undefined;
    }
    return {
      maxNew: twoStepState.maxNew,
      connectedIds: twoStepState.pages
        .filter((page: any) => page.connected)
        .map((page: any) => String(page.id)),
    };
  }, [twoStepState, provider]);

  // The plan's quota line only for a signed-in person adding to their own
  // workspace, never through a connect link
  const channelQuota = useMemo(() => {
    if (
      !multiple ||
      !self?.totalChannels ||
      !Array.isArray(channels) ||
      !channels.some((p: any) => p.id === twoStepState?.integrationId)
    ) {
      return undefined;
    }
    return {
      used: channels.filter((p: any) => !p.refreshNeeded).length - 1,
      total: self.totalChannels,
    };
  }, [multiple, self, channels, twoStepState]);

  const Provider = useMemo(() => {
    return (
      continueProviderList[provider as keyof typeof continueProviderList] ||
      null
    );
  }, [provider]);

  const providerDisplayName = useMemo(() => {
    const names: Record<string, string> = {
      facebook: 'Facebook',
      instagram: 'Instagram',
      'linkedin-page': 'LinkedIn',
      youtube: 'YouTube',
      gmb: 'Google Business',
      tumblr: 'Tumblr',
      'tiktok-business': 'TikTok Business',
    };
    return names[provider] || provider;
  }, [provider]);

  // Success state for non-logged users without returnURL
  if (successState) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        <div className="relative z-10 text-center">
          <div className="w-[80px] h-[80px] mx-auto mb-[24px] rounded-full bg-green-500/20 flex items-center justify-center">
            <svg
              className="w-[40px] h-[40px] text-green-500"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div className="text-[28px] font-semibold mb-[12px]">
            {t('channel_connected', 'Channel Connected!')}
          </div>
          <div className="text-[16px] text-gray-400 max-w-[400px]">
            {successState.message ||
              t(
                'channel_connected_description',
                `Your ${providerDisplayName} channel has been successfully connected. You can close this window now.`
              )}
          </div>
        </div>
      </div>
    );
  }

  // The platform sent back a browser that did not ask for the connection
  if (confirmState) {
    const values = {
      platform: confirmState.platform,
      workspace: confirmState.workspace,
      interpolation: { escapeValue: false },
    };
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        <div className="relative z-10 w-full max-w-[550px] mx-auto px-[20px]">
          <div className="bg-[#1A1919] rounded-[16px] p-[32px] flex flex-col gap-[24px]">
            <h1 className="text-[24px] leading-[32px] font-semibold text-center">
              {t(
                'connect_confirm_title',
                'Connect your {{platform}} to the Postiz workspace "{{workspace}}"?',
                values
              )}
            </h1>

            <div className="border border-[#2A2929] rounded-[12px] p-[16px] flex flex-col gap-[14px] text-[14px]">
              <Row
                icon={
                  <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
                }
              >
                {t(
                  'connect_confirm_trust',
                  'Only continue if you started this connection yourself, or you trust whoever sent you the link'
                )}
              </Row>
              <Row
                icon={
                  <>
                    <rect x="4" y="4" width="16" height="6" rx="1.5" />
                    <rect x="4" y="14" width="16" height="6" rx="1.5" />
                    <path d="M8 7h.01M8 17h.01" />
                  </>
                }
              >
                {t(
                  'connect_confirm_workspace',
                  'Whoever manages the workspace "{{workspace}}" will be able to schedule and publish posts from your {{platform}} account',
                  values
                )}
              </Row>
            </div>

            <div className="flex flex-col gap-[12px]">
              <button
                onClick={() => {
                  setConfirmState(null);
                  connect(true);
                }}
                className="bg-[#612BD3] hover:bg-[#7B3FF2] text-white rounded-[8px] py-[12px] px-[16px] text-[14px] font-semibold transition-colors"
              >
                {t('connect_confirm_continue', 'Yes, connect my account')}
              </button>
              <div className="text-[12px] text-[#9C9C9C] text-center">
                {t(
                  'connect_link_close',
                  'Not what you expected? Close this page and nothing will be connected.'
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        <div className="relative z-10 text-center">
          <div className="w-[80px] h-[80px] mx-auto mb-[24px] rounded-full bg-red-500/20 flex items-center justify-center">
            <svg
              className="w-[40px] h-[40px] text-red-500"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div className="text-[28px] font-semibold mb-[12px]">
            {t('could_not_add_provider', 'Could not add provider')}
          </div>
          <div className="text-[16px] text-gray-400 max-w-[400px]">
            {errorMessage ||
              t(
                'you_are_being_redirected_back',
                'An error occurred. Please try again.'
              )}
          </div>
          {errorReturnURL ? (
            <Redirect url={errorReturnURL} delay={3000} />
          ) : (
            logged && <Redirect url="/launches" delay={3000} />
          )}
        </div>
      </div>
    );
  }

  // Show the two-step selection UI
  if (twoStepState && Provider) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        <ToolTip />
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        {/* Content */}
        <div className="relative z-10 w-full max-w-[550px] mx-auto px-[20px]">
          <div className="bg-[#1A1919] rounded-[16px] p-[32px] flex flex-col gap-[24px]">
            <div className="flex flex-col gap-[8px] text-center">
              <h1 className="text-[24px] font-semibold">
                {multiple
                  ? t('configure_your_channels', 'Configure Your Channel(s)')
                  : t('configure_your_channel', 'Configure Your Channel')}
              </h1>
              <p className="text-[14px] text-gray-400">
                {multiple
                  ? t(
                      'select_the_pages_or_accounts',
                      'Select the {{provider}} page(s) or account(s) you want to connect.',
                      {
                        provider: providerDisplayName,
                        interpolation: { escapeValue: false },
                      }
                    )
                  : t(
                      'select_the_page_or_account',
                      `Select the ${providerDisplayName} page or account you want to connect.`
                    )}
              </p>
            </div>

            <IntegrationContext.Provider
              value={{
                date: newDayjs(),
                value: [],
                allIntegrations: [],
                integration: {
                  editor: 'normal',
                  additionalSettings: '',
                  display: '',
                  time: [{ time: 0 }],
                  id: twoStepState.integrationId,
                  type: '',
                  name: '',
                  picture: '',
                  inBetweenSteps: true,
                  changeNickName: false,
                  changeProfilePicture: false,
                  identifier: provider,
                },
              }}
            >
              <Provider
                onSave={onSave}
                existingId={[]}
                initialData={twoStepState.pages}
                isSaving={isSaving}
                allowMultiple={!!multiple}
                maxNew={multiple?.maxNew}
                connectedIds={multiple?.connectedIds}
                channelQuota={channelQuota}
                onBack={
                  logged || twoStepState.returnURL
                    ? () =>
                        navigateOrShow(
                          twoStepState.returnURL
                            ? `/launches?failed=${provider}&msg=Channel setup cancelled`
                            : '/launches',
                          twoStepState.returnURL,
                          'Channel setup cancelled'
                        )
                    : undefined
                }
              />
            </IntegrationContext.Provider>
          </div>
        </div>
      </div>
    );
  }

  // Loading state
  return (
    <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
      {/* Background gradient decoration */}
      <div className="absolute inset-0 opacity-30">
        <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
        <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
      </div>

      <div className="relative z-10 text-center">
        <div className="text-[28px] font-semibold mb-[12px]">
          {t('adding_channel', 'Adding Channel')}
        </div>
        <div className="text-[16px] text-gray-400">
          {t('please_wait', 'Please wait while we connect your account...')}
        </div>
        {/* Loading spinner */}
        <div className="mt-[32px] flex justify-center">
          <div className="w-[48px] h-[48px] border-[3px] border-[#612BD3] border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    </div>
  );
};
