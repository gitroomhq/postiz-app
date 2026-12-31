export const dynamic = 'force-dynamic';
import { AdminBlockedDomainsComponent } from '@gitroom/frontend/components/admin/admin-blocked-domains.component';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';

export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postiz' : 'Gitroom'} Admin Blocked Domains`,
  description: '',
};

export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 flex-col flex p-[20px] gap-[12px]">
      <AdminBlockedDomainsComponent />
    </div>
  );
}
