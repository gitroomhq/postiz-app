'use client';

import { useTools } from '@gitroom/frontend/components/tools/tool.context';
import { useCallback } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';
import { Button } from '@gitroom/react/form/button';
import { redirect } from 'next/navigation';

export const ToolList = () => {
  const tool = useTools();
  const fetch = useFetch();

  const loadTools = useCallback(async () => {
    return (await fetch(`/tools/${tool.identifier}`)).json();
  }, [tool]);

  const { data, isLoading } = useSWR(tool.identifier, loadTools);

  if (isLoading) {
    return <></>;
  }

  if (!data.length) {
    return redirect(`/tools/${tool.identifier}/create`);
  }

  return (
    <div className="flex flex-col flex-1">
      <div className="mb-[10px]">{tool.description}</div>
      <div className="grid grid-cols-[1fr,100px,100px] bg-customColor8 p-[16px] gap-[16px]">
        <div>Name</div>
        <div className="text-center">Status</div>
        <div className="text-center">Delete</div>
      </div>
      <div className="flex flex-col flex-1 gap-[10px]">
        {data?.map((p: any) => (
          <div
            key={p.name}
            className="grid grid-cols-[1fr,100px,100px] bg-customColor48 p-[16px] gap-[16px]"
          >
            <div className="flex items-center">{p.name}</div>
            <div className="text-center flex justify-center items-center">
              {p.status}
            </div>
            <div className="text-center">
              <Button>Disable</Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
