'use client';

import { FC, ReactNode } from 'react';
import clsx from 'clsx';

// a short note next to a setting, a problem shows in the error color
export const AutomationNote: FC<{
  children: ReactNode;
  problem?: boolean;
  className?: string;
}> = (props) => {
  const { children, problem, className } = props;
  return (
    <div
      role={problem ? 'alert' : 'note'}
      className={clsx(
        'flex items-start gap-[8px] text-[13px] rounded-[8px] px-[12px] py-[10px] bg-newBgColorInner border border-newTableBorder',
        className
      )}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        className={clsx(
          'shrink-0 mt-[1px]',
          problem ? 'text-red-400' : 'text-btnPrimary'
        )}
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 7.25V11.25M8 4.75V5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <div className={problem ? 'text-red-400' : 'text-textItemBlur'}>
        {children}
      </div>
    </div>
  );
};
