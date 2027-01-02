'use client';

import React, { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

interface BlockedDomainRow {
  id: string;
  domain: string;
  createdAt: string;
}

const useBlockedDomainsList = () => {
  const fetch = useFetch();
  return useSWR<BlockedDomainRow[]>(
    '/admin/blocked-domains',
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load blocked domains');
      }
      return res.json();
    }
  );
};

export const AdminBlockedDomainsComponent: FC = () => {
  const user = useUser();
  const fetch = useFetch();
  const toaster = useToaster();

  const [domain, setDomain] = useState('');
  const [saving, setSaving] = useState(false);

  const { data, isLoading, error, mutate } = useBlockedDomainsList();

  const onAdd = useCallback(async () => {
    if (!domain.trim() || saving) {
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/admin/blocked-domains', {
        method: 'POST',
        body: JSON.stringify({ domain }),
      });

      if (res.status === 400) {
        toaster.show('Domain must look like example.com', 'warning');
        return;
      }

      if (!res.ok) {
        toaster.show('Could not block the domain', 'warning');
        return;
      }

      setDomain('');
      await mutate();
      toaster.show('Domain blocked', 'success');
    } finally {
      setSaving(false);
    }
  }, [domain, saving, fetch, mutate, toaster]);

  const onDelete = useCallback(
    async (row: BlockedDomainRow) => {
      if (
        !(await deleteDialog(
          `${row.domain} will be able to register again`,
          'Yes, remove it'
        ))
      ) {
        return;
      }

      const res = await fetch(`/admin/blocked-domains/${row.id}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        toaster.show('Could not remove the domain', 'warning');
        return;
      }

      await mutate();
      toaster.show('Domain removed', 'success');
    },
    [fetch, mutate, toaster]
  );

  if (!user?.isSuperAdmin) {
    return (
      <div className="text-textColor p-[20px]">
        You do not have access to this page.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[16px] text-textColor">
      <div className="flex items-center justify-between">
        <div className="text-[20px] font-[600]">Blocked Domains</div>
        <div className="text-[13px] opacity-70">
          {data ? `${data.length} total` : ''}
        </div>
      </div>

      <div className="flex flex-wrap gap-[12px] items-end bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[12px]">
        <div className="flex flex-col gap-[6px]">
          <div className="text-[12px] opacity-70">
            Domain (its subdomains are blocked too)
          </div>
          <div className="flex gap-[8px]">
            <input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onAdd();
              }}
              placeholder="example.com"
              className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor min-w-[240px]"
            />
            <Button onClick={onAdd} loading={saving}>
              Block domain
            </Button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <LoadingComponent />
      ) : error ? (
        <div className="text-red-400">Failed to load blocked domains.</div>
      ) : !data || data.length === 0 ? (
        <div className="opacity-70">No blocked domains.</div>
      ) : (
        <div className="border border-newTableBorder rounded-[8px] overflow-hidden">
          <div className="grid grid-cols-[1fr_200px_120px] gap-[12px] px-[12px] py-[10px] bg-newBgColorInner text-[12px] uppercase opacity-70 border-b border-newTableBorder">
            <div>Domain</div>
            <div>Added</div>
            <div className="text-right">Actions</div>
          </div>
          {data.map((row) => (
            <div
              key={row.id}
              className="grid grid-cols-[1fr_200px_120px] gap-[12px] px-[12px] py-[10px] text-[13px] border-b border-newTableBorder last:border-b-0 items-center"
            >
              <div className="break-all">{row.domain}</div>
              <div className="opacity-90">
                {new Date(row.createdAt).toLocaleString()}
              </div>
              <div className="flex gap-[8px] justify-end">
                <Button secondary onClick={() => onDelete(row)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
