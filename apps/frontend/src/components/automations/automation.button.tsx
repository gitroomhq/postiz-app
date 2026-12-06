'use client';

import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import { PlusIcon } from '@gitroom/frontend/components/ui/icons';

// a small outlined action next to a setting, like "Add audio" in the composer
export const automationButtonClass =
  'h-[36px] px-[12px] inline-flex items-center gap-[6px] shrink-0 self-start rounded-[8px] border border-newTableBorder bg-newBgColorInner text-[13px] font-[500] hover:border-newTextColor/60 transition-colors';

export const AutomationButton: FC<{
  onClick: () => void;
  children: ReactNode;
  plus?: boolean;
  className?: string;
}> = (props) => {
  const { onClick, children, plus, className } = props;
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(automationButtonClass, className)}
    >
      {plus && <PlusIcon size={14} />}
      {children}
    </button>
  );
};
