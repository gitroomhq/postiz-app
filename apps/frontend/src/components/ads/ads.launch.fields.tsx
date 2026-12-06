'use client';

import { FC, ReactNode, useState } from 'react';
import clsx from 'clsx';
import { useDebounce } from 'use-debounce';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  AdsTargetingOptionInterface,
  useAdsTargetingSearch,
} from '@gitroom/frontend/components/ads/use.ads';

// The parts every field of "Create ad" and "Promote a post" is made of

export const inputClass =
  'w-full h-[40px] rounded-[8px] border border-newTableBorder bg-newBgColorInner px-[12px] text-[14px] outline-none focus:border-newTextColor/60 aria-[invalid=true]:border-red-400 disabled:opacity-60';

export const linkClass =
  'text-[13px] text-textItemBlur hover:text-newTextColor underline';

// "LEARN_MORE" as "Learn more"
export const readable = (value: string) =>
  value
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

// The label, the error and the hint of a field. The input it labels has the
// same id; the label itself says "(required)" to screen readers (the star is
// only seen). A group of controls (a list, buttons) isn't labelled by a
// <label>: it takes role="group" and aria-labelledby={`${id}-label`} itself.
export const Field: FC<{
  id: string;
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  // "212 / 280", shown near the limit
  counter?: ReactNode;
  // a list or buttons instead of one input
  group?: boolean;
  children: ReactNode;
}> = ({
  id,
  label,
  required,
  optional,
  hint,
  error,
  counter,
  group,
  children,
}) => {
  const t = useT();
  const hintId = !!hint && !error ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-[6px] min-w-0">
      <div className="flex items-end gap-[8px]">
        <label
          id={`${id}-label`}
          htmlFor={group ? undefined : id}
          className="flex-1 text-[13px] font-[500]"
        >
          {label}
          {required && (
            <span aria-hidden="true" className="text-red-400">
              {' *'}
            </span>
          )}
          {required && (
            <span className="sr-only"> {t('ads_required', '(required)')}</span>
          )}
          {optional && (
            <span className="font-[400] text-textItemBlur">
              {' '}
              {t('ads_optional', '(optional)')}
            </span>
          )}
        </label>
        {counter}
      </div>
      {children}
      {!!error && (
        <span id={`${id}-error`} className="text-[12px] text-red-400">
          {error}
        </span>
      )}
      {!!hintId && (
        <span id={hintId} className="text-[12px] text-textItemBlur">
          {hint}
        </span>
      )}
    </div>
  );
};

// "212 / 280" once the text is near the network's limit
export const Counter: FC<{ length: number; limit?: number }> = ({
  length,
  limit,
}) =>
  !limit || length < limit * 0.75 ? null : (
    <span
      className={clsx(
        'text-[12px]',
        length > limit ? 'text-red-400' : 'text-textItemBlur'
      )}
    >
      {length} / {limit}
    </span>
  );

export const Section: FC<{
  title: string;
  // a line under the title, about the whole part
  description?: ReactNode;
  children: ReactNode;
}> = ({ title, description, children }) => (
  <section className="flex flex-col gap-[14px] pb-[24px] border-b border-newBorder last:border-b-0 last:pb-0">
    {description ? (
      <div className="flex flex-col gap-[4px]">
        <h3 className="text-[15px] font-[600]">{title}</h3>
        <div className="text-[13px] text-textItemBlur">{description}</div>
      </div>
    ) : (
      <h3 className="text-[15px] font-[600]">{title}</h3>
    )}
    {children}
  </section>
);

// A choice shown as a card with what it does: a switch (checkbox) or one of
// a few options (radio, same name)
export const AdsChoice: FC<{
  type: 'checkbox' | 'radio';
  name?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description: string;
}> = ({ type, name, checked, disabled, onChange, title, description }) => (
  <label className="flex items-start gap-[10px] p-[12px] rounded-[8px] border border-newTableBorder cursor-pointer">
    <input
      type={type}
      name={name}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
      className="mt-[2px] w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
    />
    <span className="flex flex-col gap-[2px] min-w-0">
      <span className="text-[14px] font-[500]">{title}</span>
      <span className="text-[12px] text-textItemBlur break-words">
        {description}
      </span>
    </span>
  </label>
);

// A folded part of the form, with what it holds in one line next to it
export const Disclosure: FC<{
  open: boolean;
  onToggle: () => void;
  title: string;
  summary?: string;
}> = ({ open, onToggle, title, summary }) => (
  <button
    type="button"
    aria-expanded={open}
    onClick={onToggle}
    className="flex items-center gap-[8px] text-start text-[13px] min-w-0"
  >
    <span
      aria-hidden="true"
      className={clsx(
        'inline-block transition-transform text-textItemBlur',
        open && 'rotate-90'
      )}
    >
      ›
    </span>
    <span className="font-[500] shrink-0">{title}</span>
    {!!summary && <span className="text-textItemBlur truncate">{summary}</span>}
  </button>
);

// Locations, interests or saved audiences, searched on the ad network and
// kept as it gave them
export const AdsTargetingPicker: FC<{
  id: string;
  adAccountId: string;
  type: 'location' | 'interest' | 'audience';
  label: string;
  required?: boolean;
  optional?: boolean;
  error?: string;
  value: AdsTargetingOptionInterface[];
  onChange: (value: AdsTargetingOptionInterface[]) => void;
  onBlur?: () => void;
  // chosen in the other list (kept in, left out): not offered here
  taken?: AdsTargetingOptionInterface[];
}> = ({
  id,
  adAccountId,
  type,
  label,
  required,
  optional,
  error,
  value,
  onChange,
  onBlur,
  taken = [],
}) => {
  const t = useT();
  const [text, setText] = useState('');
  const [q] = useDebounce(text, 400);
  const {
    data,
    isLoading,
    error: searchError,
  } = useAdsTargetingSearch(adAccountId, type, q);
  const chosen = new Set([...value, ...taken].map((v) => v.id));
  // saved audiences are all listed while the field is used, before anything
  // is typed
  const listAll = type === 'audience' && !q.trim();

  return (
    <Field
      id={id}
      label={label}
      required={required}
      optional={optional}
      error={error}
    >
      {!!value.length && (
        <div className="flex flex-wrap gap-[6px]">
          {value.map((option) => (
            <span
              key={option.id}
              className="inline-flex items-center gap-[6px] h-[28px] ps-[10px] pe-[4px] rounded-[6px] bg-boxFocused text-textItemFocused text-[13px] max-w-full"
            >
              <span className="truncate">{option.name}</span>
              <button
                type="button"
                onClick={() =>
                  onChange(value.filter((v) => v.id !== option.id))
                }
                aria-label={t('remove_item', 'Remove {{name}}', {
                  name: option.name,
                  interpolation: { escapeValue: false },
                })}
                className="w-[20px] h-[20px] rounded-[4px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="group flex flex-col gap-[6px]">
        <input
          id={id}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={onBlur}
          aria-required={required || undefined}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          placeholder={
            type === 'location'
              ? t('ads_search_locations', 'Search a country, region or city')
              : type === 'audience'
              ? t('ads_search_audiences', 'Search your saved audiences')
              : t('ads_search_interests', 'Search an interest')
          }
          className={inputClass}
        />
        {(type === 'audience' || q.trim().length >= 2) && (
          <div
            className={clsx(
              'flex-col max-h-[180px] overflow-y-auto rounded-[8px] border border-newTableBorder',
              listAll ? 'hidden group-focus-within:flex' : 'flex'
            )}
          >
            {isLoading ? (
              <div className="p-[10px] text-[13px] text-textItemBlur">
                {t('loading', 'Loading...')}
              </div>
            ) : searchError ? (
              <div className="p-[10px] text-[13px] text-red-400">
                {searchError.message}
              </div>
            ) : !data?.length ? (
              <div className="p-[10px] text-[13px] text-textItemBlur">
                {type === 'audience' && listAll
                  ? t(
                      'ads_no_audiences',
                      'No saved audience on this ad account yet'
                    )
                  : t('ads_no_results', 'Nothing found')}
              </div>
            ) : (
              data.map((option) => (
                <button
                  type="button"
                  key={option.id}
                  disabled={chosen.has(option.id)}
                  // keeps the field focused, so the list stays open
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChange([...value, option]);
                    setText('');
                  }}
                  className="text-start px-[10px] py-[8px] text-[13px] hover:bg-boxHover disabled:opacity-40"
                >
                  <div className="truncate">{option.name}</div>
                  <div className="text-[12px] text-textItemBlur truncate">
                    {option.description || option.type}
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </Field>
  );
};
