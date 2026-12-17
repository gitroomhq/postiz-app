import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useCallback } from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useXPixelEvent } from '@gitroom/frontend/components/layout/x.pixel.component';
import { useLinkedInPixelEvent } from '@gitroom/frontend/components/layout/linkedin.pixel.component';

export const usePixelsEnabled = () => {
  const { facebookPixel, xPixel, linkedinPixel } = useVariables();
  return !!facebookPixel || !!xPixel || !!linkedinPixel;
};

// Fires the event on the browser pixels with the id the server event got, so
// every platform keeps one of the two copies
export const usePixelEvent = () => {
  const xPixelEvent = useXPixelEvent();
  const linkedinPixelEvent = useLinkedInPixelEvent();
  return useCallback(
    (
      track: TrackEnum,
      additional: Record<string, any> | undefined,
      eventId: string
    ) => {
      try {
        // @ts-ignore
        if (window.fbq) {
          // @ts-ignore
          window.fbq('track', TrackEnum[track], additional, {
            eventID: eventId,
          });
        }
      } catch (e) {
        console.log(e);
      }
      xPixelEvent(track, additional, eventId);
      linkedinPixelEvent(track, additional, eventId);
    },
    [xPixelEvent, linkedinPixelEvent]
  );
};

export const useTrack = () => {
  const user = useUser();
  const fetch = useFetch();
  const pixelsEnabled = usePixelsEnabled();
  const pixelEvent = usePixelEvent();
  return useCallback(
    async (track: TrackEnum, additional?: Record<string, any>) => {
      if (!pixelsEnabled) {
        return;
      }
      try {
        const { track: uq } = await (
          await fetch(user ? `/user/t` : `/public/t`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              tt: track,
              ...(additional
                ? {
                    additional,
                  }
                : {}),
            }),
          })
        ).json();
        pixelEvent(track, additional, uq);
      } catch (e) {
        console.log(e);
      }
    },
    [user, pixelsEnabled, pixelEvent]
  );
};
