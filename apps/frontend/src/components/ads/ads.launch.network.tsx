'use client';

import { FC, useEffect, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { AdsSegments } from '@gitroom/frontend/components/ads/ads.menu';
import { AdsNetworkFrame } from '@gitroom/frontend/components/ads/ads.creative';
import { useAdsResultTypes } from '@gitroom/frontend/components/ads/ads.overview.results';
import {
  AdsConversionEventInterface,
  formatAdsNumber,
  useAdsConversionEvents,
  useAdsLeadForms,
  useAdsLibrary,
  useAdsPreview,
  useAdsReach,
} from '@gitroom/frontend/components/ads/use.ads';
import {
  Disclosure,
  Field,
  inputClass,
  readable,
} from '@gitroom/frontend/components/ads/ads.launch.fields';

// The parts of "Create ad" the ad network fills in: what LEADS and SALES
// count, how many people the audience reaches, the network's own preview
// and the ads others run. Each one only where the capabilities have it.

// in the user's timezone, like the rest of Postiz
const day = (iso: string) => newDayjs(iso).format('MMM D, YYYY');

export type AdsConversionKind = 'leadForm' | 'event';

// What LEADS and SALES count: a lead form filled in on the network, or a
// website event (a pixel or conversions setup)
export const AdsLaunchConversion: FC<{
  id: string;
  adAccountId: string;
  network: string;
  // what this goal can count, in the order offered
  kinds: AdsConversionKind[];
  // a lead form belongs to the page the ad runs as
  identityId?: string;
  value: { leadFormId?: string; eventId?: string };
  onChange: (value: { leadFormId?: string; eventId?: string }) => void;
  error?: string;
  invalid?: boolean;
  onBlur?: () => void;
}> = ({
  id,
  adAccountId,
  network,
  kinds,
  identityId,
  value,
  onChange,
  error,
  invalid,
  onBlur,
}) => {
  const t = useT();
  const resultTypes = useAdsResultTypes();
  const [chosen, setChosen] = useState<AdsConversionKind>(
    value.eventId ? 'event' : kinds[0]
  );
  const kind = kinds.includes(chosen) ? chosen : kinds[0];
  const leadForms = useAdsLeadForms(adAccountId, kind === 'leadForm');
  const events = useAdsConversionEvents(adAccountId, kind === 'event');

  const list = kind === 'leadForm' ? leadForms : events;
  // the forms of the page it runs as, and those of no page
  const pageForms = (leadForms.data || []).filter(
    (form) => !identityId || !form.identityId || form.identityId === identityId
  );
  // another page was chosen to run as: its form is chosen again
  const otherPage =
    kind === 'leadForm' &&
    !!value.leadFormId &&
    !!leadForms.data &&
    !pageForms.some((form) => form.id === value.leadFormId);
  useEffect(() => {
    if (otherPage) {
      onChange({});
    }
  }, [otherPage, onChange]);

  const options =
    kind === 'leadForm'
      ? pageForms.map((form) => ({
          id: form.id,
          label: [
            form.name,
            form.status && form.status !== 'ACTIVE'
              ? readable(form.status)
              : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }))
      : (events.data || []).map((event: AdsConversionEventInterface) => ({
          id: event.id,
          label: [
            event.name,
            resultTypes[event.type] || readable(event.type),
            event.active === false ? t('ads_event_inactive', 'inactive') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }));
  const selected = kind === 'leadForm' ? value.leadFormId : value.eventId;

  return (
    <Field
      id={id}
      label={t('ads_what_counts', 'What counts')}
      required
      error={error}
      hint={
        list.error
          ? list.error.message
          : !list.isLoading && !options.length
          ? kind === 'leadForm'
            ? t(
                'ads_no_lead_forms',
                "No lead form for this page yet. Create one in {{network}}'s ads manager, then open this again.",
                { network, interpolation: { escapeValue: false } }
              )
            : t(
                'ads_no_conversion_events',
                'No website event on this ad account yet. Set up a pixel or a conversion event in {{network}}, then open this again.',
                { network, interpolation: { escapeValue: false } }
              )
          : kind === 'leadForm'
          ? t(
              'ads_lead_form_hint',
              'People fill in this form on {{network}} without leaving it.',
              { network, interpolation: { escapeValue: false } }
            )
          : t(
              'ads_event_hint',
              'Counted on your website by your pixel or conversions setup.'
            )
      }
    >
      {kinds.length > 1 && (
        <AdsSegments
          value={kind}
          onChange={(next) => {
            setChosen(next);
            onChange({});
          }}
          className="self-start mobile:self-stretch"
          options={[
            { value: 'leadForm', label: t('ads_a_lead_form', 'A lead form') },
            {
              value: 'event',
              label: t('ads_a_website_event', 'A website event'),
            },
          ]}
        />
      )}
      <select
        id={id}
        value={selected || ''}
        onChange={(event) =>
          onChange(
            !event.target.value
              ? {}
              : kind === 'leadForm'
              ? { leadFormId: event.target.value }
              : { eventId: event.target.value }
          )
        }
        onBlur={onBlur}
        aria-invalid={invalid || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={inputClass}
      >
        <option value="">
          {list.isLoading
            ? t('loading', 'Loading...')
            : kind === 'leadForm'
            ? t('ads_choose_lead_form', 'Choose a lead form')
            : t('ads_choose_event', 'Choose a website event')}
        </option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
};

// "About 1,200,000–1,500,000 people", asked again once the audience or the
// budget stops changing for a moment
export const AdsLaunchReach: FC<{
  adAccountId: string;
  network: string;
  request: {
    goal: string;
    targeting: Record<string, unknown>;
    budget?: { type: 'DAILY' | 'LIFETIME'; amount: number };
  } | null;
}> = ({ adAccountId, network, request }) => {
  const t = useT();
  const [sent] = useDebounce(request ? JSON.stringify(request) : '', 600);
  const reach = useAdsReach(adAccountId, sent ? JSON.parse(sent) : null);

  const range = (min?: number, max?: number) =>
    min !== undefined && max !== undefined && min !== max
      ? `${formatAdsNumber(min)}–${formatAdsNumber(max)}`
      : formatAdsNumber(min ?? max);

  if (!sent) {
    return null;
  }
  const people = reach.data
    ? reach.data.min === undefined && reach.data.max === undefined
      ? ''
      : t('ads_reach_people', 'About {{range}} people', {
          range: range(reach.data.min, reach.data.max),
        })
    : '';
  const results = reach.data?.dailyResults;
  const daily =
    results && (results.min !== undefined || results.max !== undefined)
      ? t('ads_reach_results', 'about {{range}} results a day', {
          range: range(results.min, results.max),
        })
      : '';

  return (
    <div role="status" className="flex flex-col gap-[2px] text-[13px]">
      <span className="font-[500]">
        {t('ads_estimated_audience', 'Estimated audience')}
      </span>
      <span className="text-textItemBlur">
        {reach.isLoading
          ? t('ads_estimating', 'Estimating…')
          : reach.error || !people
          ? t('ads_reach_unavailable', 'No estimate from {{network}} for now', {
              network,
              interpolation: { escapeValue: false },
            })
          : [people, daily].filter(Boolean).join(', ')}
      </span>
      {!!people && !reach.isLoading && (
        <span className="text-[12px] text-textItemBlur">
          {t(
            'ads_reach_approximate',
            '{{network}} estimates it, the real numbers can differ.',
            { network, interpolation: { escapeValue: false } }
          )}
        </span>
      )}
    </div>
  );
};

// The ad as the network itself draws it in one placement, asked with a
// click (it is a call to the network). Postiz's own preview stays above it.
export const AdsLaunchNetworkPreview: FC<{
  id: string;
  adAccountId: string;
  network: string;
  placements: Array<{ id: string; label: string }>;
  // the ad as it would be sent; null while it misses what the network needs
  creative: Record<string, unknown> | null;
}> = ({ id, adAccountId, network, placements, creative }) => {
  const t = useT();
  const [placement, setPlacement] = useState(placements[0]?.id || '');
  const [request, setRequest] = useState<{
    placement: string;
    creative: Record<string, unknown>;
  } | null>(null);
  const preview = useAdsPreview(adAccountId, request);
  // drawn from what the form said then
  const changed =
    !!request &&
    (request.placement !== placement ||
      JSON.stringify(request.creative) !== JSON.stringify(creative));
  // the same ad again is asked again: the network's drawing can expire, or
  // have failed for a moment
  const show = () => {
    if (!creative) {
      return;
    }
    if (request && !changed) {
      preview.mutate();
      return;
    }
    setRequest({ placement, creative: { ...creative } });
  };

  return (
    <div className="flex flex-col gap-[10px] pt-[16px] border-t border-newBorder">
      <div id={id} className="text-[13px] font-[500]">
        {t('ads_network_preview', 'Preview on {{network}}', {
          network,
          interpolation: { escapeValue: false },
        })}
      </div>
      <div className="flex items-center gap-[8px] mobile:flex-col mobile:items-stretch">
        {/* one placement: nothing to choose */}
        {placements.length > 1 && (
          <select
            aria-labelledby={id}
            value={placement}
            onChange={(event) => setPlacement(event.target.value)}
            className={inputClass}
          >
            {placements.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        )}
        <AutomationButton onClick={show}>
          {request
            ? t('ads_show_again', 'Show again')
            : t('ads_show_on_network', 'Show it as {{network}} does', {
                network,
                interpolation: { escapeValue: false },
              })}
        </AutomationButton>
      </div>
      {(!creative || changed) && (
        <span className="text-[12px] text-textItemBlur">
          {!creative
            ? t(
                'ads_network_preview_missing',
                'Fill in who it runs as, the text and the picture first.'
              )
            : t(
                'ads_network_preview_changed',
                'The ad changed since. Show it again to see the new version.'
              )}
        </span>
      )}
      {!!request &&
        (preview.isValidating ? (
          <div className="text-[13px] text-textItemBlur">
            {t('loading', 'Loading...')}
          </div>
        ) : preview.error ? (
          <div role="alert" className="text-[13px] text-red-400">
            {preview.error.message}
          </div>
        ) : preview.data ? (
          <AdsNetworkFrame
            preview={preview.data}
            title={t('ads_network_preview', 'Preview on {{network}}', {
              network,
              interpolation: { escapeValue: false },
            })}
          />
        ) : null)}
    </div>
  );
};

// "See what others run": ads of the network's public library, searched by
// word in one country (two letters)
export const AdsLaunchLibrary: FC<{
  id: string;
  adAccountId: string;
  network: string;
  // the first location chosen, when it is a country
  country: string;
}> = ({ id, adAccountId, network, country: firstCountry }) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [q] = useDebounce(text, 400);
  // null: the first location's, until it is typed
  const [country, setCountry] = useState<string | null>(null);
  const code = (country ?? firstCountry).toUpperCase();
  const library = useAdsLibrary(adAccountId, open ? q : '', code);
  const searched = q.trim().length >= 2 && /^[A-Z]{2}$/.test(code);

  return (
    <div className="flex flex-col gap-[12px]">
      <Disclosure
        open={open}
        onToggle={() => setOpen(!open)}
        title={t('ads_library_title', 'See what others run')}
        summary={t('ads_library_summary', "Ads in {{network}}'s ad library", {
          network,
          interpolation: { escapeValue: false },
        })}
      />
      {open && (
        <div className="flex flex-col gap-[12px] ps-[18px]">
          <div className="grid grid-cols-[1fr_120px] mobile:grid-cols-1 gap-[12px]">
            <Field id={`${id}-q`} label={t('ads_library_search', 'Search')}>
              <input
                id={`${id}-q`}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={t(
                  'ads_library_placeholder',
                  'A brand, a product or a word'
                )}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${id}-country`}
              label={t('ads_library_country', 'Country')}
              hint={
                code && !/^[A-Z]{2}$/.test(code)
                  ? t('ads_library_country_hint', 'Two letters, like US')
                  : undefined
              }
            >
              <input
                id={`${id}-country`}
                value={code}
                onChange={(event) =>
                  setCountry(
                    event.target.value.replace(/[^a-z]/gi, '').toUpperCase()
                  )
                }
                maxLength={2}
                placeholder="US"
                autoComplete="off"
                className={inputClass}
              />
            </Field>
          </div>
          {searched &&
            (library.isLoading ? (
              <div className="text-[13px] text-textItemBlur">
                {t('loading', 'Loading...')}
              </div>
            ) : library.error ? (
              <div role="alert" className="text-[13px] text-red-400">
                {library.error.message}
              </div>
            ) : !library.data?.length ? (
              <div className="text-[13px] text-textItemBlur">
                {t('ads_no_results', 'Nothing found')}
              </div>
            ) : (
              <div className="flex flex-col max-h-[360px] overflow-y-auto rounded-[8px] border border-newTableBorder divide-y divide-newTableBorder">
                {library.data.map((ad) => (
                  <div
                    key={ad.id}
                    className="flex flex-col gap-[4px] p-[10px] text-[13px] min-w-0"
                  >
                    <div className="font-[600] truncate">{ad.advertiser}</div>
                    {!!ad.headline && (
                      <div className="font-[500] break-words">
                        {ad.headline}
                      </div>
                    )}
                    {!!ad.text && (
                      <div className="line-clamp-3 break-words whitespace-pre-wrap">
                        {ad.text}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-[12px] gap-y-[2px] text-[12px] text-textItemBlur">
                      {!!ad.startTime && (
                        <span>
                          {ad.endTime
                            ? t('ads_library_ran', '{{from}} to {{to}}', {
                                from: day(ad.startTime),
                                to: day(ad.endTime),
                              })
                            : t('ads_library_since', 'Running since {{date}}', {
                                date: day(ad.startTime),
                              })}
                        </span>
                      )}
                      {!!ad.platforms?.length && (
                        <span>{ad.platforms.map(readable).join(', ')}</span>
                      )}
                      {!!ad.url && /^https:\/\//i.test(ad.url) && (
                        <a
                          href={ad.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-btnPrimary hover:underline"
                        >
                          {t('ads_library_open', 'Open in the ad library')}
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
};
