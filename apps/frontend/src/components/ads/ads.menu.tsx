'use client';

import {
  FC,
  ReactNode,
  RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useClickOutside } from '@mantine/hooks';
import SafeImage from '@gitroom/react/helpers/safe.image';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { SVGLine } from '@gitroom/frontend/components/launches/launches.component';
import { automationButtonClass } from '@gitroom/frontend/components/automations/automation.button';
import {
  CheckmarkIcon,
  ChevronDownIcon,
} from '@gitroom/frontend/components/ui/icons';
import { AdsAccountStatusLabel } from '@gitroom/frontend/components/ads/ads.accounts.modal';
import {
  AdAccountInterface,
  AdsConnectionInterface,
  AdsProviderInterface,
} from '@gitroom/frontend/components/ads/use.ads';

export interface AdsMenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  // the chosen one of a list of choices, like the days shown
  selected?: boolean;
}

// The ad accounts column, built like the channels column of the calendar

// the names are hidden in a collapsed column: they show as tooltips there
const collapsedTooltip = (collapsed: boolean, content: string) =>
  collapsed
    ? { 'data-tooltip-id': 'tooltip', 'data-tooltip-content': content }
    : {};

export const AdsConnectButton: FC<{
  collapsed: boolean;
  onClick: () => void;
}> = ({ collapsed, onClick }) => {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('ads_connect_ad_account', 'Connect ad account')}
      {...collapsedTooltip(
        collapsed,
        t('ads_connect_ad_account', 'Connect ad account')
      )}
      className="w-full mobile:w-[44px] mobile:shrink-0 text-btnText bg-btnSimple h-[44px] pt-[12px] pb-[14px] ps-[16px] pe-[20px] group-[.sidebar]:p-0 mobile:p-0 justify-center items-center flex rounded-[8px] gap-[8px]"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        className="min-w-[20px]"
      >
        <path
          d="M1.66675 10.0417C3.35907 10.2299 4.93698 10.9884 6.14101 12.1924C7.34504 13.3964 8.10353 14.9743 8.29175 16.6667M1.66675 13.4167C2.46749 13.58 3.20253 13.9751 3.7804 14.553C4.35827 15.1309 4.75344 15.8659 4.91675 16.6667M1.66675 16.6667H1.67508M11.6667 17.5H14.3334C15.7335 17.5 16.4336 17.5 16.9684 17.2275C17.4388 16.9878 17.8212 16.6054 18.0609 16.135C18.3334 15.6002 18.3334 14.9001 18.3334 13.5V6.5C18.3334 5.09987 18.3334 4.3998 18.0609 3.86502C17.8212 3.39462 17.4388 3.01217 16.9684 2.77248C16.4336 2.5 15.7335 2.5 14.3334 2.5H5.66675C4.26662 2.5 3.56655 2.5 3.03177 2.77248C2.56137 3.01217 2.17892 3.39462 1.93923 3.86502C1.66675 4.3998 1.66675 5.09987 1.66675 6.5V6.66667"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="text-start text-[14px] group-[.sidebar]:hidden mobile:hidden whitespace-nowrap">
        {t('ads_connect_ad_account', 'Connect ad account')}
      </div>
    </button>
  );
};

export const AdsCreateButton: FC<{
  collapsed: boolean;
  onClick: () => void;
}> = ({ collapsed, onClick }) => {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('ads_create_ad', 'Create ad')}
      {...collapsedTooltip(collapsed, t('ads_create_ad', 'Create ad'))}
      className="w-full text-white pt-[12px] pb-[14px] ps-[16px] pe-[20px] group-[.sidebar]:p-0 min-h-[44px] max-h-[44px] rounded-md bg-btnPrimary flex justify-center items-center gap-[5px] outline-none"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="21"
        height="20"
        viewBox="0 0 21 20"
        fill="none"
        className="min-w-[21px] min-h-[20px]"
      >
        <path
          d="M10.5001 4.16699V15.8337M4.66675 10.0003H16.3334"
          stroke="white"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="flex-1 text-start text-[14px] group-[.sidebar]:hidden whitespace-nowrap">
        {t('ads_create_ad', 'Create ad')}
      </div>
    </button>
  );
};

// The ad networks to connect, like the networks of "Add Channel"
export const AdsConnectModal: FC<{
  providers: AdsProviderInterface[];
  connect: (identifier: string) => void;
}> = ({ providers, connect }) => {
  const t = useT();
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[14px] text-textItemBlur">
        {t(
          'ads_connect_description',
          'Postiz asks for its own permissions to your ad accounts, your channels stay as they are. The ad network bills the ad account, Postiz takes no fee.'
        )}
      </div>
      {!providers.length ? (
        <div className="text-[14px]">
          {t('ads_no_providers', 'No ad network is configured on this server')}
        </div>
      ) : (
        <div className="grid grid-cols-3 mobile:!grid-cols-2 gap-[10px]">
          {providers.map((provider) => (
            <button
              type="button"
              key={provider.identifier}
              onClick={() => connect(provider.identifier)}
              className="flex-col p-[10px] h-[100px] justify-center w-full text-[14px] rounded-[8px] bg-newTableHeader hover:bg-boxHover text-textColor relative items-center flex gap-[10px]"
            >
              <SafeImage
                src={`/icons/ads/${provider.identifier}.png`}
                className="rounded-full"
                alt={provider.name}
                width={32}
                height={32}
              />
              <div className="text-center">{provider.name}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// the purple action of a row or a card (Button), as high as the outlined
// buttons and the fields next to it
export const adsButtonClass =
  'rounded-[8px] !h-[36px] !px-[12px] text-[13px] font-[500]';

// a choice between a few options, like "per day" or "in total": as high as
// the buttons and fields next to it, or small inside a card (like the
// metric toggles of the analytics splits)
export const AdsSegments = <T extends string>({
  value,
  options,
  onChange,
  className,
  small,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
  small?: boolean;
}) => (
  <div
    className={clsx(
      'flex border border-newTableBorder rounded-[8px] font-[500]',
      small ? 'flex-wrap p-[2px] text-[12px]' : 'p-[3px] text-[13px]',
      className
    )}
  >
    {options.map((option) => (
      <button
        type="button"
        key={option.value}
        aria-pressed={value === option.value}
        onClick={() => onChange(option.value)}
        className={clsx(
          'whitespace-nowrap text-center rounded-[6px] transition-all',
          small ? 'h-[24px] px-[8px]' : 'flex-1 h-[28px] px-[12px]',
          value === option.value
            ? 'text-textItemFocused bg-boxFocused'
            : 'text-textItemBlur hover:text-newTextColor'
        )}
      >
        {option.label}
      </button>
    ))}
  </div>
);

// Keeps a box fixed at a point (a menu, a small editor) inside the screen:
// moved left as needed and, when it goes past the bottom, moved up to fit,
// or put above the point when flipAbove is the height of what opened it
export const useKeepOnScreen = (
  ref: RefObject<HTMLElement | null>,
  place: false | undefined | { x: number; y: number },
  setPlace: (place: { x: number; y: number }) => void,
  flipAbove?: number
) => {
  useLayoutEffect(() => {
    if (!place || !ref.current) {
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    const padding = 10;
    const x = Math.max(
      padding,
      Math.min(place.x, window.innerWidth - rect.width - padding)
    );
    const y =
      rect.bottom > window.innerHeight - padding
        ? Math.max(
            padding,
            flipAbove === undefined
              ? window.innerHeight - rect.height - padding
              : place.y - rect.height - flipAbove
          )
        : place.y;
    if (Math.abs(x - place.x) > 1 || Math.abs(y - place.y) > 1) {
      setPlace({ x, y });
    }
  }, [place]);
};

// The "..." of a row, fixed on the screen so the column never cuts it (like
// the automations row menu)
export const AdsMenu: FC<{
  name: string;
  items: AdsMenuItem[];
  // what the button says, instead of the "..." of a row
  trigger?: ReactNode;
}> = ({ name, items, trigger }) => {
  const t = useT();
  const [show, setShow] = useState<false | { x: number; y: number }>(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const ref = useClickOutside<HTMLDivElement>(() => setShow(false));

  useKeepOnScreen(menuRef, show, setShow);

  if (!items.length) {
    return null;
  }

  return (
    <div
      ref={ref}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && show) {
          event.stopPropagation();
          setShow(false);
        }
      }}
    >
      {trigger ? (
        <button
          type="button"
          aria-haspopup="true"
          aria-expanded={!!show}
          aria-label={name}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setShow(show ? false : { x: rect.left, y: rect.bottom + 4 });
          }}
          className={automationButtonClass}
        >
          {trigger}
          <ChevronDownIcon
            size={14}
            rotated={!!show}
            aria-hidden="true"
            className="ms-auto"
          />
        </button>
      ) : (
        <button
          type="button"
          aria-haspopup="true"
          aria-expanded={!!show}
          aria-label={t('more_actions_for', 'More actions for {{name}}', {
            name,
            interpolation: { escapeValue: false },
          })}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setShow(show ? false : { x: rect.left, y: rect.bottom + 4 });
          }}
          className="flex text-menuDots group-hover/profile:text-menuDotsHover"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
          >
            <path
              d="M13.125 12C13.125 12.2225 13.059 12.44 12.9354 12.625C12.8118 12.81 12.6361 12.9542 12.4305 13.0394C12.225 13.1245 11.9988 13.1468 11.7805 13.1034C11.5623 13.06 11.3618 12.9528 11.2045 12.7955C11.0472 12.6382 10.94 12.4377 10.8966 12.2195C10.8532 12.0012 10.8755 11.775 10.9606 11.5695C11.0458 11.3639 11.19 11.1882 11.375 11.0646C11.56 10.941 11.7775 10.875 12 10.875C12.2984 10.875 12.5845 10.9935 12.7955 11.2045C13.0065 11.4155 13.125 11.7016 13.125 12ZM12 6.75C12.2225 6.75 12.44 6.68402 12.625 6.5604C12.81 6.43679 12.9542 6.26109 13.0394 6.05552C13.1245 5.84995 13.1468 5.62375 13.1034 5.40552C13.06 5.1873 12.9528 4.98684 12.7955 4.82951C12.6382 4.67217 12.4377 4.56503 12.2195 4.52162C12.0012 4.47821 11.775 4.50049 11.5695 4.58564C11.3639 4.67078 11.1882 4.81498 11.0646 4.99998C10.941 5.18499 10.875 5.4025 10.875 5.625C10.875 5.92337 10.9935 6.20952 11.2045 6.4205C11.4155 6.63147 11.7016 6.75 12 6.75ZM12 17.25C11.7775 17.25 11.56 17.316 11.375 17.4396C11.19 17.5632 11.0458 17.7389 10.9606 17.9445C10.8755 18.15 10.8532 18.3762 10.8966 18.5945C10.94 18.8127 11.0472 19.0132 11.2045 19.1705C11.3618 19.3278 11.5623 19.435 11.7805 19.4784C11.9988 19.5218 12.225 19.4995 12.4305 19.4144C12.6361 19.3292 12.8118 19.185 12.9354 19C13.059 18.815 13.125 18.5975 13.125 18.375C13.125 18.0766 13.0065 17.7905 12.7955 17.5795C12.5845 17.3685 12.2984 17.25 12 17.25Z"
              fill="currentColor"
            />
          </svg>
        </button>
      )}
      {show && (
        <div
          ref={menuRef}
          style={{ left: show.x, top: show.y }}
          className="fixed z-[100] min-w-[160px] p-[4px] rounded-[8px] bg-newBgColorInner border border-newTableBorder shadow-menu"
        >
          {items.map((item) => (
            <button
              type="button"
              key={item.label}
              aria-current={item.selected || undefined}
              onClick={() => {
                setShow(false);
                item.onClick();
              }}
              className={clsx(
                'w-full flex items-center gap-[8px] text-start px-[12px] h-[36px] rounded-[6px] text-[14px] whitespace-nowrap hover:bg-boxHover',
                item.danger && 'text-red-400',
                item.selected && 'bg-boxHover'
              )}
            >
              <span className="flex-1">{item.label}</span>
              {item.selected && (
                <CheckmarkIcon aria-hidden="true" className="shrink-0" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// the red "!" over the picture, like a channel that needs attention
const AttentionBadge = () => (
  <div className="absolute start-0 top-0 w-[39px] h-[46px] cursor-pointer">
    <div className="bg-red-500 w-[15px] h-[15px] rounded-full -start-[7px] top-[5px] absolute z-[200] text-[10px] flex justify-center items-center">
      !
    </div>
    <div className="bg-primary/60 w-[39px] h-[46px] start-0 top-0 absolute rounded-full z-[199]" />
  </div>
);

const AdsRow: FC<{
  picture: string;
  fallback: string;
  alt: string;
  // the network's icon on the corner of a picture that isn't the network's
  network?: string;
  name: string;
  attention?: boolean;
  dimmed?: boolean;
  // a warning shows as a tooltip, the name only in a collapsed column
  warning?: string;
  collapsed: boolean;
  onClick: () => void;
  menu: AdsMenuItem[];
  children?: ReactNode;
}> = ({
  picture,
  fallback,
  alt,
  network,
  name,
  attention,
  dimmed,
  warning,
  collapsed,
  onClick,
  menu,
  children,
}) => (
  <div
    onClick={onClick}
    {...(warning
      ? {
          'data-tooltip-id': 'tooltip',
          'data-tooltip-content': collapsed ? `${name}: ${warning}` : warning,
        }
      : collapsedTooltip(collapsed, name))}
    className={clsx(
      'flex gap-[12px] items-center justify-center group/profile hover:bg-boxHover rounded-e-[8px] cursor-pointer mobile:shrink-0 mobile:max-w-[220px]',
      dimmed && 'opacity-20 hover:opacity-100'
    )}
  >
    <div className="relative flex justify-center items-center gap-[6px]">
      {attention && <AttentionBadge />}
      <div className="h-full w-[4px] -ms-[12px] rounded-s-[3px] opacity-0 group-hover/profile:opacity-100 transition-opacity">
        <SVGLine />
      </div>
      <ImageWithFallback
        fallbackSrc={fallback}
        src={picture}
        className="rounded-[8px] min-w-[36px] min-h-[36px] object-cover"
        alt={alt}
        width={36}
        height={36}
      />
      {!!network && (
        <img
          src={`/icons/ads/${network}.png`}
          alt=""
          aria-hidden="true"
          width={18.41}
          height={18.41}
          className="absolute bottom-[5px] -end-[5px] z-10 rounded-[8px] border border-fifth"
        />
      )}
    </div>
    <div className="flex-1 min-w-0 group-[.sidebar]:hidden">
      <div className="text-[14px] whitespace-nowrap text-ellipsis overflow-hidden">
        {name}
      </div>
      {children}
    </div>
    <AdsMenu name={name} items={menu} />
  </div>
);

export const AdsAccountItem: FC<{
  account: AdAccountInterface;
  selected: boolean;
  collapsed: boolean;
  admin: boolean;
  // changes on it waiting for this admin's decision
  waiting?: number;
  onSelect: () => void;
  menu: AdsMenuItem[];
}> = ({ account, selected, collapsed, admin, waiting, onSelect, menu }) => {
  const t = useT();
  const expired = account.connection.refreshNeeded;
  return (
    <AdsRow
      picture={account.picture || `/icons/ads/${account.provider}.png`}
      fallback={`/icons/ads/${account.provider}.png`}
      alt={account.provider}
      network={account.picture ? account.provider : undefined}
      name={account.name}
      attention={expired}
      dimmed={!selected}
      warning={
        !expired
          ? undefined
          : admin
          ? t(
              'ads_connection_expired_click_reconnect',
              'The connection expired, click to reconnect'
            )
          : t(
              'ads_connection_expired_admin',
              'The connection expired, an admin has to reconnect it'
            )
      }
      collapsed={collapsed}
      onClick={onSelect}
      menu={menu}
    >
      {account.status !== 'ACTIVE' && (
        <AdsAccountStatusLabel status={account.status} />
      )}
      {!!waiting && (
        <div className="text-[12px] text-textItemBlur whitespace-nowrap">
          {t('ads_waiting_count', '{{count}} waiting for you', {
            count: waiting,
          })}
        </div>
      )}
    </AdsRow>
  );
};

// a connection none of whose ad accounts is managed yet: one click to
// choose them (or to reconnect it)
export const AdsPendingConnection: FC<{
  connection: AdsConnectionInterface;
  collapsed: boolean;
  admin: boolean;
  onClick: () => void;
  menu: AdsMenuItem[];
}> = ({ connection, collapsed, admin, onClick, menu }) => {
  const t = useT();
  const hint = !admin
    ? t(
        'ads_waiting_for_admin',
        'Waiting for an admin to choose its ad accounts'
      )
    : connection.refreshNeeded
    ? t('ads_connection_expired_click', 'Expired, click to reconnect')
    : t('ads_choose_its_accounts', 'Click to choose its ad accounts');
  return (
    <AdsRow
      picture={connection.picture || `/icons/ads/${connection.provider}.png`}
      fallback={`/icons/ads/${connection.provider}.png`}
      alt={connection.provider}
      network={connection.picture ? connection.provider : undefined}
      name={connection.name}
      attention
      warning={hint}
      collapsed={collapsed}
      onClick={onClick}
      menu={menu}
    >
      <div className="text-[12px] text-textItemBlur whitespace-nowrap text-ellipsis overflow-hidden">
        {hint}
      </div>
    </AdsRow>
  );
};
