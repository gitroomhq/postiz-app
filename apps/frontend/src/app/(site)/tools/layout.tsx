import { ToolsLayout } from '@gitroom/frontend/components/tools/tools.layout';

export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
import { ReactNode } from 'react';

export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Tools`,
  description: '',
};

export default async function Layout({children}: {children: ReactNode}) {
  return (
    <ToolsLayout>
      {children}
    </ToolsLayout>
  );
}
