'use client';

import { FC, useCallback, useId, useRef, useState } from 'react';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import {
  AdsSentSummary,
  useAdsAdmin,
  useAdsSentWords,
  useSendAdsChange,
} from '@gitroom/frontend/components/ads/ads.changes';
import { adsButtonClass } from '@gitroom/frontend/components/ads/ads.menu';
import {
  AdsTargetingPicker,
  inputClass,
} from '@gitroom/frontend/components/ads/ads.launch.fields';
import {
  AdAccountInterface,
  AdsCapabilitiesInterface,
  AdsEntityInterface,
  AdsLevel,
  AdsProposalResponse,
  AdsTargetingOptionInterface,
} from '@gitroom/frontend/components/ads/use.ads';

const labelClass = 'text-[13px] font-[500]';

// the longest name AdsUpdateDto and AdsDuplicateDto take
const nameLimit = 200;

// a popup's sent screen: what happens next, and what the network or the
// account's limits say about it
const AdsSentScreen: FC<{
  change: AdsProposalResponse;
  close: () => void;
}> = ({ change, close }) => {
  const t = useT();
  return (
    <div className="flex flex-col gap-[16px]">
      <AdsSentSummary change={change} />
      <div className="flex justify-end">
        <Button onClick={close} className={adsButtonClass}>
          {t('ads_done', 'Done')}
        </Button>
      </div>
    </div>
  );
};

// A new name, end date or places to leave out, only what the network lets
// change at this level. A later end date (or none) lets it spend longer, so
// it waits for an admin like a raise.
const AdsEntityEditForm: FC<{
  account: AdAccountInterface;
  capabilities: AdsCapabilitiesInterface;
  entity: AdsEntityInterface;
  close: () => void;
  onSent: () => void;
}> = ({ account, capabilities, entity, close, onSent }) => {
  const t = useT();
  const admin = useAdsAdmin();
  const toaster = useToaster();
  const send = useSendAdsChange();
  const sentWords = useAdsSentWords();
  const id = useId();
  // one change per popup: a second click or a retry after a lost answer
  // finds the first one
  const [idempotencyKey] = useState(() => makeId(32));
  const inFlight = useRef(false);
  const fields = capabilities.edit[entity.level];
  const initialEnd = entity.stopTime
    ? newDayjs(entity.stopTime).format('YYYY-MM-DDTHH:mm')
    : '';
  const [name, setName] = useState(entity.name);
  const [end, setEnd] = useState(initialEnd);
  const [noEnd, setNoEnd] = useState(!entity.stopTime);
  const [exclude, setExclude] = useState<AdsTargetingOptionInterface[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<AdsProposalResponse>();

  const trimmed = name.trim();
  const renamed = fields.name && trimmed !== entity.name;
  const removeEnd = fields.endTime && noEnd && !!entity.stopTime;
  const newEnd = fields.endTime && !noEnd && !!end && end !== initialEnd;
  // the typed wall clock, in the user's timezone
  const endAt = newEnd ? newDayjs(end) : undefined;
  const nameError =
    fields.name && !trimmed ? t('ads_edit_name_missing', 'Enter a name') : '';
  const endError =
    fields.endTime && !noEnd && !end
      ? t('ads_edit_end_missing', 'Choose an end date, or No end date')
      : endAt && !endAt.isAfter(newDayjs())
      ? t('ads_edit_end_passed', 'Choose an end date in the future')
      : '';
  const changed = renamed || removeEnd || newEnd || !!exclude.length;
  const longer =
    removeEnd ||
    (!!endAt && (!entity.stopTime || endAt.isAfter(newDayjs(entity.stopTime))));

  const save = async () => {
    if (!changed || nameError || endError || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSending(true);
    setError('');
    const data = await send(
      account.id,
      'update',
      {
        idempotencyKey,
        level: entity.level,
        entityId: entity.id,
        ...(renamed ? { name: trimmed } : {}),
        ...(removeEnd
          ? { removeEndTime: true }
          : endAt
          ? { endTime: endAt.toISOString() }
          : {}),
        ...(exclude.length
          ? {
              excludeLocations: exclude.map((option) => ({
                id: option.id,
                name: option.name,
                type: option.type,
              })),
            }
          : {}),
      },
      (message) => setError(message),
      { quiet: true }
    );
    inFlight.current = false;
    setSending(false);
    if (!data) {
      return;
    }
    onSent();
    // what is worth reading stays in the popup until Done
    if (data.warnings?.length || data.repeated) {
      setSent(data);
      return;
    }
    toaster.show(sentWords(data).text, 'success');
    close();
  };

  if (sent) {
    return <AdsSentScreen change={sent} close={close} />;
  }

  return (
    <div className="flex flex-col gap-[16px] text-[14px]">
      {fields.name && (
        <div className="flex flex-col gap-[6px]">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t('ads_name', 'Name')}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            maxLength={nameLimit}
            aria-invalid={!!nameError || undefined}
            aria-describedby={nameError ? `${id}-name-error` : undefined}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
          />
          {!!nameError && (
            <span id={`${id}-name-error`} className="text-[12px] text-red-400">
              {nameError}
            </span>
          )}
        </div>
      )}

      {fields.endTime && (
        <div className="flex flex-col gap-[6px]">
          <label htmlFor={`${id}-end`} className={labelClass}>
            {t('ads_end', 'End')}
          </label>
          <input
            id={`${id}-end`}
            type="datetime-local"
            value={noEnd ? '' : end}
            disabled={noEnd}
            aria-invalid={!!endError || undefined}
            aria-describedby={endError ? `${id}-end-error` : undefined}
            onChange={(event) => setEnd(event.target.value)}
            className={inputClass}
          />
          <label className="flex items-center gap-[8px] text-[13px] cursor-pointer select-none self-start min-h-[24px]">
            <input
              type="checkbox"
              checked={noEnd}
              onChange={(event) => setNoEnd(event.target.checked)}
              className="w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
            />
            {t('ads_edit_no_end', 'No end date')}
          </label>
          {!!endError && (
            <span id={`${id}-end-error`} className="text-[12px] text-red-400">
              {endError}
            </span>
          )}
        </div>
      )}

      {fields.excludeLocations && (
        <div className="flex flex-col gap-[6px]">
          <AdsTargetingPicker
            id={`${id}-exclude`}
            adAccountId={account.id}
            type="location"
            label={t('ads_edit_exclude', 'Leave out locations')}
            value={exclude}
            onChange={setExclude}
          />
          <span className="text-[12px] text-textItemBlur">
            {t(
              'ads_edit_exclude_hint',
              'Added to the places it leaves out already. People there stop seeing it.'
            )}
          </span>
        </div>
      )}

      {longer && !endError && (
        <div className="text-[13px] text-textItemBlur">
          {admin
            ? t(
                'ads_edit_longer_spend',
                'It keeps spending its budget until the new end.'
              )
            : t(
                'ads_edit_longer_wait',
                'A later end lets it spend longer: an admin approves it first.'
              )}
        </div>
      )}
      {!!error && (
        <div role="alert" className="text-[13px] text-red-400">
          {error}
        </div>
      )}
      <div className="flex justify-end gap-[8px] mobile:flex-col-reverse mobile:items-stretch">
        <AutomationButton
          onClick={close}
          className="mobile:self-stretch justify-center"
        >
          {t('cancel', 'Cancel')}
        </AutomationButton>
        <Button
          loading={sending}
          disabled={!changed || !!nameError || !!endError}
          onClick={save}
          className={adsButtonClass}
        >
          {longer && !admin
            ? t('ads_send_for_approval', 'Send for approval')
            : t('ads_save_changes', 'Save changes')}
        </Button>
      </div>
    </div>
  );
};

// A paused copy next to the original, under a name of its own
const AdsEntityDuplicateForm: FC<{
  account: AdAccountInterface;
  levels: Record<AdsLevel, string>;
  entity: AdsEntityInterface;
  close: () => void;
  onSent: () => void;
}> = ({ account, levels, entity, close, onSent }) => {
  const t = useT();
  const toaster = useToaster();
  const send = useSendAdsChange();
  const sentWords = useAdsSentWords();
  const id = useId();
  // one copy per popup, however many times it is sent
  const [idempotencyKey] = useState(() => makeId(32));
  const inFlight = useRef(false);
  const [name, setName] = useState(() => {
    const copyOf = (original: string) =>
      t('ads_copy_name', '{{name}} copy', {
        name: original,
        interpolation: { escapeValue: false },
      });
    // a long name is cut so the copy's name still fits
    const over = copyOf(entity.name).length - nameLimit;
    return over > 0
      ? copyOf(
          `${entity.name
            .slice(0, Math.max(0, entity.name.length - over - 1))
            .trimEnd()}…`
        )
      : copyOf(entity.name);
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<AdsProposalResponse>();
  const trimmed = name.trim();

  const save = async () => {
    if (!trimmed || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSending(true);
    setError('');
    const data = await send(
      account.id,
      'duplicate',
      {
        idempotencyKey,
        level: entity.level,
        entityId: entity.id,
        name: trimmed,
      },
      (message) => setError(message),
      { quiet: true }
    );
    inFlight.current = false;
    setSending(false);
    if (!data) {
      return;
    }
    onSent();
    // what is worth reading stays in the popup until Done
    if (data.warnings?.length || data.repeated) {
      setSent(data);
      return;
    }
    toaster.show(sentWords(data).text, 'success');
    close();
  };

  if (sent) {
    return <AdsSentScreen change={sent} close={close} />;
  }

  return (
    <div className="flex flex-col gap-[16px] text-[14px]">
      <div className="flex flex-col gap-[6px]">
        <label htmlFor={`${id}-name`} className={labelClass}>
          {t('ads_duplicate_name', 'Name of the copy')}
        </label>
        <input
          id={`${id}-name`}
          autoFocus
          value={name}
          maxLength={nameLimit}
          aria-invalid={!trimmed || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              save();
            }
          }}
          className={inputClass}
        />
        <span id={`${id}-hint`} className="text-[12px] text-textItemBlur">
          {entity.level === 'AD'
            ? t(
                'ads_duplicate_hint_ad',
                'A copy of "{{name}}" is created paused next to it. Turn it on when it is ready.',
                { name: entity.name, interpolation: { escapeValue: false } }
              )
            : t(
                'ads_duplicate_hint',
                'A copy of "{{name}}" and everything in it is created paused next to it. Turn it on when it is ready.',
                { name: entity.name, interpolation: { escapeValue: false } }
              )}
        </span>
      </div>
      {!!error && (
        <div role="alert" className="text-[13px] text-red-400">
          {error}
        </div>
      )}
      <div className="flex justify-end gap-[8px] mobile:flex-col-reverse mobile:items-stretch">
        <AutomationButton
          onClick={close}
          className="mobile:self-stretch justify-center"
        >
          {t('cancel', 'Cancel')}
        </AutomationButton>
        <Button
          loading={sending}
          disabled={!trimmed}
          onClick={save}
          className={adsButtonClass}
        >
          {t('ads_duplicate_level', 'Duplicate {{level}}', {
            level: levels[entity.level].toLowerCase(),
          })}
        </Button>
      </div>
    </div>
  );
};

// the edit popup of a row (capabilities.edit says what it holds)
export const useAdsEntityEdit = (
  account: AdAccountInterface,
  levels: Record<AdsLevel, string>,
  capabilities: AdsCapabilitiesInterface | undefined,
  onSent: () => void
) => {
  const t = useT();
  const modals = useModals();
  return useCallback(
    (entity: AdsEntityInterface) => {
      if (!capabilities) {
        return;
      }
      modals.openModal({
        title: t('ads_edit_level', 'Edit {{level}}', {
          level: levels[entity.level].toLowerCase(),
        }),
        withCloseButton: true,
        size: '560px',
        maxSize: '96vw',
        children: (close: () => void) => (
          <AdsEntityEditForm
            account={account}
            capabilities={capabilities}
            entity={entity}
            close={close}
            onSent={onSent}
          />
        ),
      });
    },
    [account, levels, capabilities, onSent]
  );
};

// the duplicate popup of a row (capabilities.duplicate)
export const useAdsEntityDuplicate = (
  account: AdAccountInterface,
  levels: Record<AdsLevel, string>,
  onSent: () => void
) => {
  const t = useT();
  const modals = useModals();
  return useCallback(
    (entity: AdsEntityInterface) => {
      modals.openModal({
        title: t('ads_duplicate_level', 'Duplicate {{level}}', {
          level: levels[entity.level].toLowerCase(),
        }),
        withCloseButton: true,
        size: '480px',
        maxSize: '96vw',
        children: (close: () => void) => (
          <AdsEntityDuplicateForm
            account={account}
            levels={levels}
            entity={entity}
            close={close}
            onSent={onSent}
          />
        ),
      });
    },
    [account, levels, onSent]
  );
};
