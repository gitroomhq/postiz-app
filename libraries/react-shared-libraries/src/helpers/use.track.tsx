import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useCallback } from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useXPixelEvent } from '@gitroom/frontend/components/layout/x.pixel.component';
import { useLinkedInPixelEvent } from '@gitroom/frontend/components/layout/linkedin.pixel.component';
export const useTrack = () => {
  const user = useUser();
  const fetch = useFetch();
  const { facebookPixel, xPixel, linkedinPixel } = useVariables();
  const xPixelEvent = useXPixelEvent();
  const linkedinPixelEvent = useLinkedInPixelEvent();
  return useCallback(
    async (track: TrackEnum, additional?: Record<string, any>) => {
      if (!facebookPixel && !xPixel && !linkedinPixel) {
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
        // @ts-ignore
        if (window.fbq) {
          // @ts-ignore
          window.fbq('track', TrackEnum[track], additional, {
            eventID: uq,
          });
        }
        xPixelEvent(track, additional, uq);
        linkedinPixelEvent(track, additional, uq);
      } catch (e) {
        console.log(e);
      }
    },
    [user, xPixel, xPixelEvent, linkedinPixel, linkedinPixelEvent]
  );
};
