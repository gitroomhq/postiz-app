export const dynamic = 'force-dynamic';
import { AdsConnect } from '@gitroom/frontend/components/ads/ads.connect';
import { adsEnabled } from '@gitroom/helpers/utils/ads.enabled';
import { redirect } from 'next/navigation';

export default async function Page(props: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<{
    code?: string;
    // TikTok for Business names the code auth_code
    auth_code?: string;
    state?: string;
    error?: string;
    oauth_token?: string;
    oauth_verifier?: string;
    denied?: string;
  }>;
}) {
  if (!adsEnabled()) {
    return redirect('/launches');
  }
  const { provider } = await props.params;
  const searchParams = await props.searchParams;
  return (
    <AdsConnect
      provider={provider}
      searchParams={
        // OAuth 1.0a (X) sends the token as the state and the verifier as
        // the code, like the X channel's login
        searchParams.oauth_token
          ? {
              code: searchParams.oauth_verifier,
              state: searchParams.oauth_token,
            }
          : {
              code: searchParams.code || searchParams.auth_code,
              state: searchParams.state,
              error: searchParams.error || searchParams.denied,
            }
      }
    />
  );
}
