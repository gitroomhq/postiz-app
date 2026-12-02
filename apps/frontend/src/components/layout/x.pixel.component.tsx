'use client';

import Script from 'next/script';
import { useCallback, useEffect } from 'react';
import { getCookie, setCookie } from 'react-use-cookie';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

// The X pixel keeps the ad click in the _twclid cookie as JSON ({"twclid": ...})
const readXClickId = () => {
  try {
    const twclid = JSON.parse(getCookie('_twclid', '{}'))?.twclid;
    return typeof twclid === 'string' ? twclid : undefined;
  } catch (err) {
    return undefined;
  }
};

// X's script turns the ad click in the url (?twclid=, postiz.co adds it to its
// links into the app) into the _twclid cookie, but an adblocker stops the
// script. The app writes the same cookie itself, in X's format, on the widest
// domain the browser accepts (.postiz.com, like X's script does) so the
// backend gets it too.
const saveXClickIdFromUrl = () => {
  try {
    const twclid = new URLSearchParams(window.location.search).get('twclid');
    if (!twclid || twclid.length > 500 || twclid === readXClickId()) {
      return;
    }

    const value = JSON.stringify({
      timestamp: Date.now().toString(),
      twclid,
      source: 1,
    });
    const options = {
      days: 390,
      SameSite: 'Lax' as const,
      Secure: window.location.protocol === 'https:',
    };
    const labels = window.location.hostname.split('.');
    for (let i = 2; i <= labels.length; i++) {
      setCookie('_twclid', value, {
        ...options,
        domain: `.${labels.slice(-i).join('.')}`,
      });
      if (readXClickId() === twclid) {
        return;
      }
    }

    // localhost
    setCookie('_twclid', value, options);
  } catch (err) {}
};

// The automatic features read the page (button texts, every input for an
// email / phone / name, the GTM dataLayer, time on page), the app's pages
// hold private data, so only the conversions the app sends itself go to X.
// The switches aren't documented by X, they are read from uwt.js and only
// work with the string 'false' and the pixel id.
export const XPixelComponent = () => {
  const { xPixel } = useVariables();

  useEffect(() => {
    if (xPixel) {
      saveXClickIdFromUrl();
    }
  }, [xPixel]);

  if (!xPixel) {
    return null;
  }

  const pixel = JSON.stringify(xPixel);
  return (
    <Script strategy="afterInteractive" id="x-pixel">
      {`!function(e,t,n,s,u,a){e.twq||(s=e.twq=function(){s.exe?s.exe.apply(s,arguments):s.queue.push(arguments);
},s.version='1.1',s.queue=[],u=t.createElement(n),u.async=!0,u.src='/x.js',
u.onerror=function(){var c=t.createElement(n);c.async=!0;c.src='https://static.ads-twitter.com/uwt.js';t.head.appendChild(c)},
a=t.getElementsByTagName(n)[0],a.parentNode.insertBefore(u,a))}(window,document,'script');
twq('set','autoConfig','false',${pixel});
twq('set','autoAdvancedMatching','false',${pixel});
twq('set','dataLayerTracking','false',${pixel});
twq('set','autoDwellTracking','false',${pixel});
twq('config',${pixel});
`}
    </Script>
  );
};

// Fires the conversion on the X pixel with the id the server event got, so X
// keeps one of the two. NEXT_PUBLIC_X_PIXEL_EVENTS maps the events to the ids
// X Events Manager gave them ("CompleteRegistration:o8z2x,Purchase:o8z31").
export const useXPixelEvent = () => {
  const { xPixel, xPixelEvents } = useVariables();

  return useCallback(
    (
      track: TrackEnum,
      additional: Record<string, any> | undefined,
      conversionId: string
    ) => {
      // @ts-ignore
      if (!xPixel || !window.twq) {
        return;
      }

      try {
        const eventId = (xPixelEvents || '')
          .split(',')
          .map((p) => p.split(':').map((s) => s.trim()))
          .find(([name]) => name === TrackEnum[track])?.[1]
          ?.split('-')
          .pop();
        if (!eventId) {
          return;
        }

        // @ts-ignore
        window.twq('event', `tw-${xPixel}-${eventId}`, {
          ...(additional || {}),
          conversion_id: conversionId,
        });
      } catch (err) {
        console.log(err);
      }
    },
    [xPixel, xPixelEvents]
  );
};

export const useXClickId = () => {
  const { xPixel } = useVariables();
  if (!xPixel) return undefined;

  return readXClickId();
};
