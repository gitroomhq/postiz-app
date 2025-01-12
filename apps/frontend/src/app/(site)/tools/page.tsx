import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';

export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Tools`,
  description: '',
};

export default async function Index() {
  return redirect('/tools/portraits');
}
