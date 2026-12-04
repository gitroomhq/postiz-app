'use client';

import Script from 'next/script';
import { useCallback, useEffect } from 'react';
import { getCookie, setCookie } from 'react-use-cookie';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

// The LinkedIn Insight Tag keeps the ad click in the li_fat_id cookie
const readLinkedInClickId = () => {
  try {
    const liFatId = getCookie('li_fat_id', '');
    return liFatId || undefined;
  } catch (err) {
    return undefined;
  }
};

// LinkedIn's script turns the ad click in the url (?li_fat_id=, with
// "enhanced conversion tracking" on) into the li_fat_id cookie, but an
// adblocker stops the script. The app writes the same cookie itself, for the
// 30 days LinkedIn keeps it, on the widest domain the browser accepts
// (.postiz.com, like LinkedIn's script does) so the backend gets it too.
const saveLinkedInClickIdFromUrl = () => {
  try {
    const liFatId = new URLSearchParams(window.location.search).get(
      'li_fat_id'
    );
    if (!liFatId || liFatId.length > 500 || liFatId === readLinkedInClickId()) {
      return;
    }

    const options = {
      days: 30,
      SameSite: 'Lax' as const,
      Secure: window.location.protocol === 'https:',
    };
    const labels = window.location.hostname.split('.');
    for (let i = 2; i <= labels.length; i++) {
      setCookie('li_fat_id', liFatId, {
        ...options,
        domain: `.${labels.slice(-i).join('.')}`,
      });
      if (readLinkedInClickId() === liFatId) {
        return;
      }
    }

    // localhost
    setCookie('li_fat_id', liFatId, options);
  } catch (err) {}
};

// Unlike X's, LinkedIn's script has no switches for its automatic features:
// it reports the page views and the text and link of the clicked elements.
export const LinkedInPixelComponent = () => {
  const { linkedinPixel } = useVariables();

  useEffect(() => {
    if (linkedinPixel) {
      saveLinkedInClickIdFromUrl();
    }
  }, [linkedinPixel]);

  if (!linkedinPixel) {
    return null;
  }

  return (
    <Script strategy="afterInteractive" id="linkedin-pixel">
      {`window._linkedin_data_partner_ids=window._linkedin_data_partner_ids||[];
window._linkedin_data_partner_ids.push(${JSON.stringify(linkedinPixel)});
(function(l){if(!l){window.lintrk=function(a,b){window.lintrk.q.push([a,b])};window.lintrk.q=[]}
var s=document.getElementsByTagName('script')[0],b=document.createElement('script');b.async=!0;b.src='/l.js';
b.onerror=function(){var c=document.createElement('script');c.async=!0;c.src='https://snap.licdn.com/li.lms-analytics/insight.min.js';document.head.appendChild(c)};
s.parentNode.insertBefore(b,s)})(window.lintrk);
`}
    </Script>
  );
};

// LinkedIn keeps one of two copies of a conversion only by its event id, not
// its type, and the Postiz event id is the visitor id (the same for all their
// events), so the type is added to it, the server event does the same.
const linkedinEventId = (track: TrackEnum, eventId: string) =>
  `${eventId}-${TrackEnum[track]}`;

// Fires the conversion on the Insight Tag with the event id the server event
// got, so LinkedIn keeps one of the two. LinkedIn counts the tag and the
// server in separate conversion rules, NEXT_PUBLIC_LINKEDIN_PIXEL_EVENTS maps
// the events to the tag's ("CompleteRegistration:123,InitiateCheckout:456").
export const useLinkedInPixelEvent = () => {
  const { linkedinPixel, linkedinPixelEvents } = useVariables();

  return useCallback(
    (
      track: TrackEnum,
      additional: Record<string, any> | undefined,
      conversionId: string
    ) => {
      // @ts-ignore
      if (!linkedinPixel || !window.lintrk) {
        return;
      }

      try {
        const id = (linkedinPixelEvents || '')
          .split(',')
          .map((p) => p.split(':').map((s) => s.trim()))
          .find(([name]) => name === TrackEnum[track])?.[1];
        if (!id) {
          return;
        }

        // @ts-ignore
        window.lintrk('track', {
          conversion_id: id,
          event_id: linkedinEventId(track, conversionId),
          ...(Number(additional?.value) > 0
            ? {
                conversion_value: Number(additional?.value),
                conversion_currency: (
                  additional?.currency || 'USD'
                ).toUpperCase(),
              }
            : {}),
        });
      } catch (err) {
        console.log(err);
      }
    },
    [linkedinPixel, linkedinPixelEvents]
  );
};

export const useLinkedInClickId = () => {
  const { linkedinPixel } = useVariables();
  if (!linkedinPixel) return undefined;

  return readLinkedInClickId();
};
