'use client';

import { FC, useCallback } from 'react';
import clsx from 'clsx';
export const Slider: FC<{
  value: 'on' | 'off';
  fill?: boolean;
  // what is turned on and off, for screen readers
  label?: string;
  // shown but can't be switched now
  disabled?: boolean;
  onChange: (value: 'on' | 'off') => void;
}> = (props) => {
  const { value, onChange, fill, label, disabled } = props;
  const change = useCallback(() => {
    if (disabled) {
      return;
    }
    onChange(value === 'on' ? 'off' : 'on');
  }, [value, disabled, onChange]);
  return (
    <div
      role="switch"
      aria-checked={value === 'on'}
      aria-label={label}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          change();
        }
      }}
      className={clsx(
        'w-[57px] h-[34px] shrink-0 p-[4px] border-fifth border rounded-[100px] outline-none focus-visible:ring-2 focus-visible:ring-btnPrimary',
        value === 'on' && fill && 'bg-customColor4',
        // the track stays visible when off, on any background
        value === 'off' && fill && 'bg-newTextColor/10',
        disabled && 'opacity-40'
      )}
      onClick={change}
    >
      <div className="w-full h-full relative rounded-[100px]">
        <div
          className={clsx(
            'absolute left-0 top-0 w-[24px] h-[24px] bg-customColor5 rounded-full transition-all',
            disabled ? 'cursor-not-allowed' : 'cursor-pointer',
            value === 'on' ? 'left-[100%] -translate-x-[100%]' : 'left-0'
          )}
        />
      </div>
    </div>
  );
};
