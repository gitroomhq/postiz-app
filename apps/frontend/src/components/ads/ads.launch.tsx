'use client';

import {
  FC,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { useRouter } from 'next/navigation';
import { useDebounce } from 'use-debounce';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { showMediaBox } from '@gitroom/frontend/components/media/media.component';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { CloseIcon, EyeIcon } from '@gitroom/frontend/components/ui/icons';
import {
  useAdsAdmin,
  useSendAdsChange,
} from '@gitroom/frontend/components/ads/ads.changes';
import { useAdsStatuses } from '@gitroom/frontend/components/ads/ads.campaigns';
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import {
  formatAdsMoney,
  AdAccountInterface,
  AdsBoostablePostInterface,
  AdsCapabilitiesInterface,
  AdsChangeInterface,
  AdsMoneyInterface,
  AdsTargetingOptionInterface,
  adsLastDays,
  useAdAccounts,
  useAdsCampaigns,
  useAdsEntities,
  useAdsProviders,
  useAdsBoostablePosts,
  useAdsCapabilities,
  useAdsIdentities,
  useAdsSpendLimit,
  useAdsTargetingSearch,
} from '@gitroom/frontend/components/ads/use.ads';

const inputClass =
  'w-full h-[40px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[14px] outline-none focus:border-newTextColor/60 aria-[invalid=true]:border-red-400';

const linkClass =
  'text-[13px] text-textItemBlur hover:text-newTextColor underline';

const Field: FC<{
  id: string;
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  // "212 / 280", shown near the limit
  counter?: ReactNode;
  children: ReactNode;
}> = ({ id, label, required, optional, hint, error, counter, children }) => {
  const t = useT();
  return (
    <div className="flex flex-col gap-[6px] min-w-0">
      <div className="flex items-end gap-[8px]">
        <label htmlFor={id} className="flex-1 text-[13px] font-[500]">
          {label}
          {required && (
            <span aria-hidden="true" className="text-red-400">
              {' *'}
            </span>
          )}
          {optional && (
            <span className="font-[400] text-textItemBlur">
              {' '}
              {t('ads_optional', '(optional)')}
            </span>
          )}
        </label>
        {counter}
      </div>
      {children}
      {!!error && (
        <span id={`${id}-error`} className="text-[12px] text-red-400">
          {error}
        </span>
      )}
      {!!hint && !error && (
        <span className="text-[12px] text-textItemBlur">{hint}</span>
      )}
    </div>
  );
};

// "212 / 280" once the text is near the network's limit
const Counter: FC<{ length: number; limit?: number }> = ({ length, limit }) =>
  !limit || length < limit * 0.75 ? null : (
    <span
      className={clsx(
        'text-[12px]',
        length > limit ? 'text-red-400' : 'text-textItemBlur'
      )}
    >
      {length} / {limit}
    </span>
  );

const Section: FC<{ title: string; children: ReactNode }> = ({
  title,
  children,
}) => (
  <section className="flex flex-col gap-[14px] pb-[24px] border-b border-newBorder last:border-b-0 last:pb-0">
    <h3 className="text-[15px] font-[600]">{title}</h3>
    {children}
  </section>
);

// "2026-12-24T10:00" in the browser's time, as an ISO date for the server
const toIso = (value: string) =>
  value ? new Date(value).toISOString() : undefined;

const isVideo = (path: string) => /\.(mp4|mov|webm)(\?|$)/i.test(path);

// a Postiz post as text, for the preview and the campaign's name
const postText = (content: string) =>
  stripHtmlValidation('none', content, false, true, false).trim();

// "LEARN_MORE" as "Learn more"
const readable = (value: string) =>
  value
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

// the first picture or video of a post (kept as a JSON list)
const postMedia = (image?: string): string | undefined => {
  try {
    return JSON.parse(image || '[]')?.[0]?.path;
  } catch {
    return undefined;
  }
};

const shortDate = (date: Date) =>
  date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const DAY = 24 * 60 * 60 * 1000;

// what was chosen last time on this ad account, offered again
interface AdsLastUsed {
  identityId?: string;
  goal?: string;
  locations?: AdsTargetingOptionInterface[];
}
const lastUsedKey = (adAccountId: string) => `ads-last-used-${adAccountId}`;
const readLastUsed = (adAccountId: string): AdsLastUsed => {
  try {
    return JSON.parse(localStorage.getItem(lastUsedKey(adAccountId)) || '{}');
  } catch {
    return {};
  }
};

// Locations or interests, searched on the ad network and kept as it gave them
const AdsTargetingPicker: FC<{
  id: string;
  adAccountId: string;
  type: 'location' | 'interest';
  label: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
  value: AdsTargetingOptionInterface[];
  onChange: (value: AdsTargetingOptionInterface[]) => void;
  onBlur?: () => void;
}> = ({
  id,
  adAccountId,
  type,
  label,
  required,
  optional,
  error,
  value,
  onChange,
  onBlur,
}) => {
  const t = useT();
  const [text, setText] = useState('');
  const [q] = useDebounce(text, 400);
  const {
    data,
    isLoading,
    error: searchError,
  } = useAdsTargetingSearch(adAccountId, type, q);
  const chosen = new Set(value.map((v) => v.id));

  return (
    <Field
      id={id}
      label={label}
      required={required}
      optional={optional}
      error={error}
    >
      {!!value.length && (
        <div className="flex flex-wrap gap-[6px]">
          {value.map((option) => (
            <span
              key={option.id}
              className="inline-flex items-center gap-[6px] h-[28px] ps-[10px] pe-[4px] rounded-[6px] bg-boxFocused text-textItemFocused text-[13px] max-w-full"
            >
              <span className="truncate">{option.name}</span>
              <button
                type="button"
                onClick={() =>
                  onChange(value.filter((v) => v.id !== option.id))
                }
                aria-label={t('remove_item', 'Remove {{name}}', {
                  name: option.name,
                  interpolation: { escapeValue: false },
                })}
                className="w-[20px] h-[20px] rounded-[4px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={onBlur}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        placeholder={
          type === 'location'
            ? t('ads_search_locations', 'Search a country, region or city')
            : t('ads_search_interests', 'Search an interest')
        }
        className={inputClass}
      />
      {q.trim().length >= 2 && (
        <div className="flex flex-col max-h-[180px] overflow-y-auto rounded-[8px] border border-newTableBorder">
          {isLoading ? (
            <div className="p-[10px] text-[13px] text-textItemBlur">
              {t('loading', 'Loading...')}
            </div>
          ) : searchError ? (
            <div className="p-[10px] text-[13px] text-red-400">
              {searchError.message}
            </div>
          ) : !data?.length ? (
            <div className="p-[10px] text-[13px] text-textItemBlur">
              {t('ads_no_results', 'Nothing found')}
            </div>
          ) : (
            data.map((option) => (
              <button
                type="button"
                key={option.id}
                disabled={chosen.has(option.id)}
                onClick={() => {
                  onChange([...value, option]);
                  setText('');
                }}
                className="text-start px-[10px] py-[8px] text-[13px] hover:bg-boxHover disabled:opacity-40"
              >
                <div className="truncate">{option.name}</div>
                <div className="text-[12px] text-textItemBlur truncate">
                  {option.description || option.type}
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </Field>
  );
};

// The ad roughly as people see it. Each network draws it its own way, so
// it only follows the network's kind of layout: a feed post or a Pin.
const AdsPreview: FC<{
  network: string;
  layout: AdsCapabilitiesInterface['preview'];
  name?: string;
  picture?: string;
  text: string;
  headline?: string;
  link?: string;
  button?: string;
  media?: string;
  // what the picture is, while there is none
  mediaPlaceholder: string;
}> = ({
  network,
  layout,
  name,
  picture,
  text,
  headline,
  link,
  button,
  media,
  mediaPlaceholder,
}) => {
  const t = useT();
  const domain = useMemo(() => {
    try {
      return new URL(link || '').hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }, [link]);

  const who = name || t('ads_preview_identity', 'Your page or account');
  const avatar = (size: number) => (
    <img
      src={picture || '/no-picture.jpg'}
      alt=""
      style={{ width: size, height: size }}
      className="rounded-full object-cover shrink-0"
    />
  );
  const picturePart = (className: string) =>
    !media ? (
      <div
        className={clsx(
          'flex items-center justify-center p-[16px] text-center text-[13px] text-textItemBlur bg-newBgColor',
          className
        )}
      >
        {mediaPlaceholder}
      </div>
    ) : (
      <div className={clsx('w-full overflow-hidden bg-black', className)}>
        <VideoOrImage
          src={media}
          autoplay={false}
          videoClassName="object-cover"
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-[10px]">
      <div className="text-[13px] font-[500] text-textItemBlur">
        {t('ads_preview', 'Preview')}
      </div>
      {layout === 'pin' ? (
        <div className="w-full max-w-[260px] mx-auto flex flex-col gap-[8px]">
          <div className="rounded-[16px] overflow-hidden">
            {picturePart('aspect-[2/3]')}
          </div>
          <div className="flex flex-col gap-[6px] px-[4px]">
            {!!headline && (
              <div className="text-[15px] font-[600] break-words">
                {headline}
              </div>
            )}
            <div
              className={clsx(
                'text-[13px] line-clamp-3 break-words',
                !text && 'text-textItemBlur'
              )}
            >
              {text || t('ads_preview_text', 'Your text appears here')}
            </div>
            <div className="flex items-center gap-[8px] min-w-0">
              {avatar(24)}
              <div className="min-w-0 text-[12px]">
                <div className="truncate font-[500]">{who}</div>
                <div className="text-textItemBlur">
                  {t('ads_preview_label', 'Ad')}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-[12px] border border-newTableBorder bg-newBgColorInner overflow-hidden">
          <div className="flex items-center gap-[10px] p-[12px] min-w-0">
            {avatar(36)}
            <div className="min-w-0">
              <div className="text-[14px] font-[600] truncate">{who}</div>
              <div className="text-[12px] text-textItemBlur">
                {t('ads_preview_label', 'Ad')}
              </div>
            </div>
          </div>
          <div
            className={clsx(
              'px-[12px] pb-[12px] text-[14px] whitespace-pre-wrap break-words',
              !text && 'text-textItemBlur'
            )}
          >
            {text || t('ads_preview_text', 'Your text appears here')}
          </div>
          {picturePart('aspect-[1.91/1] max-h-[420px]')}
          {(!!domain || !!headline || !!button) && (
            <div className="flex items-center gap-[12px] p-[12px] bg-newBgColor">
              <div className="flex-1 min-w-0">
                {!!domain && (
                  <div className="text-[11px] uppercase text-textItemBlur truncate">
                    {domain}
                  </div>
                )}
                {!!headline && (
                  <div className="text-[14px] font-[600] truncate">
                    {headline}
                  </div>
                )}
              </div>
              {!!button && (
                <span className="shrink-0 h-[32px] px-[12px] rounded-[6px] bg-btnSimple text-btnText text-[13px] font-[600] flex items-center">
                  {button}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      <div className="text-[12px] text-textItemBlur">
        {t(
          'ads_preview_approximate',
          'Approximate. {{network}} decides the final look.',
          { network, interpolation: { escapeValue: false } }
        )}
      </div>
    </div>
  );
};

// The frame of "Create ad" and "Promote a post": a header, the form with
// the preview next to it (a tab on phones), and the footer with what it
// does to the spend and the button
const AdsSheet: FC<{
  title: string;
  close: () => void;
  preview?: ReactNode;
  showPreview?: boolean;
  onPreview?: (show: boolean) => void;
  footer?: ReactNode;
  children: ReactNode;
}> = ({ title, close, preview, showPreview, onPreview, footer, children }) => {
  const t = useT();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  // starts on the title, so a screen reader reads what opened
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <div className="w-full h-full mobile:h-[100dvh] p-[40px] mobile:p-0 flex justify-center text-newTextColor">
      <div
        role="dialog"
        aria-labelledby={titleId}
        className="w-full max-w-[1120px] h-full min-h-0 flex flex-col bg-newBgColorInner rounded-[20px] mobile:rounded-none overflow-hidden"
      >
        <div className="h-[65px] mobile:h-[56px] shrink-0 flex items-center gap-[12px] px-[20px] mobile:px-[16px] bg-newBgColor border-b border-newBorder">
          <h2
            id={titleId}
            ref={heading}
            tabIndex={-1}
            className="flex-1 min-w-0 truncate text-[20px] mobile:text-[16px] font-[600] outline-none"
          >
            {title}
          </h2>
          {!!preview && !!onPreview && (
            <button
              type="button"
              aria-pressed={!!showPreview}
              onClick={() => onPreview(!showPreview)}
              className={clsx(
                'hidden mobile:flex items-center gap-[6px] h-[32px] px-[10px] rounded-[6px] text-[13px] font-[500]',
                showPreview
                  ? 'bg-boxFocused text-textItemFocused'
                  : 'text-textItemBlur'
              )}
            >
              <EyeIcon size={18} />
              {t('ads_preview', 'Preview')}
            </button>
          )}
          <button
            type="button"
            onClick={close}
            aria-label={t('close', 'Close')}
            className="w-[32px] h-[32px] flex items-center justify-center rounded-[6px] text-[#A3A3A3] hover:text-newTextColor"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="flex-1 min-h-0 flex">
          <div
            className={clsx(
              'flex-1 min-w-0 overflow-y-auto scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner',
              showPreview && 'mobile:hidden'
            )}
          >
            <div className="p-[20px] mobile:p-[16px] pb-[40px] flex flex-col gap-[24px]">
              {children}
            </div>
          </div>
          {!!preview && (
            <div
              className={clsx(
                'w-[400px] tablet:w-[340px] mobile:!w-full shrink-0 border-s border-newBorder mobile:border-s-0 overflow-y-auto',
                !showPreview && 'mobile:hidden'
              )}
            >
              <div className="p-[20px] mobile:p-[16px]">{preview}</div>
            </div>
          )}
        </div>
        {!!footer && (
          <div className="shrink-0 border-t border-newBorder bg-newBgColor">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

type AdsProblem = {
  field: string;
  message: string;
  // missing (named in "Still needed") or wrong (shown once left)
  required: boolean;
  // its name in "Still needed: …"
  short?: string;
};

// A new ad: in a new campaign made from scratch, or in an ad set that
// already exists, or a Postiz post promoted (boost). Created paused unless
// "start" is ticked, through the same approval and spend limit as any other
// change.
export const AdsLaunchModal: FC<{
  account: AdAccountInterface;
  // the Ads page: the ad accounts it can be created on
  accounts?: AdAccountInterface[];
  onAccount?: (adAccountId: string) => void;
  // the calendar: promote this post, nothing else
  post?: AdsBoostablePostInterface;
  // "Add ad" of an ad set in the campaigns list
  campaignId?: string;
  adSet?: { id: string; name: string };
  // closes it without asking
  dismiss: () => void;
  onSent: (change: AdsChangeInterface) => void;
}> = (props) => {
  const { account, accounts, onAccount, dismiss, onSent } = props;
  const t = useT();
  const uid = useId();
  const send = useSendAdsChange();
  const admin = useAdsAdmin();
  const statuses = useAdsStatuses();
  const providers = useAdsProviders();
  const capabilities = useAdsCapabilities(account.id);
  const spendLimit = useAdsSpendLimit(account.id);
  const [last] = useState(() => readLastUsed(account.id));
  // the dates of "7 days" are counted from when the form opened
  const [openedAt] = useState(() => Date.now());

  const [kind, setKind] = useState<'campaign' | 'boost'>(
    props.post ? 'boost' : 'campaign'
  );
  const [campaignId, setCampaignId] = useState(props.campaignId || '');
  const [adSetId, setAdSetId] = useState(props.adSet?.id || '');
  const [postId, setPostId] = useState(props.post?.id || '');
  const [goal, setGoal] = useState(last.goal || '');
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [adName, setAdName] = useState('');
  const [budgetChoice, setBudgetChoice] = useState<'' | 'DAILY' | 'LIFETIME'>(
    ''
  );
  const [amount, setAmount] = useState('');
  const [duration, setDuration] = useState<7 | 14 | 30 | 'custom'>(7);
  const [showDates, setShowDates] = useState(false);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [locations, setLocations] = useState<AdsTargetingOptionInterface[]>(
    last.locations || []
  );
  const [narrow, setNarrow] = useState(false);
  const [interests, setInterests] = useState<AdsTargetingOptionInterface[]>([]);
  const [ageMin, setAgeMin] = useState('18');
  const [ageMax, setAgeMax] = useState('65');
  const [gender, setGender] = useState<'all' | 'male' | 'female'>('all');
  const [declarations, setDeclarations] = useState<Record<string, string>>({});
  const [activate, setActivate] = useState(false);
  const [identityId, setIdentityId] = useState(last.identityId || '');
  const [text, setText] = useState('');
  const [headline, setHeadline] = useState('');
  const [link, setLink] = useState('');
  const [callToAction, setCallToAction] = useState('');
  const [media, setMedia] = useState<{ id: string; path: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState<string[]>([]);
  const [serverError, setServerError] = useState('');
  const [showPreview, setShowPreview] = useState(false);

  const data: AdsCapabilitiesInterface | undefined = capabilities.data;
  const fromScratch = kind === 'campaign';
  const identities = useAdsIdentities(account.id, fromScratch);
  const posts = useAdsBoostablePosts(account.id, kind === 'boost');
  // a new ad can go in a campaign that exists
  const placing = fromScratch && !!data?.createAd;
  const range = useMemo(
    () => adsLastDays(30, account.timezoneName),
    [account.timezoneName]
  );
  const campaigns = useAdsCampaigns(account.id, range, !placing);
  const adSets = useAdsEntities(
    account.id,
    'ADSET',
    placing ? campaignId : '',
    range
  );

  const network =
    (providers.data || []).find((p) => p.identifier === account.provider)
      ?.name || account.provider;
  const level = data?.levels.ADSET || t('ads_ad_set', 'Ad set');
  // what can still take a new ad
  const openCampaigns = (campaigns.data || []).filter(
    (campaign) => campaign.status !== 'ARCHIVED'
  );
  const openAdSets = (adSets.data || []).filter(
    (adSet) => adSet.status !== 'ARCHIVED'
  );
  const campaign = openCampaigns.find((c) => c.id === campaignId);
  const adSet = openAdSets.find((a) => a.id === adSetId);
  const adSetName =
    adSet?.name || (props.adSet?.id === adSetId ? props.adSet.name : '');

  // boost: a post; campaign: a new campaign; ad: a new ad in an ad set that
  // exists; pick: a campaign that exists, its ad set still to choose
  const mode: 'boost' | 'campaign' | 'ad' | 'pick' =
    kind === 'boost'
      ? 'boost'
      : !campaignId
      ? 'campaign'
      : adSetId
      ? 'ad'
      : 'pick';
  const withCampaign = mode === 'campaign' || mode === 'boost';
  const withCreative = mode === 'campaign' || mode === 'ad';

  const goalLabels: Record<string, string> = {
    AWARENESS: t('ads_goal_awareness', 'Awareness (reach the most people)'),
    TRAFFIC: t('ads_goal_traffic', 'Traffic (visits to a link)'),
    ENGAGEMENT: t(
      'ads_goal_engagement',
      'Engagement (likes, comments, shares)'
    ),
    VIDEO_VIEWS: t('ads_goal_video_views', 'Video views'),
    LEADS: t('ads_goal_leads', 'Leads'),
    SALES: t('ads_goal_sales', 'Sales'),
  };
  const goalNames: Record<string, string> = {
    AWARENESS: t('ads_goal_awareness_short', 'Awareness'),
    TRAFFIC: t('ads_goal_traffic_short', 'Traffic'),
    ENGAGEMENT: t('ads_goal_engagement_short', 'Engagement'),
    VIDEO_VIEWS: t('ads_goal_video_views', 'Video views'),
    LEADS: t('ads_goal_leads', 'Leads'),
    SALES: t('ads_goal_sales', 'Sales'),
  };
  const goals = (kind === 'boost' ? data?.boost.goals : data?.goals) || [];
  const chosenGoal = goals.includes(goal) ? goal : goals[0] || '';
  // a promoted post takes a link and a button only for traffic, what was
  // typed for a new ad isn't sent with it
  const linkUsed =
    withCreative || (mode === 'boost' && chosenGoal === 'TRAFFIC');
  const sentLink = linkUsed ? link.trim() : '';
  const sentButton = linkUsed ? callToAction : '';
  // the network's rule for the picture (the server checks it again)
  const mediaRule = data?.media || {
    required: false,
    types: ['image', 'video'],
  };
  const limits = data?.textLimits || {};
  const identity =
    (identities.data || []).find((i) => i.id === identityId) ||
    (identities.data?.length === 1 ? identities.data[0] : undefined);
  const post =
    (posts.data || []).find((p) => p.id === postId) ||
    (props.post?.id === postId ? props.post : undefined);

  // named for the goal and the day unless renamed
  const autoName =
    kind === 'boost'
      ? t('ads_auto_name_boost', 'Promote: {{text}} · {{date}}', {
          text: postText(post?.content || '').slice(0, 30) || network,
          date: shortDate(new Date(openedAt)),
          interpolation: { escapeValue: false },
        })
      : `${goalNames[chosenGoal] || chosenGoal} · ${shortDate(
          new Date(openedAt)
        )}`;
  const campaignName = name.trim() || autoName;

  const budgetType = budgetChoice || (kind === 'boost' ? 'LIFETIME' : 'DAILY');
  // a scheduled post is promoted once it is published, "7 days" count from
  // then
  const publishAt =
    kind === 'boost' && post ? new Date(post.publishDate).getTime() : 0;
  const money = Number(amount);
  const datesOn = budgetType === 'LIFETIME' ? duration === 'custom' : showDates;
  const startDate = datesOn && startTime ? new Date(startTime) : undefined;
  const endDate =
    budgetType === 'LIFETIME' && duration !== 'custom'
      ? new Date(
          (startDate?.getTime() || Math.max(openedAt, publishAt)) +
            duration * DAY
        )
      : datesOn && endTime
      ? new Date(endTime)
      : undefined;
  // an ad without a status of its own runs at once in a running ad set
  // (the server decides it the same way)
  const runsAtOnce =
    mode === 'ad' && !!data && !data.adStatus && adSet?.status !== 'PAUSED';
  const turnsOn =
    mode === 'ad' && data && !data.adStatus ? runsAtOnce : activate;
  // a person who isn't an admin sends what adds spend for approval
  const needsApproval = !admin && turnsOn;

  const fieldId = useCallback((field: string) => `${uid}-${field}`, [uid]);
  // another kind of ad asks for other fields: no error until "Create" again
  const restart = () => {
    setTried(false);
    setServerError('');
  };

  // what keeps it from being sent, in the order of the form
  const problems = ((): AdsProblem[] => {
    const list: AdsProblem[] = [];
    if (!data) {
      return list;
    }
    const need = (field: string, short: string, message: string) =>
      list.push({ field, short, message, required: true });
    const wrong = (field: string, message: string) =>
      list.push({ field, message, required: false });

    if (mode === 'pick') {
      need(
        'adSet',
        level.toLowerCase(),
        t('ads_missing_ad_set', 'Choose the {{level}} the ad goes in', {
          level: level.toLowerCase(),
          interpolation: { escapeValue: false },
        })
      );
      return list;
    }
    if (mode === 'boost' && !post) {
      need(
        'post',
        t('ads_need_post', 'the post'),
        t('ads_missing_post', 'Choose the post to promote')
      );
    }
    if (withCampaign) {
      for (const declaration of data.declarations) {
        if (!declarations[declaration.id]) {
          need(
            `declaration-${declaration.id}`,
            // the questions are long, named once in "Still needed"
            t('ads_need_answers', 'the questions about the ad'),
            t('ads_missing_answer', 'Answer the question about the ad')
          );
        }
      }
    }
    if (withCreative) {
      if (!identity) {
        need(
          'identity',
          t('ads_need_identity', 'who it runs as'),
          t('ads_missing_identity', 'Choose who the ad runs as')
        );
      }
      if (!text.trim()) {
        need(
          'text',
          t('ads_need_text', 'text'),
          t('ads_missing_text', 'Write the text of the ad')
        );
      } else if (limits.text && text.length > limits.text) {
        wrong(
          'text',
          t('ads_too_long', 'Up to {{count}} characters on {{network}}', {
            count: limits.text,
            network,
            interpolation: { escapeValue: false },
          })
        );
      }
      if (limits.headline && headline.length > limits.headline) {
        wrong(
          'headline',
          t('ads_too_long', 'Up to {{count}} characters on {{network}}', {
            count: limits.headline,
            network,
            interpolation: { escapeValue: false },
          })
        );
      }
      if (!media && mediaRule.required) {
        need(
          'media',
          mediaRule.types.includes('video')
            ? t('ads_need_media', 'an image or a video')
            : t('ads_need_image', 'an image'),
          mediaRule.types.includes('video')
            ? t('ads_missing_media', 'Choose an image or a video')
            : t('ads_missing_image', 'Choose an image')
        );
      } else if (
        media &&
        isVideo(media.path) &&
        !mediaRule.types.includes('video')
      ) {
        wrong(
          'media',
          t(
            'ads_image_only',
            'A new ad on this ad network takes an image, not a video'
          )
        );
      }
    }
    if (sentLink && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(sentLink)) {
      wrong(
        'link',
        t('ads_bad_link', 'Enter the full link, starting with https://')
      );
    } else if (
      !link.trim() &&
      mode === 'campaign' &&
      chosenGoal === 'TRAFFIC'
    ) {
      need(
        'link',
        t('ads_need_link', 'a link'),
        t('ads_missing_link', 'A traffic campaign needs a link')
      );
    }
    if (!withCampaign) {
      return list;
    }
    if (!locations.length) {
      need(
        'locations',
        t('ads_need_location', 'a location'),
        t('ads_missing_location', 'Choose at least one location')
      );
    }
    if (data.targeting.age) {
      const from = Number(ageMin);
      const to = Number(ageMax);
      if (!(from >= 13 && to <= 65 && from <= to)) {
        wrong(
          'age',
          t(
            'ads_bad_age',
            'Ages go from 13 to 65, and "from" is not above "to"'
          )
        );
      }
    }
    const max =
      budgetType === 'DAILY'
        ? spendLimit.data?.limit?.maxDailyBudget
        : spendLimit.data?.limit?.maxLifetimeBudget;
    if (!amount.trim()) {
      need(
        'budget',
        t('ads_need_budget', 'a budget'),
        t('ads_missing_budget', 'Set a budget')
      );
    } else if (!(money > 0)) {
      wrong('budget', t('ads_bad_budget', 'Enter an amount above 0'));
    } else if (
      budgetType === 'DAILY' &&
      account.currency === 'USD' &&
      !!data.minimumDailyBudgetUsd &&
      money < data.minimumDailyBudgetUsd
    ) {
      wrong(
        'budget',
        t('ads_budget_minimum', 'At least {{amount}} a day on {{network}}', {
          amount: formatAdsMoney(data.minimumDailyBudgetUsd, 'USD'),
          network,
          interpolation: { escapeValue: false },
        })
      );
    } else if (typeof max === 'number' && money > max) {
      wrong(
        'budget',
        budgetType === 'DAILY'
          ? t(
              'ads_budget_above_limit_daily',
              "Above this ad account's spend limit of {{amount}} a day",
              {
                amount: formatAdsMoney(max, account.currency),
                interpolation: { escapeValue: false },
              }
            )
          : t(
              'ads_budget_above_limit_total',
              "Above this ad account's spend limit of {{amount}} in total",
              {
                amount: formatAdsMoney(max, account.currency),
                interpolation: { escapeValue: false },
              }
            )
      );
    }
    if (budgetType === 'LIFETIME' && duration === 'custom' && !endTime) {
      need(
        'end',
        t('ads_need_end', 'an end date'),
        t('ads_missing_end', 'A budget in total needs an end date')
      );
    } else if (endDate && startDate && endDate <= startDate) {
      wrong('end', t('ads_end_before_start', 'The end is before the start'));
    } else if (endDate && endDate.getTime() <= openedAt) {
      wrong('end', t('ads_end_past', 'The end is in the past'));
    }
    return list;
  })();

  // a missing field shows once "Create" was clicked, a wrong one as soon
  // as it is left
  const errorOf = (field: string) => {
    const problem = problems.find((p) => p.field === field);
    return problem && (tried || (!problem.required && touched.includes(field)))
      ? problem.message
      : undefined;
  };
  const touch = (field: string) =>
    setTouched((current) =>
      current.includes(field) ? current : [...current, field]
    );
  const inputProps = (field: string) => {
    const error = errorOf(field);
    return {
      id: fieldId(field),
      'aria-invalid': !!error || undefined,
      'aria-describedby': error ? `${fieldId(field)}-error` : undefined,
      onBlur: () => touch(field),
    };
  };

  // the field of a problem, opened first when it is folded away
  const focusField = (field: string) => {
    setShowPreview(false);
    if (field === 'age') {
      setNarrow(true);
    }
    if (field === 'end') {
      setShowDates(true);
    }
    setTimeout(() => {
      const element = document.getElementById(fieldId(field));
      element?.scrollIntoView({ block: 'center' });
      element?.focus();
    });
  };

  const submit = async () => {
    if (sending || !data) {
      return;
    }
    setTried(true);
    setServerError('');
    if (problems.length) {
      focusField(problems[0].field);
      return;
    }

    setSending(true);
    const creative = {
      identityId: identity?.id || '',
      text,
      ...(headline ? { headline } : {}),
      ...(sentLink ? { link: sentLink } : {}),
      ...(sentButton ? { callToAction: sentButton } : {}),
      media: media ? [media.id] : [],
    };
    const common = {
      name: campaignName,
      goal: chosenGoal,
      budget: { type: budgetType, amount: money },
      schedule: {
        startTime: datesOn ? toIso(startTime) : undefined,
        endTime:
          budgetType === 'LIFETIME' && duration !== 'custom'
            ? new Date(
                (startDate?.getTime() || Math.max(Date.now(), publishAt)) +
                  duration * DAY
              ).toISOString()
            : datesOn
            ? toIso(endTime)
            : undefined,
      },
      targeting: {
        locations,
        ...(data.targeting.age
          ? {
              ageMin: Number(ageMin) || undefined,
              ageMax: Number(ageMax) || undefined,
            }
          : {}),
        ...(data.targeting.genders && gender !== 'all'
          ? { genders: [gender] }
          : {}),
        ...(interests.length ? { interests } : {}),
      },
      declarations: Object.fromEntries(
        Object.entries(declarations).map(([key, answer]) => [key, [answer]])
      ),
      activate,
    };

    const onError = (message: string) => setServerError(message);
    const change =
      mode === 'ad'
        ? await send(
            account.id,
            'ad',
            {
              // named after its text when no name is given
              name: adName.trim() || (headline || text).trim().slice(0, 60),
              adSetId,
              creative,
              activate: data.adStatus && activate,
            },
            onError
          )
        : mode === 'boost'
        ? await send(
            account.id,
            'boost',
            {
              ...common,
              postId,
              ...(sentLink ? { link: sentLink } : {}),
              ...(sentButton ? { callToAction: sentButton } : {}),
            },
            onError
          )
        : await send(account.id, 'campaign', { ...common, creative }, onError);

    setSending(false);
    if (!change) {
      return;
    }
    try {
      localStorage.setItem(
        lastUsedKey(account.id),
        JSON.stringify({
          identityId: identity?.id || last.identityId,
          goal: withCampaign ? chosenGoal : last.goal,
          locations: withCampaign ? locations : last.locations,
        } satisfies AdsLastUsed)
      );
    } catch {
      // private browsing, nothing to keep
    }
    onSent(change);
  };

  const title = props.post
    ? t('ads_promote_post', 'Promote a post')
    : t('ads_create_ad', 'Create ad');

  // like the post composer: asks only when something typed would be lost
  const dirty =
    !!(text || headline || link || amount || media || adName || name) ||
    !!Object.keys(declarations).length ||
    !!interests.length ||
    (!props.post && !!postId) ||
    locations.length !== (last.locations || []).length;
  const askClose = async () => {
    if (
      !dirty ||
      (await deleteDialog(
        t(
          'are_you_sure_you_want_to_close_this_modal_all_data_will_be_lost',
          'Are you sure you want to close this modal? (all data will be lost)'
        ),
        t('yes_close_it', 'Yes, close it!')
      ))
    ) {
      dismiss();
    }
  };

  if (capabilities.isLoading || capabilities.error || !data) {
    return (
      <AdsSheet title={title} close={dismiss}>
        {capabilities.isLoading ? (
          <div className="flex justify-center py-[24px]">
            <LoadingComponent />
          </div>
        ) : (
          <div className="text-[14px] text-red-400">
            {capabilities.error?.message}
          </div>
        )}
      </AdsSheet>
    );
  }

  const moneyOf = (value: number) => formatAdsMoney(value, account.currency);
  const budgetOf = (budget?: AdsMoneyInterface, daily?: boolean) =>
    !budget
      ? ''
      : daily
      ? t('ads_amount_a_day', '{{amount}} a day', {
          amount: formatAdsMoney(budget.amount, budget.currency),
          interpolation: { escapeValue: false },
        })
      : t('ads_amount_in_total', '{{amount}} in total', {
          amount: formatAdsMoney(budget.amount, budget.currency),
          interpolation: { escapeValue: false },
        });
  // the budget a new ad in an ad set shares: the ad set's, or its campaign's
  const sharedBudget = adSet?.dailyBudget
    ? budgetOf(adSet.dailyBudget, true)
    : adSet?.lifetimeBudget
    ? budgetOf(adSet.lifetimeBudget)
    : campaign?.dailyBudget
    ? budgetOf(campaign.dailyBudget, true)
    : campaign?.lifetimeBudget
    ? budgetOf(campaign.lifetimeBudget)
    : '';
  const optionLabel = (
    item: { name: string; status: keyof typeof statuses } & {
      dailyBudget?: AdsMoneyInterface;
      lifetimeBudget?: AdsMoneyInterface;
    }
  ) =>
    [
      item.name,
      statuses[item.status],
      budgetOf(item.dailyBudget, true) || budgetOf(item.lifetimeBudget),
    ]
      .filter(Boolean)
      .join(' · ');

  // the summary of the footer: what is created, what it can spend, and
  // when it starts
  const what =
    mode === 'ad' || mode === 'pick'
      ? t('ads_summary_ad', '1 new ad in "{{adSet}}" ({{campaign}}).', {
          adSet: adSetName || level,
          campaign: campaign?.name || '',
          interpolation: { escapeValue: false },
        })
      : mode === 'boost'
      ? t(
          'ads_summary_boost',
          'New campaign "{{name}}" that promotes the post on {{network}}.',
          { name: campaignName, network, interpolation: { escapeValue: false } }
        )
      : t(
          'ads_summary_campaign',
          'New campaign "{{name}}" with 1 {{level}} and 1 ad on {{network}}.',
          {
            name: campaignName,
            level: level.toLowerCase(),
            network,
            interpolation: { escapeValue: false },
          }
        );

  const until = endDate ? shortDate(endDate) : '';
  const spend = (() => {
    if (mode === 'ad' || mode === 'pick') {
      return sharedBudget
        ? t(
            'ads_summary_shared_budget',
            'No new budget: it shares the {{budget}} of "{{name}}".',
            {
              budget: sharedBudget,
              name:
                adSet?.dailyBudget || adSet?.lifetimeBudget
                  ? adSetName
                  : campaign?.name || '',
              interpolation: { escapeValue: false },
            }
          )
        : t(
            'ads_summary_no_new_budget',
            'No new budget: it uses the budget of its {{level}} or campaign.',
            {
              level: level.toLowerCase(),
              interpolation: { escapeValue: false },
            }
          );
    }
    if (!(money > 0)) {
      return '';
    }
    const values = {
      amount: moneyOf(money),
      week: moneyOf(money * 7),
      date: until,
      network,
      interpolation: { escapeValue: false },
    };
    const words =
      budgetType === 'LIFETIME'
        ? until
          ? t(
              'ads_spend_total',
              'Up to {{amount}} in total, until {{date}}.',
              values
            )
          : t('ads_spend_total_open', 'Up to {{amount}} in total.', values)
        : data.budgetPacing === 'average'
        ? until
          ? t(
              'ads_spend_average_until',
              'About {{amount}} a day on average until {{date}}. {{network}} can spend more than {{amount}} on some days.',
              values
            )
          : t(
              'ads_spend_average',
              'About {{amount}} a day on average (about {{week}} a week), no end date. {{network}} can spend more than {{amount}} on some days.',
              values
            )
        : data.budgetPacing === 'even'
        ? until
          ? t(
              'ads_spend_even_until',
              '{{amount}} a day until {{date}}.',
              values
            )
          : t('ads_spend_even', '{{amount}} a day, no end date.', values)
        : until
        ? t(
            'ads_spend_target_until',
            'Daily budget {{amount}} until {{date}}.',
            values
          )
        : t(
            'ads_spend_target',
            'Daily budget {{amount}}, no end date, until you pause it.',
            values
          );
    return data.budgetTypeLocked
      ? `${words} ${
          budgetType === 'DAILY'
            ? t(
                'ads_budget_locked_daily',
                '{{network}} won\'t let you switch it to "in total" later.',
                values
              )
            : t(
                'ads_budget_locked_total',
                '{{network}} won\'t let you switch it to "per day" later.',
                values
              )
        }`
      : words;
  })();

  const state =
    mode === 'ad' && !data.adStatus
      ? runsAtOnce
        ? needsApproval
          ? t(
              'ads_state_no_status_approval',
              'An admin approves it in Changes before it runs: {{network}} ads have no on and off of their own.',
              { network, interpolation: { escapeValue: false } }
            )
          : t(
              'ads_state_no_status',
              'It runs as soon as it is added: {{network}} ads have no on and off of their own.',
              { network, interpolation: { escapeValue: false } }
            )
        : t(
            'ads_state_no_status_paused',
            'It runs once the {{level}} is turned on.',
            {
              level: level.toLowerCase(),
              interpolation: { escapeValue: false },
            }
          )
      : !activate
      ? mode === 'ad'
        ? t(
            'ads_state_ad_paused',
            'Added paused. It runs only once you turn it on.'
          )
        : t(
            'ads_state_paused',
            'Created paused. Nothing spends until you turn it on.'
          )
      : needsApproval
      ? t(
          'ads_state_approval',
          'An admin approves it in Changes before anything spends.'
        )
      : mode === 'ad'
      ? t(
          'ads_state_ad_on',
          'It runs as soon as it is added, while its {{level}} and campaign are on.',
          { level: level.toLowerCase(), interpolation: { escapeValue: false } }
        )
      : t('ads_state_on', 'It starts spending as soon as it is created.');
  const fee = t(
    'ads_no_fee',
    '{{network}} bills the ad account directly. Postiz takes no fee.',
    { network, interpolation: { escapeValue: false } }
  );

  // the footer on phones, in one line
  const short = [
    mode === 'ad' || mode === 'pick'
      ? t('ads_short_in', 'In "{{name}}"', {
          name: adSetName || level,
          interpolation: { escapeValue: false },
        })
      : money > 0
      ? budgetType === 'DAILY'
        ? t('ads_amount_a_day', '{{amount}} a day', {
            amount: moneyOf(money),
            interpolation: { escapeValue: false },
          })
        : t('ads_amount_in_total', '{{amount}} in total', {
            amount: moneyOf(money),
            interpolation: { escapeValue: false },
          })
      : t('ads_short_no_budget', 'No budget yet'),
    withCampaign
      ? until
        ? t('ads_short_until', 'until {{date}}', { date: until })
        : t('ads_short_no_end', 'no end')
      : '',
    needsApproval
      ? t('ads_short_approval', 'needs approval')
      : turnsOn
      ? t('ads_short_on', 'starts at once')
      : t('ads_short_paused', 'paused'),
  ]
    .filter(Boolean)
    .join(' · ');

  const buttonLabel = needsApproval
    ? t('ads_send_for_approval', 'Send for approval')
    : mode === 'boost'
    ? activate
      ? t('ads_promote_and_start', 'Promote and start spending')
      : t('ads_create_paused_promotion', 'Create paused promotion')
    : mode === 'ad' || mode === 'pick'
    ? !data.adStatus
      ? runsAtOnce
        ? t('ads_add_and_run', 'Add ad and start running')
        : t('ads_add_ad', 'Add ad')
      : activate
      ? t('ads_add_and_turn_on', 'Add ad and turn it on')
      : t('ads_add_paused_ad', 'Add paused ad')
    : activate
    ? t('ads_create_and_start', 'Create ad and start spending')
    : t('ads_create_paused_ad', 'Create paused ad');

  const stillNeeded = Array.from(
    new Set(problems.filter((p) => p.required && p.short).map((p) => p.short!))
  );
  const showProblems = tried && !!problems.length;
  // an ad in an ad set without a status of its own: nothing to turn on
  const canActivate = mode !== 'pick' && !(mode === 'ad' && !data.adStatus);

  const footer = (
    <div className="flex items-center gap-[20px] px-[20px] py-[14px] mobile:flex-col mobile:items-stretch mobile:gap-[10px] mobile:px-[16px] mobile:py-[12px]">
      <div className="flex-1 min-w-0 flex flex-col gap-[2px] text-[13px]">
        {showProblems ? (
          <div role="alert" className="flex flex-col gap-[4px]">
            <div className="font-[600] text-red-400">
              {problems.length === 1
                ? t('ads_fix_one', 'Fix 1 thing first')
                : t('ads_fix_many', 'Fix {{count}} things first', {
                    count: problems.length,
                  })}
            </div>
            <div className="flex flex-wrap gap-x-[14px] gap-y-[2px]">
              {problems.map((problem) => (
                <button
                  type="button"
                  key={problem.field}
                  onClick={() => focusField(problem.field)}
                  className="text-[12px] text-start underline text-newTextColor hover:text-red-400"
                >
                  {problem.message}
                </button>
              ))}
            </div>
          </div>
        ) : serverError ? (
          <div role="alert" className="text-red-400">
            {serverError}
          </div>
        ) : (
          <>
            <div className="mobile:hidden font-[500] truncate">{what}</div>
            {/* "a budget" is in "Still needed" until there is one */}
            {(money > 0 || !withCampaign) && (
              <div className="mobile:hidden">{spend}</div>
            )}
            {/* the budget field says it when there is one */}
            <div className="mobile:hidden text-textItemBlur">
              {withCampaign ? state : `${state} ${fee}`}
            </div>
            <div className="hidden mobile:block font-[500]">{short}</div>
            {!!stillNeeded.length && (
              <div role="status" className="text-textItemBlur">
                {t('ads_still_needed', 'Still needed: {{list}}', {
                  list: stillNeeded.join(', '),
                  interpolation: { escapeValue: false },
                })}
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex items-center gap-[16px] shrink-0 mobile:flex-col mobile:items-stretch mobile:gap-[10px]">
        {canActivate && (
          <label className="flex items-center gap-[8px] text-[13px] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={activate}
              onChange={(event) => setActivate(event.target.checked)}
              className="w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
            />
            {mode === 'ad'
              ? t('ads_turn_on_once_added', 'Turn it on once added')
              : t('ads_start_once_created', 'Start spending once created')}
          </label>
        )}
        <Button
          onClick={submit}
          loading={sending}
          className="rounded-[8px] min-w-[180px] mobile:w-full"
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  );

  const preview = (
    <AdsPreview
      network={network}
      layout={data.preview}
      name={kind === 'boost' ? post?.integration.name : identity?.name}
      picture={kind === 'boost' ? post?.integration.picture : identity?.picture}
      text={kind === 'boost' ? postText(post?.content || '') : text}
      headline={kind === 'boost' ? undefined : headline}
      link={sentLink}
      button={sentButton ? readable(sentButton) : undefined}
      media={kind === 'boost' ? postMedia(post?.image) : media?.path}
      mediaPlaceholder={
        kind === 'boost'
          ? t('ads_preview_post_media', "The post's picture or video")
          : mediaRule.types.includes('video')
          ? t('ads_preview_media', 'Your image or video')
          : t('ads_preview_image', 'Your image')
      }
    />
  );

  const linkAndButton = (
    <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
      <Field
        id={fieldId('link')}
        label={t('ads_link', 'Link')}
        required={mode === 'campaign' && chosenGoal === 'TRAFFIC'}
        optional={!(mode === 'campaign' && chosenGoal === 'TRAFFIC')}
        error={errorOf('link')}
      >
        <input
          {...inputProps('link')}
          value={link}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://"
          inputMode="url"
          className={inputClass}
        />
      </Field>
      <Field
        id={fieldId('button')}
        label={t('ads_call_to_action', 'Button')}
        optional
      >
        <select
          id={fieldId('button')}
          value={callToAction}
          onChange={(event) => setCallToAction(event.target.value)}
          className={inputClass}
        >
          <option value="">{t('ads_no_button', 'No button')}</option>
          {data.callToActions.map((option) => (
            <option key={option} value={option}>
              {readable(option)}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );

  return (
    <AdsSheet
      title={title}
      close={askClose}
      preview={mode === 'pick' ? undefined : preview}
      showPreview={showPreview}
      onPreview={setShowPreview}
      footer={footer}
    >
      <Section
        title={
          props.post
            ? t('ads_what_to_promote', 'What to promote')
            : t('ads_what_to_create', 'What to create')
        }
      >
        {!!props.post && (
          <div className="flex items-center gap-[10px] p-[10px] rounded-[8px] border border-newTableBorder">
            <SafeImage
              src={props.post.integration.picture || '/no-picture.jpg'}
              className="rounded-full shrink-0"
              alt={props.post.integration.name}
              width={28}
              height={28}
            />
            <div className="flex-1 min-w-0">
              <div className="text-[13px] truncate">
                {postText(props.post.content) ||
                  t('ads_post_without_text', 'Post without text')}
              </div>
              <div className="text-[12px] text-textItemBlur truncate">
                {t(
                  'ads_post_on_account',
                  '{{channel}}, on the ad account {{account}} ({{currency}})',
                  {
                    channel: props.post.integration.name,
                    account: account.name,
                    currency: account.currency,
                    interpolation: { escapeValue: false },
                  }
                )}
              </div>
            </div>
          </div>
        )}
        {!!accounts && accounts.length > 1 && !!onAccount && (
          <Field
            id={fieldId('account')}
            label={t('ads_choose_ad_account', 'Ad account')}
          >
            <select
              id={fieldId('account')}
              value={account.id}
              onChange={(event) => onAccount(event.target.value)}
              className={inputClass}
            >
              {accounts.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} · {option.currency}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!props.post && (
          <AdsSegments
            value={kind}
            onChange={(value) => {
              setKind(value);
              restart();
            }}
            className="self-start mobile:self-stretch"
            options={[
              { value: 'campaign', label: t('ads_new_ad', 'New ad') },
              {
                value: 'boost',
                label: t('ads_promote_post', 'Promote a post'),
              },
            ]}
          />
        )}
        {placing && (
          <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
            <Field
              id={fieldId('campaign')}
              label={t('ads_add_to', 'Add to')}
              hint={
                campaigns.isLoading ? t('loading', 'Loading...') : undefined
              }
            >
              <select
                id={fieldId('campaign')}
                value={campaignId}
                onChange={(event) => {
                  setCampaignId(event.target.value);
                  setAdSetId('');
                  restart();
                }}
                className={inputClass}
              >
                <option value="">
                  {t('ads_a_new_campaign', 'A new campaign')}
                </option>
                {openCampaigns.map((option) => (
                  <option key={option.id} value={option.id}>
                    {optionLabel(option)}
                  </option>
                ))}
              </select>
            </Field>
            {!!campaignId && (
              <Field
                id={fieldId('adSet')}
                label={level}
                required
                error={errorOf('adSet')}
                hint={
                  !adSets.isLoading && !openAdSets.length
                    ? t('ads_no_ad_sets', 'This campaign has none')
                    : undefined
                }
              >
                <select
                  {...inputProps('adSet')}
                  value={adSetId}
                  onChange={(event) => setAdSetId(event.target.value)}
                  className={inputClass}
                >
                  <option value="">
                    {adSets.isLoading
                      ? t('loading', 'Loading...')
                      : t('ads_choose', 'Choose')}
                  </option>
                  {openAdSets.map((option) => (
                    <option key={option.id} value={option.id}>
                      {optionLabel(option)}
                    </option>
                  ))}
                  {/* chosen from the campaigns list, before the list loads */}
                  {!!adSetId && !adSet && !!adSetName && (
                    <option value={adSetId}>{adSetName}</option>
                  )}
                </select>
              </Field>
            )}
          </div>
        )}
        {mode === 'pick' && (
          <div className="text-[13px] text-textItemBlur">
            {t(
              'ads_choose_ad_set',
              'Choose the {{level}} the ad goes in: it keeps its budget, schedule and audience.',
              {
                level: level.toLowerCase(),
                interpolation: { escapeValue: false },
              }
            )}
          </div>
        )}
        {mode === 'ad' && (
          <div className="grid grid-cols-2 mobile:grid-cols-1 gap-x-[16px] gap-y-[8px] p-[12px] rounded-[8px] border border-newTableBorder text-[13px]">
            <div className="col-span-2 mobile:col-span-1 text-textItemBlur">
              {t(
                'ads_inherited',
                'It keeps the budget, schedule and audience of the {{level}}:',
                {
                  level: level.toLowerCase(),
                  interpolation: { escapeValue: false },
                }
              )}
            </div>
            <div>
              <span className="text-textItemBlur">
                {t('ads_budget', 'Budget')}:{' '}
              </span>
              {sharedBudget || '-'}
            </div>
            <div>
              <span className="text-textItemBlur">
                {t('ads_status', 'Status')}:{' '}
              </span>
              {adSet ? statuses[adSet.status] || adSet.platformStatus : '-'}
            </div>
            {!!campaign?.objective && (
              <div>
                <span className="text-textItemBlur">
                  {t('ads_goal', 'Goal')}:{' '}
                </span>
                {readable(campaign.objective)}
              </div>
            )}
            {!!(adSet?.stopTime || campaign?.stopTime) && (
              <div>
                <span className="text-textItemBlur">
                  {t('ads_ends', 'Ends')}:{' '}
                </span>
                {shortDate(new Date((adSet?.stopTime || campaign?.stopTime)!))}
              </div>
            )}
          </div>
        )}
        {mode === 'boost' && !props.post && (
          <Field
            id={fieldId('post')}
            label={t('ads_choose_post', 'Post to promote')}
            required
            error={errorOf('post')}
          >
            {posts.isLoading ? (
              <LoadingComponent />
            ) : !posts.data?.length ? (
              <div className="text-[13px] text-textItemBlur">
                {t(
                  'ads_no_posts',
                  'No published post of a channel this ad account can promote. You can also promote a scheduled post from the calendar.'
                )}
              </div>
            ) : (
              <div
                id={fieldId('post')}
                tabIndex={-1}
                className="flex flex-col max-h-[240px] overflow-y-auto rounded-[8px] border border-newTableBorder divide-y divide-newTableBorder outline-none"
              >
                {posts.data.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={postId === item.id}
                    onClick={() => setPostId(item.id)}
                    className={clsx(
                      'flex items-center gap-[10px] p-[10px] text-start',
                      // the hover color would hide the chosen one's text
                      postId === item.id
                        ? 'bg-boxFocused text-textItemFocused'
                        : 'hover:bg-boxHover'
                    )}
                  >
                    <SafeImage
                      src={item.integration.picture || '/no-picture.jpg'}
                      className="rounded-full shrink-0"
                      alt={item.integration.name}
                      width={28}
                      height={28}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] truncate">
                        {postText(item.content) ||
                          t('ads_post_without_text', 'Post without text')}
                      </div>
                      <div className="text-[12px] text-textItemBlur truncate">
                        {item.integration.name} ·{' '}
                        {new Date(item.publishDate).toLocaleString()}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Field>
        )}
      </Section>

      {/* hidden, not removed, while the ad set is chosen: what was typed is
          kept when the campaign or the ad set changes */}
      <div
        className={clsx(
          'flex flex-col gap-[24px]',
          mode === 'pick' && 'hidden'
        )}
      >
        {withCampaign && (
          <Section title={t('ads_campaign', 'Campaign')}>
            {goals.length > 1 && (
              <Field
                id={fieldId('goal')}
                label={t('ads_goal', 'Goal')}
                required
              >
                <select
                  id={fieldId('goal')}
                  value={chosenGoal}
                  onChange={(event) => setGoal(event.target.value)}
                  className={inputClass}
                >
                  {goals.map((option) => (
                    <option key={option} value={option}>
                      {goalLabels[option] || option}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {data.declarations.map((declaration) => (
              <Field
                key={declaration.id}
                id={fieldId(`declaration-${declaration.id}`)}
                label={declaration.label}
                required
                error={errorOf(`declaration-${declaration.id}`)}
              >
                <select
                  {...inputProps(`declaration-${declaration.id}`)}
                  value={declarations[declaration.id] || ''}
                  onChange={(event) =>
                    setDeclarations((current) => ({
                      ...current,
                      [declaration.id]: event.target.value,
                    }))
                  }
                  className={inputClass}
                >
                  <option value="">{t('ads_choose', 'Choose')}</option>
                  {declaration.options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
            {renaming ? (
              <Field
                id={fieldId('name')}
                label={t('ads_campaign_name', 'Campaign name')}
              >
                <input
                  id={fieldId('name')}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={autoName}
                  maxLength={200}
                  autoFocus
                  className={inputClass}
                />
              </Field>
            ) : (
              <div className="flex items-center gap-[8px] text-[13px] min-w-0">
                <span className="text-textItemBlur shrink-0">
                  {t('ads_campaign_name', 'Campaign name')}:
                </span>
                <span className="truncate">{campaignName}</span>
                <button
                  type="button"
                  onClick={() => setRenaming(true)}
                  className={clsx(linkClass, 'shrink-0')}
                >
                  {t('ads_rename', 'Rename')}
                </button>
              </div>
            )}
            {mode === 'boost' && chosenGoal === 'TRAFFIC' && linkAndButton}
          </Section>
        )}

        {withCreative && (
          <Section title={t('ads_the_ad', 'Ad')}>
            {/* one page or account: nothing to choose, the preview shows it */}
            {!(identities.data?.length === 1) && (
              <Field
                id={fieldId('identity')}
                label={t('ads_identity', 'Runs as')}
                required
                error={errorOf('identity')}
                hint={
                  !identities.isLoading && !identities.data?.length
                    ? t(
                        'ads_no_identities',
                        'No page or account can run ads for this ad account'
                      )
                    : undefined
                }
              >
                <select
                  {...inputProps('identity')}
                  value={identity?.id || ''}
                  onChange={(event) => setIdentityId(event.target.value)}
                  className={inputClass}
                >
                  <option value="">
                    {identities.isLoading
                      ? t('loading', 'Loading...')
                      : t('ads_choose', 'Choose')}
                  </option>
                  {(identities.data || []).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field
              id={fieldId('text')}
              label={t('ads_text', 'Text')}
              required
              error={errorOf('text')}
              counter={<Counter length={text.length} limit={limits.text} />}
            >
              <textarea
                {...inputProps('text')}
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={4}
                maxLength={5000}
                className="w-full rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] py-[10px] text-[14px] outline-none resize-y min-h-[100px] focus:border-newTextColor/60 aria-[invalid=true]:border-red-400"
              />
            </Field>
            <Field
              id={fieldId('media')}
              label={
                mediaRule.types.includes('video')
                  ? t('ads_media', 'Image or video')
                  : t('ads_image', 'Image')
              }
              required={mediaRule.required}
              optional={!mediaRule.required}
              error={errorOf('media')}
            >
              <div className="flex items-center gap-[10px] min-w-0">
                {!!media && (
                  <div className="w-[48px] h-[48px] rounded-[6px] overflow-hidden shrink-0 bg-newBgColor">
                    <VideoOrImage
                      src={media.path}
                      autoplay={false}
                      videoClassName="object-cover"
                    />
                  </div>
                )}
                <div
                  id={fieldId('media')}
                  tabIndex={-1}
                  className="outline-none"
                >
                  <AutomationButton
                    onClick={() =>
                      showMediaBox((value) => {
                        setMedia(value);
                        touch('media');
                      })
                    }
                  >
                    {media
                      ? t('ads_change_media', 'Change')
                      : t('ads_choose_media', 'Choose from the media library')}
                  </AutomationButton>
                </div>
                {!!media && (
                  <button
                    type="button"
                    onClick={() => setMedia(null)}
                    className={linkClass}
                  >
                    {t('ads_remove', 'Remove')}
                  </button>
                )}
              </div>
            </Field>
            <Field
              id={fieldId('headline')}
              label={t('ads_headline', 'Headline')}
              optional
              error={errorOf('headline')}
              counter={
                <Counter length={headline.length} limit={limits.headline} />
              }
            >
              <input
                {...inputProps('headline')}
                value={headline}
                onChange={(event) => setHeadline(event.target.value)}
                maxLength={255}
                className={inputClass}
              />
            </Field>
            {linkAndButton}
            {mode === 'ad' && (
              <Field
                id={fieldId('adName')}
                label={t('ads_ad_name_label', 'Ad name')}
                optional
                hint={t(
                  'ads_ad_name_hint',
                  'Without a name the ad is named after its text'
                )}
              >
                <input
                  id={fieldId('adName')}
                  value={adName}
                  onChange={(event) => setAdName(event.target.value)}
                  maxLength={200}
                  className={inputClass}
                />
              </Field>
            )}
          </Section>
        )}

        {withCampaign && (
          <Section title={t('ads_audience', 'Audience')}>
            <AdsTargetingPicker
              id={fieldId('locations')}
              adAccountId={account.id}
              type="location"
              label={t('ads_locations', 'Locations')}
              required
              error={errorOf('locations')}
              value={locations}
              onChange={setLocations}
              onBlur={() => touch('locations')}
            />
            {(data.targeting.age ||
              data.targeting.genders ||
              data.targeting.interests) && (
              <div className="flex flex-col gap-[12px]">
                <button
                  type="button"
                  aria-expanded={narrow}
                  onClick={() => setNarrow(!narrow)}
                  className="flex items-center gap-[8px] text-start text-[13px] min-w-0"
                >
                  <span
                    aria-hidden="true"
                    className={clsx(
                      'inline-block transition-transform text-textItemBlur',
                      narrow && 'rotate-90'
                    )}
                  >
                    ›
                  </span>
                  <span className="font-[500] shrink-0">
                    {t('ads_narrow_audience', 'Narrow the audience')}
                  </span>
                  <span className="text-textItemBlur truncate">
                    {[
                      data.targeting.age
                        ? t('ads_ages', 'Ages {{from}}-{{to}}', {
                            from: ageMin,
                            to: ageMax,
                          })
                        : '',
                      data.targeting.genders
                        ? gender === 'all'
                          ? t('ads_all_genders', 'all genders')
                          : gender === 'female'
                          ? t('ads_gender_female', 'Women')
                          : t('ads_gender_male', 'Men')
                        : '',
                      data.targeting.interests
                        ? interests.length
                          ? t('ads_interest_count', '{{count}} interests', {
                              count: interests.length,
                            })
                          : t('ads_no_interests', 'any interest')
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
                {narrow && (
                  <div className="flex flex-col gap-[12px] ps-[18px]">
                    {(data.targeting.age || data.targeting.genders) && (
                      <div className="grid grid-cols-3 mobile:grid-cols-2 gap-[12px]">
                        {data.targeting.age && (
                          <>
                            <Field
                              id={fieldId('age')}
                              label={t('ads_age_min', 'Age from')}
                              error={errorOf('age')}
                            >
                              <input
                                {...inputProps('age')}
                                value={ageMin}
                                onChange={(event) =>
                                  setAgeMin(event.target.value)
                                }
                                inputMode="numeric"
                                className={inputClass}
                              />
                            </Field>
                            <Field
                              id={fieldId('ageMax')}
                              label={t('ads_age_max', 'Age to')}
                            >
                              <input
                                id={fieldId('ageMax')}
                                aria-invalid={!!errorOf('age') || undefined}
                                onBlur={() => touch('age')}
                                value={ageMax}
                                onChange={(event) =>
                                  setAgeMax(event.target.value)
                                }
                                inputMode="numeric"
                                className={inputClass}
                              />
                            </Field>
                          </>
                        )}
                        {data.targeting.genders && (
                          <Field
                            id={fieldId('gender')}
                            label={t('ads_gender', 'Gender')}
                          >
                            <select
                              id={fieldId('gender')}
                              value={gender}
                              onChange={(event) =>
                                setGender(
                                  event.target.value as
                                    | 'all'
                                    | 'male'
                                    | 'female'
                                )
                              }
                              className={inputClass}
                            >
                              <option value="all">
                                {t('ads_gender_all', 'All')}
                              </option>
                              <option value="female">
                                {t('ads_gender_female', 'Women')}
                              </option>
                              <option value="male">
                                {t('ads_gender_male', 'Men')}
                              </option>
                            </select>
                          </Field>
                        )}
                      </div>
                    )}
                    {data.targeting.interests && (
                      <AdsTargetingPicker
                        id={fieldId('interests')}
                        adAccountId={account.id}
                        type="interest"
                        label={t('ads_interests_label', 'Interests')}
                        optional
                        value={interests}
                        onChange={setInterests}
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </Section>
        )}

        {withCampaign && (
          <Section title={t('ads_budget_and_schedule', 'Budget and schedule')}>
            <Field
              id={fieldId('budget')}
              label={t('ads_budget_amount', 'Budget ({{currency}})', {
                currency: account.currency,
              })}
              required
              error={errorOf('budget')}
              hint={fee}
            >
              <div className="flex gap-[8px] mobile:flex-col">
                <input
                  {...inputProps('budget')}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0"
                  className={inputClass}
                />
                <AdsSegments
                  value={budgetType}
                  onChange={setBudgetChoice}
                  className="shrink-0"
                  options={[
                    {
                      value: 'DAILY',
                      label: t('ads_per_day_short', 'per day'),
                    },
                    {
                      value: 'LIFETIME',
                      label: t('ads_in_total', 'in total'),
                    },
                  ]}
                />
              </div>
            </Field>
            {budgetType === 'LIFETIME' && (
              <AdsSegments
                value={duration === 'custom' ? 'custom' : String(duration)}
                onChange={(value) =>
                  setDuration(
                    value === 'custom'
                      ? 'custom'
                      : (Number(value) as 7 | 14 | 30)
                  )
                }
                className="self-start mobile:self-stretch"
                options={[
                  { value: '7', label: t('ads_7_days', '7 days') },
                  { value: '14', label: t('ads_14_days', '14 days') },
                  { value: '30', label: t('ads_30_days', '30 days') },
                  { value: 'custom', label: t('ads_custom_dates', 'Dates') },
                ]}
              />
            )}
            {datesOn ? (
              <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[12px]">
                <Field
                  id={fieldId('start')}
                  label={t('ads_start', 'Start')}
                  optional
                  hint={t('ads_start_hint', 'Empty: when it is turned on')}
                >
                  <input
                    id={fieldId('start')}
                    type="datetime-local"
                    value={startTime}
                    onChange={(event) => setStartTime(event.target.value)}
                    className={inputClass}
                  />
                </Field>
                <Field
                  id={fieldId('end')}
                  label={t('ads_end', 'End')}
                  required={budgetType === 'LIFETIME'}
                  optional={budgetType === 'DAILY'}
                  error={errorOf('end')}
                >
                  <input
                    {...inputProps('end')}
                    type="datetime-local"
                    value={endTime}
                    onChange={(event) => setEndTime(event.target.value)}
                    className={inputClass}
                  />
                </Field>
              </div>
            ) : budgetType === 'DAILY' ? (
              <div className="flex items-center gap-[8px] text-[13px] flex-wrap">
                <span className="text-textItemBlur">
                  {activate
                    ? t(
                        'ads_runs_now_no_end',
                        'Starts once it is created, no end date.'
                      )
                    : t(
                        'ads_runs_when_on_no_end',
                        'Starts when you turn it on, no end date.'
                      )}
                </span>
                <button
                  type="button"
                  onClick={() => setShowDates(true)}
                  className={linkClass}
                >
                  {t('ads_set_dates', 'Set dates')}
                </button>
              </div>
            ) : (
              <div className="text-[13px] text-textItemBlur">
                {t('ads_ends_on', 'Ends on {{date}}.', { date: until })}
              </div>
            )}
            {budgetType === 'DAILY' && showDates && (
              <button
                type="button"
                onClick={() => {
                  setShowDates(false);
                  setStartTime('');
                  setEndTime('');
                }}
                className={clsx(linkClass, 'self-start')}
              >
                {t('ads_no_dates', 'No dates')}
              </button>
            )}
          </Section>
        )}

        {withCampaign && !!data.notes.length && (
          <details className="text-[13px]">
            <summary className="cursor-pointer text-textItemBlur hover:text-newTextColor">
              {t('ads_about_network', 'About {{network}} ads', {
                network,
                interpolation: { escapeValue: false },
              })}
            </summary>
            <ul className="mt-[8px] flex flex-col gap-[4px] text-[12px] text-textItemBlur list-disc ps-[18px]">
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </AdsSheet>
  );
};

// "Create ad" of the Ads page, on the chosen ad account: a new ad from a
// picture or a video (in a new campaign or in an ad set that exists), or a
// post promoted
export const AdsCreateAd: FC<{
  accounts: AdAccountInterface[];
  accountId: string;
  // "Add ad" of an ad set in the campaigns list
  campaignId?: string;
  adSet?: { id: string; name: string };
  dismiss: () => void;
  onSent: (change: AdsChangeInterface) => void;
}> = ({ accounts, accountId, campaignId, adSet, dismiss, onSent }) => {
  const [chosen, setChosen] = useState(accountId);
  const account = accounts.find((a) => a.id === chosen) || accounts[0];
  // the campaign and the ad set belong to the ad account it opened on
  const same = account.id === accountId;

  return (
    <AdsLaunchModal
      key={account.id}
      account={account}
      accounts={accounts}
      onAccount={setChosen}
      campaignId={same ? campaignId : undefined}
      adSet={same ? adSet : undefined}
      dismiss={dismiss}
      onSent={onSent}
    />
  );
};

// Promote a post from the calendar: on the ad account of its channel's
// network, chosen first when there are several
export const AdsPromotePost: FC<{
  post: AdsBoostablePostInterface;
  // closes it without asking
  dismiss: () => void;
}> = ({ post, dismiss }) => {
  const t = useT();
  const router = useRouter();
  const providers = useAdsProviders();
  const accounts = useAdAccounts();
  const [chosen, setChosen] = useState('');
  const title = t('ads_promote_post', 'Promote a post');

  const network = (providers.data || []).find((p) =>
    p.channels.includes(post.integration.providerIdentifier)
  );
  const options = (accounts.data || []).filter(
    (account) =>
      account.provider === network?.identifier &&
      !account.connection.refreshNeeded
  );
  const account =
    options.find((a) => a.id === chosen) ||
    (options.length === 1 ? options[0] : undefined);

  if (account) {
    return (
      <AdsLaunchModal
        key={account.id}
        account={account}
        post={post}
        dismiss={dismiss}
        onSent={dismiss}
      />
    );
  }

  return (
    <AdsSheet title={title} close={dismiss}>
      {providers.isLoading || accounts.isLoading ? (
        <div className="flex justify-center py-[24px]">
          <LoadingComponent />
        </div>
      ) : !options.length ? (
        <div className="flex flex-col gap-[16px] items-start">
          <div className="text-[14px]">
            {t(
              'ads_no_account_for_post',
              'Connect a {{network}} ad account in Ads to promote this post.',
              {
                network: network?.name || '',
                interpolation: { escapeValue: false },
              }
            )}
          </div>
          <Button
            className="rounded-[8px]"
            onClick={() => {
              dismiss();
              router.push('/ads');
            }}
          >
            {t('ads_go_to_ads', 'Go to Ads')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-[8px] max-w-[560px]">
          <span className="text-[13px] font-[500]">
            {t('ads_choose_ad_account', 'Ad account')}
          </span>
          {options.map((option) => (
            <button
              type="button"
              key={option.id}
              onClick={() => setChosen(option.id)}
              className="flex items-center gap-[10px] p-[10px] rounded-[8px] border border-newTableBorder hover:border-newTextColor/60 text-start"
            >
              <SafeImage
                src={`/icons/ads/${option.provider}.png`}
                className="rounded-[6px]"
                alt={option.provider}
                width={28}
                height={28}
              />
              <div className="flex-1 min-w-0">
                <div className="text-[14px] truncate">{option.name}</div>
                <div className="text-[12px] text-textItemBlur truncate">
                  {option.currency} · {option.externalId}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </AdsSheet>
  );
};
