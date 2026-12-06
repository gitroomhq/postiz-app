'use client';

import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import clsx from 'clsx';
import { useRouter, useSearchParams } from 'next/navigation';
import useCookie from 'react-use-cookie';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { AdsAccountsModal } from '@gitroom/frontend/components/ads/ads.accounts.modal';
import {
  AdsCampaignsTable,
  AdsView,
  adsViews,
} from '@gitroom/frontend/components/ads/ads.campaigns';
import {
  AdsChanges,
  AdsStatusIcon,
  useAdsAdmin,
} from '@gitroom/frontend/components/ads/ads.changes';
import { AdsCreateAd } from '@gitroom/frontend/components/ads/ads.launch';
import { AdsAccountCheck } from '@gitroom/frontend/components/ads/ads.overview.check';
import { AdsKillSwitchModal } from '@gitroom/frontend/components/ads/ads.overview.kill';
import { AdsLeadForms } from '@gitroom/frontend/components/ads/ads.overview.leads';
import {
  AdsCustomRange,
  adsRangeLabel,
} from '@gitroom/frontend/components/ads/ads.overview.range';
import {
  AdsBreakdownTable,
  AdsResultsOverview,
  AdsResultsSkeleton,
} from '@gitroom/frontend/components/ads/ads.overview.results';
import {
  AdsAccountItem,
  AdsConnectButton,
  AdsConnectModal,
  AdsCreateButton,
  AdsMenu,
  AdsMenuItem,
  AdsPendingConnection,
} from '@gitroom/frontend/components/ads/ads.menu';
import { AdsSpendLimitModal } from '@gitroom/frontend/components/ads/ads.limit';
import { AdsTopAds } from '@gitroom/frontend/components/ads/ads.top';
import {
  AdAccountInterface,
  AdsChangeStatus,
  AdsDateRange,
  AdsEntityInterface,
  adsChangeOpen,
  adsChangeWaiting,
  adsErrorMessage,
  adsLastDays,
  useAdAccounts,
  useAdsCampaigns,
  useAdsCapabilities,
  useAdsChanges,
  useAdsCheck,
  useAdsReload,
  useAdsConnections,
  useAdsProviders,
  useAdsResults,
} from '@gitroom/frontend/components/ads/use.ads';

const ranges = [7, 30, 90];

const AdsAccountView: FC<{
  account: AdAccountInterface;
  reconnect: (provider: string) => void;
  reload: () => void;
  highlight?: string;
  // bumped when a change was sent from outside the view (Create ad)
  version: number;
  spendLimit: (account: AdAccountInterface) => void;
  addAd: (adSet: AdsEntityInterface) => void;
}> = ({
  account,
  reconnect,
  reload,
  highlight,
  version,
  spendLimit,
  addAd,
}) => {
  const t = useT();
  const admin = useAdsAdmin();
  const toaster = useToaster();
  const modals = useModals();
  const [days, setDays] = useState(30);
  // any days instead of the last ones, and its form while it is open
  const [custom, setCustom] = useState<AdsDateRange>();
  const [picking, setPicking] = useState(false);
  // Campaigns, Ad sets, Ads and the network's history, with Changes
  const [tab, setTab] = useState<AdsView | 'CHANGES'>(
    highlight ? 'CHANGES' : 'CAMPAIGN'
  );
  const range = useMemo(
    () => custom || adsLastDays(days, account.timezoneName),
    [custom, days, account.timezoneName]
  );
  const expired = account.connection.refreshNeeded;
  const results = useAdsResults(account.id, range, expired);
  const check = useAdsCheck(account.id, range, expired);
  const campaigns = useAdsCampaigns(account.id, range, expired);
  const capabilities = useAdsCapabilities(account.id);
  const providers = useAdsProviders();
  const network =
    (providers.data || []).find((p) => p.identifier === account.provider)
      ?.name || account.provider;
  const levels = capabilities.data?.levels || {
    CAMPAIGN: t('ads_campaign', 'Campaign'),
    ADSET: t('ads_ad_set', 'Ad set'),
    AD: t('ads_ad', 'Ad'),
  };
  // everything still on its way, and the newest of all of them
  const open = useAdsChanges(account.id, 'open', 500);
  const [limit, setLimit] = useState(50);
  const changes = useAdsChanges(account.id, 'all', limit);
  const reloadLists = useAdsReload();
  const [shown, setShown] = useState(highlight);
  const [focus, setFocus] = useState<{ entityId: string; name: string }>();
  // only the decisions this person can make
  const waiting = admin ? (open.data || []).filter(adsChangeWaiting).length : 0;
  const rows: AdsEntityInterface[] = useMemo(
    () =>
      (campaigns.data || []).map((campaign) => ({
        ...campaign,
        level: 'CAMPAIGN' as const,
      })),
    [campaigns.data]
  );

  // a change that finished on the network: say how it went and read the
  // numbers again (the server cached them before the change)
  const previous = useRef<Record<string, AdsChangeStatus>>({});
  useEffect(() => {
    if (!changes.data) {
      return;
    }
    let finished = false;
    for (const change of changes.data) {
      const before = previous.current[change.id];
      if (before && adsChangeOpen(before) && !adsChangeOpen(change.status)) {
        finished = true;
        toaster.show(
          change.status === 'APPLIED' && !change.error
            ? t('ads_change_done', 'Done: {{summary}}', {
                summary: change.summary,
                interpolation: { escapeValue: false },
              })
            : change.error || change.summary,
          change.status === 'APPLIED' && !change.error ? 'success' : 'warning'
        );
      }
      previous.current[change.id] = change.status;
    }
    if (finished) {
      campaigns.mutate();
      results.mutate();
      check.mutate();
      // the ad sets and ads of the expanded rows too
      reloadLists('ads-entities-');
    }
  }, [changes.data]);

  const sent = useCallback(() => {
    reloadLists('ads-changes-');
  }, []);

  // admins only: the pauses go to Changes, the lists follow them
  const killSwitch = useCallback(() => {
    modals.openModal({
      title: t('ads_pause_everything', 'Pause everything'),
      withCloseButton: true,
      size: '560px',
      maxSize: '96vw',
      children: (close: () => void) => (
        <AdsKillSwitchModal
          account={account}
          network={network}
          close={close}
          onDone={() => {
            reloadLists('ads-changes-');
            reloadLists('ads-entities-');
            reloadLists('ads-campaigns-');
            reloadLists('ads-check-');
          }}
        />
      ),
    });
  }, [account, network]);

  useEffect(() => {
    if (version) {
      reloadLists('ads-changes-');
    }
  }, [version]);

  // from a row: its changes, or the one it is waiting for
  const showChanges = useCallback((entity: AdsEntityInterface) => {
    setFocus({ entityId: entity.id, name: entity.name });
    setShown(undefined);
    setTab('CHANGES');
  }, []);
  const showChange = useCallback((changeId: string) => {
    setFocus(undefined);
    setShown(changeId);
    setTab('CHANGES');
  }, []);
  // the network's history after Changes: Postiz's own changes come first
  const views = adsViews(capabilities.data);
  const tabs: Array<AdsView | 'CHANGES'> = [
    ...views.filter((view) => view !== 'HISTORY'),
    'CHANGES',
    ...views.filter((view) => view === 'HISTORY'),
  ];
  const rangeLabel = custom
    ? adsRangeLabel(custom)
    : t('last_days', 'Last {{days}} days', { days });

  // the network refused the token, the server marked the connection: load it
  // again so the page asks to reconnect instead of asking the network
  const refused =
    results.error?.status === 409 || campaigns.error?.status === 409;
  useEffect(() => {
    if (refused) {
      reload();
    }
  }, [refused]);

  if (expired) {
    return (
      <div className="flex-1 flex flex-col gap-[16px] min-w-0">
        <div className="flex flex-col min-w-0">
          <h2 className="text-[18px] font-[600] truncate">{account.name}</h2>
          <div className="text-[13px] text-textItemBlur truncate">
            {account.externalId}
          </div>
        </div>
        <div className="flex items-center gap-[12px] p-[16px] rounded-[12px] bg-newTableHeader border border-newTableBorder border-s-[3px] border-s-btnPrimary mobile:flex-col mobile:items-start">
          <div className="flex-1 text-[14px]">
            {t(
              'ads_connection_expired_description',
              'The connection {{name}} expired. Connect it again to see this ad account.',
              {
                name: account.connection.name,
                interpolation: { escapeValue: false },
              }
            )}
          </div>
          {admin ? (
            <Button onClick={() => reconnect(account.provider)}>
              {t('reconnect', 'Reconnect')}
            </Button>
          ) : (
            <div className="text-[13px] text-textItemBlur">
              {t('ads_reconnect_admin_only', 'Only an admin can reconnect it')}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-[16px] min-w-0">
      <div className="flex items-center justify-between gap-[12px] mobile:flex-col mobile:items-stretch">
        <div className="flex flex-col min-w-0">
          <h2 className="text-[18px] font-[600] truncate">{account.name}</h2>
          <div className="text-[13px] text-textItemBlur truncate">
            {[
              account.business,
              account.externalId,
              account.currency,
              account.timezoneName,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-[8px] mobile:justify-start">
          <AutomationButton onClick={() => spendLimit(account)}>
            {t('ads_spend_limit_rules', 'Spend limit and rules')}
          </AutomationButton>
          {admin && (
            <AutomationButton onClick={killSwitch}>
              <AdsStatusIcon kind="bars" />
              {t('ads_pause_everything', 'Pause everything')}
            </AutomationButton>
          )}
          <AdsMenu
            name={t('ads_days_shown', 'Days shown: {{range}}', {
              range: rangeLabel,
              interpolation: { escapeValue: false },
            })}
            trigger={
              <>
                <AdsStatusIcon kind="calendar" />
                {rangeLabel}
              </>
            }
            items={[
              ...ranges.map((option) => ({
                label: t('last_days', 'Last {{days}} days', { days: option }),
                selected: !custom && !picking && days === option,
                onClick: () => {
                  setCustom(undefined);
                  setPicking(false);
                  setDays(option);
                },
              })),
              {
                label: t('ads_custom_range', 'Custom dates'),
                selected: !!custom || picking,
                onClick: () => setPicking(true),
              },
            ]}
          />
        </div>
      </div>

      {picking && (
        <AdsCustomRange
          timezoneName={account.timezoneName}
          value={range}
          apply={(value) => {
            setCustom(value);
            setPicking(false);
          }}
          cancel={() => setPicking(false)}
        />
      )}

      {results.error ? (
        <div className="text-[14px] text-red-400">{results.error.message}</div>
      ) : !results.data ? (
        <AdsResultsSkeleton />
      ) : (
        <AdsResultsOverview
          account={account}
          range={range}
          results={results.data}
          network={network}
        />
      )}

      <AdsAccountCheck
        account={account}
        levels={levels}
        range={range}
        check={check.data}
        error={check.error}
        changes={[...(open.data || []), ...(changes.data || [])]}
        showChange={showChange}
        onSent={sent}
      />

      <AdsTopAds
        account={account}
        network={network}
        levels={levels}
        range={range}
      />

      <AdsBreakdownTable
        account={account}
        range={range}
        breakdowns={capabilities.data?.metrics?.breakdowns || []}
      />

      <AdsLeadForms
        account={account}
        range={range}
        enabled={!!capabilities.data?.conversions?.leadForms}
      />

      <div className="flex flex-col gap-[12px] pt-[8px]">
        <div className="flex gap-[20px] border-b border-newTableBorder text-[14px] font-[500] overflow-x-auto">
          {tabs.map((option) => (
            <button
              type="button"
              key={option}
              aria-pressed={tab === option}
              onClick={() => setTab(option)}
              className={clsx(
                'pb-[10px] -mb-[1px] border-b-2 inline-flex items-center gap-[6px] whitespace-nowrap',
                tab === option
                  ? 'border-newTextColor text-newTextColor'
                  : 'border-transparent text-textItemBlur hover:text-newTextColor'
              )}
            >
              {option === 'CHANGES'
                ? t('ads_changes', 'Changes')
                : option === 'HISTORY'
                ? t('ads_network_history', '{{network}} history', {
                    network,
                    interpolation: { escapeValue: false },
                  })
                : t('ads_children_of', '{{level}}s', {
                    level: levels[option],
                  })}
              {option === 'CHANGES' && !!waiting && (
                <>
                  <span
                    aria-hidden="true"
                    className="min-w-[20px] h-[20px] px-[6px] rounded-full bg-btnPrimary text-white text-[11px] inline-flex items-center justify-center"
                  >
                    {waiting > 99 ? '99+' : waiting}
                  </span>
                  <span className="sr-only">
                    {t('ads_waiting_count', '{{count}} waiting for you', {
                      count: waiting,
                    })}
                  </span>
                </>
              )}
            </button>
          ))}
        </div>
        {tab === 'CHANGES' && (open.error || changes.error) ? (
          <div className="text-[14px] text-red-400">
            {(open.error || changes.error)?.message}
          </div>
        ) : tab === 'CHANGES' ? (
          <AdsChanges
            account={account}
            network={network}
            levels={levels}
            capabilities={capabilities.data}
            open={open.data || []}
            recent={changes.data || []}
            // earlier changes load under the ones shown
            isLoading={!open.data || !changes.data}
            // the server sends up to 500 at once
            more={
              limit < 500 &&
              (changes.isLoading || (changes.data?.length || 0) >= limit)
            }
            loadMore={() => setLimit((value) => Math.min(value + 50, 500))}
            highlight={shown}
            focus={focus}
            clearFocus={() => setFocus(undefined)}
            reload={sent}
          />
        ) : campaigns.error ? (
          <div className="text-[14px] text-red-400">
            {campaigns.error.message}
          </div>
        ) : campaigns.isLoading || capabilities.isLoading ? (
          <div className="flex justify-center py-[24px]">
            <LoadingComponent />
          </div>
        ) : tab === 'CAMPAIGN' && !rows.length ? (
          <div className="text-[14px] text-textItemBlur py-[16px]">
            {t('no_campaigns_yet', 'This ad account has no campaigns yet')}
          </div>
        ) : (
          <AdsCampaignsTable
            // another tab starts with nothing chosen or open
            key={tab}
            account={account}
            network={network}
            levels={levels}
            capabilities={capabilities.data}
            campaigns={rows}
            range={range}
            pending={open.data || []}
            onSent={sent}
            addAd={capabilities.data?.createAd ? addAd : undefined}
            showChanges={showChanges}
            showChange={showChange}
            view={tab}
          />
        )}
      </div>
    </div>
  );
};

export const Ads: FC = () => {
  const t = useT();
  const admin = useAdsAdmin();
  const fetch = useFetch();
  const toaster = useToaster();
  const modals = useModals();
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useUser();
  const providers = useAdsProviders();
  const connections = useAdsConnections();
  const accounts = useAdAccounts();
  const [collapseMenu, setCollapseMenu] = useCookie('collapseMenu', '0');
  const [mode] = useCookie('mode', 'dark');
  // the collapse toggle is hidden on a phone, the column never collapses
  // there (the tailwind `mobile` breakpoint)
  const phone = useMediaQuery('(max-width: 1025px)');
  const collapsed = collapseMenu === '1' && !phone;
  const [current, setCurrent] = useState<string>();
  const [highlight, setHighlight] = useState<string>();
  const [version, setVersion] = useState(0);
  // what waits for an admin, on every ad account
  const open = useAdsChanges(undefined, 'open', 500);
  const waitingOn = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const change of open.data || []) {
      if (adsChangeWaiting(change)) {
        counts[change.adAccountId] = (counts[change.adAccountId] || 0) + 1;
      }
    }
    return counts;
  }, [open.data]);

  const reload = useCallback(() => {
    providers.mutate();
    connections.mutate();
    accounts.mutate();
  }, []);

  const connect = useCallback(async (provider: string) => {
    const response = await fetch(`/ads/providers/${provider}/url`).catch(
      () => undefined
    );
    const body = await response?.json().catch(() => ({}));
    if (!response?.ok || !body?.url) {
      toaster.show(
        adsErrorMessage(
          body,
          t('could_not_connect', 'Could not connect, please try again')
        ),
        'warning'
      );
      return;
    }
    const { url } = body;
    window.location.href = url;
  }, []);

  const openConnect = useCallback(() => {
    modals.openModal({
      title: t('ads_connect_ad_account', 'Connect ad account'),
      withCloseButton: true,
      size: '560px',
      maxSize: '96vw',
      children: (close: () => void) => (
        <AdsConnectModal
          providers={providers.data || []}
          connect={(provider) => {
            close();
            connect(provider);
          }}
        />
      ),
    });
  }, [providers.data]);

  const chooseAccounts = useCallback((connectionId: string) => {
    modals.openModal({
      title: t('ads_choose_accounts_title', 'Choose ad accounts'),
      withCloseButton: true,
      size: '640px',
      maxSize: '96vw',
      children: (close: () => void) => (
        <AdsAccountsModal
          connectionId={connectionId}
          close={close}
          onSaved={reload}
        />
      ),
    });
  }, []);

  const spendLimit = useCallback((account: AdAccountInterface) => {
    modals.openModal({
      title: t('ads_spend_limit_rules', 'Spend limit and rules'),
      withCloseButton: true,
      size: '560px',
      maxSize: '96vw',
      children: (close: () => void) => (
        <AdsSpendLimitModal account={account} close={close} />
      ),
    });
  }, []);

  const disconnect = useCallback(
    async (connection: { id: string; name: string }) => {
      if (
        !(await deleteDialog(
          t(
            'ads_remove_connection',
            'Remove {{name}}? Its ad accounts stop being managed in Postiz, nothing changes on the ad network.',
            { name: connection.name, interpolation: { escapeValue: false } }
          )
        ))
      ) {
        return;
      }
      const response = await fetch(`/ads/connections/${connection.id}`, {
        method: 'DELETE',
      }).catch(() => undefined);
      toaster.show(
        response?.ok
          ? t('ads_connection_removed', 'Connection removed')
          : adsErrorMessage(
              await response?.json().catch(() => ({})),
              t('ads_remove_failed', 'It could not be removed, try again')
            ),
        response?.ok ? 'success' : 'warning'
      );
      reload();
    },
    []
  );

  const removeAccount = useCallback(async (account: AdAccountInterface) => {
    if (
      !(await deleteDialog(
        t(
          'ads_remove_account',
          'Stop managing {{name}} in Postiz? Nothing changes on the ad network.',
          { name: account.name, interpolation: { escapeValue: false } }
        )
      ))
    ) {
      return;
    }
    const response = await fetch(`/ads/accounts/${account.id}`, {
      method: 'DELETE',
    }).catch(() => undefined);
    toaster.show(
      response?.ok
        ? t('ads_account_removed', 'Ad account removed')
        : adsErrorMessage(
            await response?.json().catch(() => ({})),
            t('ads_remove_failed', 'It could not be removed, try again')
          ),
      response?.ok ? 'success' : 'warning'
    );
    reload();
  }, []);

  // back from the network's login: choose the ad accounts right away; an
  // approval link opens the change on its ad account
  useEffect(() => {
    const connectionId = searchParams.get('connection');
    if (connectionId) {
      router.replace('/ads');
      chooseAccounts(connectionId);
    }

    const changeId = searchParams.get('change');
    if (changeId) {
      router.replace('/ads');
      (async () => {
        const response = await fetch(
          `/ads/changes/${encodeURIComponent(changeId)}`
        );
        const change = await response.json().catch(() => null);
        if (response.ok && change?.adAccountId) {
          setCurrent(change.adAccountId);
          setHighlight(change.id);
        }
      })();
    }
  }, []);

  const currentAccount =
    (accounts.data || []).find((a) => a.id === current) || accounts.data?.[0];
  // ads are only created on an ad account whose connection works
  const usableAccounts = (accounts.data || []).filter(
    (account) => !account.connection.refreshNeeded
  );
  // connected, but none of its ad accounts is managed yet
  const pendingConnections = (connections.data || []).filter(
    (connection) =>
      !(accounts.data || []).some(
        (account) => account.connectionId === connection.id
      )
  );

  // from the column, or from an ad set of the campaigns list ("Add ad")
  const createAd = useCallback(
    (placement?: {
      campaignId?: string;
      adSet?: { id: string; name: string };
    }) => {
      if (!usableAccounts.length) {
        return;
      }
      // full screen like the post composer, the form with its preview
      modals.openModal({
        id: 'ads-create-ad',
        closeOnClickOutside: false,
        removeLayout: true,
        withCloseButton: false,
        // the form asks itself, only when something was typed
        askClose: false,
        closeOnEscape: false,
        fullScreen: true,
        children: () => (
          <AdsCreateAd
            accounts={usableAccounts}
            accountId={
              usableAccounts.some((a) => a.id === currentAccount?.id)
                ? currentAccount!.id
                : usableAccounts[0].id
            }
            campaignId={placement?.campaignId}
            adSet={placement?.adSet}
            dismiss={() => modals.closeById('ads-create-ad')}
            onSent={(change) => {
              modals.closeById('ads-create-ad');
              // the change is shown in Changes while the network applies it
              setCurrent(change.adAccountId);
              setHighlight(change.id);
              setVersion((value) => value + 1);
            }}
          />
        ),
      });
    },
    [usableAccounts, currentAccount]
  );

  const accountMenu = (account: AdAccountInterface): AdsMenuItem[] => [
    {
      label: t('ads_spend_limit_rules', 'Spend limit and rules'),
      onClick: () => spendLimit(account),
    },
    ...(admin
      ? [
          account.connection.refreshNeeded
            ? {
                label: t('reconnect', 'Reconnect'),
                onClick: () => connect(account.provider),
              }
            : {
                label: t('ads_choose_accounts', 'Choose ad accounts'),
                onClick: () => chooseAccounts(account.connectionId),
              },
          {
            label: t('ads_remove_account_short', 'Stop managing'),
            onClick: () => removeAccount(account),
          },
          {
            label: t('ads_disconnect', 'Disconnect {{name}}', {
              name: account.connection.name,
              interpolation: { escapeValue: false },
            }),
            onClick: () =>
              disconnect({
                id: account.connectionId,
                name: account.connection.name,
              }),
            danger: true,
          },
        ]
      : []),
  ];

  if (!user?.ads) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center text-center">
        <div className="text-[24px]">
          {t('ads_not_available', 'Ads are not available yet')}
        </div>
      </div>
    );
  }

  if (providers.isLoading || connections.isLoading || accounts.isLoading) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  const loadError = providers.error || connections.error || accounts.error;
  if (loadError) {
    return (
      <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[15px] items-center justify-center text-center">
        <div className="text-[16px] text-red-400">{loadError.message}</div>
        <Button onClick={reload}>{t('try_again', 'Try again')}</Button>
      </div>
    );
  }

  const empty = !accounts.data?.length && !pendingConnections.length;

  return (
    <>
      <div
        className={clsx(
          'bg-newBgColorInner p-[20px] mobile:p-[12px] flex flex-col gap-[15px] transition-all mobile:w-full',
          collapsed ? 'group sidebar w-[100px]' : 'w-[260px]'
        )}
      >
        <div className="flex items-center mobile:hidden">
          <h2 className="group-[.sidebar]:hidden flex-1 text-[20px] font-[500]">
            {t('ads_ad_accounts', 'Ad accounts')}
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
        <div className="flex flex-col gap-[8px] group-[.sidebar]:mx-auto group-[.sidebar]:w-[44px] mobile:flex-row">
          {admin && (
            <AdsConnectButton collapsed={collapsed} onClick={openConnect} />
          )}
          {!!usableAccounts.length && (
            <AdsCreateButton collapsed={collapsed} onClick={() => createAd()} />
          )}
        </div>
        {empty && !collapsed && (
          <div className="flex-1 max-h-[500px] justify-center items-center flex mobile:hidden">
            <div className="flex flex-col gap-[12px] text-center">
              <img
                src={
                  mode === 'dark'
                    ? '/no-channels.svg'
                    : '/no-channels-colors.svg'
                }
                alt=""
                className="mx-auto min-w-[100%]"
              />
              <div className="font-[600] text-[20px]">
                {t('ads_no_accounts', 'No ad accounts yet')}
              </div>
              <div className="text-[14px]">
                {admin
                  ? t(
                      'ads_no_accounts_description',
                      'Connect an ad account to see its results and create ads'
                    )
                  : t(
                      'ads_connect_admin_only',
                      'Only an admin can connect ad accounts'
                    )}
              </div>
            </div>
          </div>
        )}
        <div className="flex gap-[15px] mobile:gap-[12px] flex-col mobile:flex-row mobile:overflow-x-auto mobile:ps-[12px] mobile:py-[6px] select-none scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
          {pendingConnections.map((connection) => (
            <AdsPendingConnection
              key={connection.id}
              connection={connection}
              collapsed={collapsed}
              admin={admin}
              onClick={() =>
                !admin
                  ? undefined
                  : connection.refreshNeeded
                  ? connect(connection.provider)
                  : chooseAccounts(connection.id)
              }
              menu={
                admin
                  ? [
                      {
                        label: t('ads_disconnect', 'Disconnect {{name}}', {
                          name: connection.name,
                          interpolation: { escapeValue: false },
                        }),
                        onClick: () => disconnect(connection),
                        danger: true,
                      },
                    ]
                  : []
              }
            />
          ))}
          {(accounts.data || []).map((account) => (
            <AdsAccountItem
              key={account.id}
              account={account}
              selected={currentAccount?.id === account.id}
              collapsed={collapsed}
              admin={admin}
              waiting={admin ? waitingOn[account.id] : undefined}
              onSelect={() => {
                // an expired connection is reconnected, like a channel
                if (account.connection.refreshNeeded && admin) {
                  connect(account.provider);
                  return;
                }
                setHighlight(undefined);
                setCurrent(account.id);
              }}
              menu={accountMenu(account)}
            />
          ))}
        </div>
      </div>
      <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] mobile:p-[12px] gap-[12px]">
        {currentAccount ? (
          <AdsAccountView
            key={`${currentAccount.id}-${highlight || ''}`}
            account={currentAccount}
            reconnect={connect}
            reload={reload}
            highlight={highlight}
            version={version}
            spendLimit={spendLimit}
            addAd={(adSet) =>
              createAd({
                campaignId: adSet.parentId,
                adSet: { id: adSet.id, name: adSet.name },
              })
            }
          />
        ) : (
          <div className="flex-1 flex flex-col gap-[16px] items-center justify-center text-center">
            <h3 className="text-[22px] font-[600]">
              {pendingConnections.length
                ? t('ads_choose_accounts_title', 'Choose ad accounts')
                : t('ads_empty_title', 'Manage your ads in Postiz')}
            </h3>
            <p className="text-[14px] text-textItemBlur max-w-[560px]">
              {pendingConnections.length
                ? admin
                  ? t(
                      'ads_choose_an_account',
                      'Click a connection on the left to choose the ad accounts Postiz manages'
                    )
                  : t(
                      'ads_choose_an_account_admin',
                      'An admin chooses the ad accounts Postiz manages'
                    )
                : t(
                    'ads_empty_description',
                    'Connect an ad account to see its spend, results and campaigns. Postiz asks for its own permissions to your ad accounts, your channels stay as they are.'
                  )}
            </p>
            {!pendingConnections.length && admin && (
              <Button onClick={openConnect}>
                {t('ads_connect_ad_account', 'Connect ad account')}
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
};
