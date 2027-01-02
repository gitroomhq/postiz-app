'use client';

import { FC, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Use this for a destination that did not come from this app. The router
// requests anything on our own origin (uploaded files included) and reads the
// response as page data, so such a destination is opened as a plain document.
// Any other origin is left to the router, which goes there without requesting
// it first and refuses javascript: URLs
export const useRedirect = () => {
  const router = useRouter();
  return useCallback(
    (url: string) => {
      const { origin, href } = new URL(url, window.location.href);
      if (origin === window.location.origin) {
        window.location.href = href;
        return;
      }
      router.push(href);
    },
    [router]
  );
};

export const Redirect: FC<{
  url: string;
  delay: number;
}> = (props) => {
  const { url, delay } = props;
  const redirect = useRedirect();
  useEffect(() => {
    setTimeout(() => {
      redirect(url);
    }, delay);
  }, []);
  return null;
};
