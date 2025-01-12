'use client';

import clsx from 'clsx';
import { FC, ReactNode, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';
import { ToolsContext } from './tool.context';
import { Button } from '@gitroom/react/form/button';

export const ToolsLayout: FC<{ children: ReactNode }> = (props) => {
  const fetch = useFetch();

  const loadTool = useCallback(async () => {
    return (await fetch('/tools')).json();
  }, []);

  const url = usePathname();
  const { data: tools } = useSWR('/tools', loadTool);
  const data = tools?.list;

  const currentTool = data?.find((p: any) =>
    url.includes(`/tools/${p.identifier}`)
  );

  const { children } = props;
  return (
    <div className="flex gap-[30px] flex-1">
      <div className="bg-customColor48 overflow-hidden flex w-[220px]">
        <div className="flex flex-col overflow-hidden w-full">
          <div className="p-[16px] text-[20px]">Channels</div>
          <div className="flex flex-col w-full gap-[5px] px-[10px]">
            {data?.map((p: any) => (
              <Link
                key={p.name}
                href={`/tools/${p.identifier}`}
                className={clsx(
                  'cursor-pointer p-[16px] flex gap-[8px] hover:bg-forth w-full flex-col h-[60px] justify-center rounded-lg',
                  url.includes(`/tools/${p.identifier}`) && 'bg-forth'
                )}
              >
                {p.name}
              </Link>
            ))}
          </div>
          {!!currentTool && tools?.available?.available > 0 && (
            <div className="mt-[20px] flex justify-center px-[10px]">
              <Link href={`/tools/${currentTool.identifier}/create`} className="p-[8px] rounded-md bg-green-900 w-full h-[60px] flex justify-center items-center gap-[5px] outline-none text-white">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="25"
                  height="25"
                  viewBox="0 0 32 32"
                  fill="none"
                >
                  <path
                    d="M21 4H11C9.14409 4.00199 7.36477 4.74012 6.05245 6.05245C4.74012 7.36477 4.00199 9.14409 4 11V21C4.00199 22.8559 4.74012 24.6352 6.05245 25.9476C7.36477 27.2599 9.14409 27.998 11 28H17C17.1075 27.9999 17.2142 27.9826 17.3162 27.9487C20.595 26.855 26.855 20.595 27.9487 17.3162C27.9826 17.2142 27.9999 17.1075 28 17V11C27.998 9.14409 27.2599 7.36477 25.9476 6.05245C24.6352 4.74012 22.8559 4.00199 21 4ZM17 25.9275V22C17 20.6739 17.5268 19.4021 18.4645 18.4645C19.4021 17.5268 20.6739 17 22 17H25.9275C24.77 19.6938 19.6938 24.77 17 25.9275Z"
                    fill="white"
                  ></path>
                </svg>
                <div className="flex-1 text-left">Create New</div>
              </Link>
            </div>
          )}
        </div>
      </div>
      {(!!currentTool || url === '/tools') && (
        <div className="flex flex-1">
          <ToolsContext.Provider value={{...currentTool, available: tools?.available?.available > 0 }}>
            {children}
          </ToolsContext.Provider>
        </div>
      )}
    </div>
  );
};
