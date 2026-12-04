export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { Ads } from '@gitroom/frontend/components/ads/ads';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
import { adsEnabled } from '@gitroom/helpers/utils/ads.enabled';
import { redirect } from 'next/navigation';
export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Ads`,
  description: '',
};
export default async function Index() {
  // hidden until the ad platforms approve the permissions
  if (!adsEnabled()) {
    return redirect('/launches');
  }
  return <Ads />;
}
