'use client';

import React, {
  FC,
  KeyboardEvent,
  ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import clsx from 'clsx';
import {
  FormProvider,
  useFieldArray,
  useForm,
  useFormContext,
  useWatch,
} from 'react-hook-form';
import { array, boolean, object, string } from 'yup';
import { yupResolver } from '@hookform/resolvers/yup';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { Select } from '@gitroom/react/form/select';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AutomationPreview } from '@gitroom/frontend/components/automations/automation.preview';
import { AutomationNote } from '@gitroom/frontend/components/automations/automation.note';
import {
  AutomationActionInterface,
  AutomationInterface,
  AutomationTypeInterface,
  useAutomations,
} from '@gitroom/frontend/components/automations/use.automations';

type Match = AutomationInterface['trigger']['match'];

// a starting point for a new automation (a template, or a post's own one)
export interface AutomationDraft {
  name?: string;
  match?: Match;
  keywords?: string[];
  reply?: string[];
  dm?: string[];
  exclude?: string[];
  channels?: string[];
  scope?: 'posts' | 'channels';
}

const MAX_WORDS = 50;
const MAX_VARIATIONS = 10;

const Section: FC<{
  step: number;
  title: string;
  error?: string;
  children: ReactNode;
}> = (props) => {
  const { step, title, error, children } = props;
  return (
    <section className="flex flex-col gap-[12px] p-[16px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
      <div className="flex items-center gap-[10px]">
        <div className="w-[24px] h-[24px] shrink-0 rounded-full bg-btnPrimary text-white text-[12px] font-[600] flex items-center justify-center">
          {step}
        </div>
        <h3 className="text-[16px] font-[600]">{title}</h3>
      </div>
      {children}
      {!!error && (
        <div role="alert" className="text-red-400 text-[13px]">
          {error}
        </div>
      )}
    </section>
  );
};

// one choice of a radio group, a card with a title and a line under it
const Choice: FC<{
  selected: boolean;
  onSelect: () => void;
  title: string;
  description?: string;
}> = (props) => {
  const { selected, onSelect, title, description } = props;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={clsx(
        'flex-1 flex items-start gap-[10px] text-start p-[12px] rounded-[8px] border transition-colors min-h-[44px]',
        selected
          ? 'border-newTextColor/60 bg-boxHover'
          : 'border-newTableBorder hover:bg-boxHover'
      )}
    >
      <span
        className={clsx(
          'mt-[2px] w-[16px] h-[16px] shrink-0 rounded-full border-2 flex items-center justify-center',
          selected ? 'border-newTextColor/60' : 'border-textItemBlur'
        )}
      >
        {selected && (
          <span className="w-[8px] h-[8px] rounded-full bg-newTextColor/60" />
        )}
      </span>
      <span className="flex flex-col gap-[2px] min-w-0">
        <span className="text-[14px] font-[500]">{title}</span>
        {!!description && (
          <span className="text-[13px] text-textItemBlur">{description}</span>
        )}
      </span>
    </button>
  );
};

// words typed one by one, Enter or a comma adds one
const WordsInput: FC<{
  name: 'keywords' | 'exclude';
  label: string;
  placeholder: string;
}> = (props) => {
  const { name, label, placeholder } = props;
  const t = useT();
  const form = useFormContext();
  const words: string[] = useWatch({ control: form.control, name }) || [];
  const [text, setText] = useState('');
  const [announce, setAnnounce] = useState('');

  const save = useCallback(
    (next: string[]) =>
      form.setValue(name, next, { shouldValidate: true, shouldDirty: true }),
    [form, name]
  );

  const add = useCallback(
    (raw: string) => {
      const next = [...words];
      for (const word of raw.split(',').map((p) => p.trim().slice(0, 100))) {
        if (
          word &&
          next.length < MAX_WORDS &&
          !next.some((p) => p.toLowerCase() === word.toLowerCase())
        ) {
          next.push(word);
          setAnnounce(
            t('word_added', '{{word}} added', {
              word,
              interpolation: { escapeValue: false },
            })
          );
        }
      }
      setText('');
      if (next.length !== words.length) {
        save(next);
      }
    },
    [words, save]
  );

  const remove = useCallback(
    (word: string) => {
      save(words.filter((p) => p !== word));
      setAnnounce(
        t('word_removed', '{{word}} removed', {
          word,
          interpolation: { escapeValue: false },
        })
      );
    },
    [words, save]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter' || event.key === ',') {
        event.preventDefault();
        add(text);
      } else if (event.key === 'Backspace' && !text && words.length) {
        remove(words[words.length - 1]);
      }
    },
    [text, words, add, remove]
  );

  return (
    <div className="flex flex-wrap items-center gap-[6px] min-h-[44px] px-[8px] py-[6px] rounded-[8px] border border-newTableBorder bg-newBgColorInner focus-within:border-newTextColor/60">
      {words.map((word) => (
        <span
          key={word}
          className="flex items-center gap-[2px] h-[30px] ps-[10px] pe-[2px] rounded-[6px] bg-btnSimple text-[13px] font-[500] max-w-full"
        >
          <span className="truncate">{word}</span>
          <button
            type="button"
            onClick={() => remove(word)}
            aria-label={t('remove_word', 'Remove {{word}}', {
              word,
              interpolation: { escapeValue: false },
            })}
            className="w-[26px] h-[26px] shrink-0 rounded-[4px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path
                d="M1 1L9 9M9 1L1 9"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        value={text}
        onChange={(event) =>
          event.target.value.includes(',')
            ? add(event.target.value)
            : setText(event.target.value)
        }
        onKeyDown={onKeyDown}
        onBlur={() => add(text)}
        placeholder={words.length ? '' : placeholder}
        className="flex-1 min-w-[140px] h-[30px] px-[4px] bg-transparent outline-none text-[14px]"
      />
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
    </div>
  );
};

// the messages of an action, one of them is picked at random every time
const Messages: FC<{
  name: 'reply' | 'dm';
  action: AutomationActionInterface;
  placeholder: string;
}> = (props) => {
  const { name, action, placeholder } = props;
  const t = useT();
  const form = useFormContext();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name,
  });
  const values: { value: string }[] =
    useWatch({ control: form.control, name }) || [];
  const errors = (form.formState.errors as any)?.[name];

  return (
    <div className="flex flex-col gap-[8px]">
      {fields.map((field, index) => {
        const length = values[index]?.value?.length || 0;
        const error = errors?.[index]?.value?.message;
        return (
          <div key={field.id} className="flex flex-col gap-[4px]">
            {fields.length > 1 && (
              <div className="flex items-center gap-[8px] min-h-[24px]">
                <div className="text-[12px] text-textItemBlur flex-1">
                  {t('message_variation', 'Message {{number}}', {
                    number: index + 1,
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => remove(index)}
                  className="text-[12px] text-textItemBlur hover:text-newTextColor underline"
                  aria-label={t('remove_message', 'Remove message {{number}}', {
                    number: index + 1,
                  })}
                >
                  {t('remove', 'Remove')}
                </button>
              </div>
            )}
            <textarea
              {...form.register(`${name}.${index}.value`)}
              placeholder={placeholder}
              maxLength={action.maxLength}
              rows={3}
              aria-invalid={!!error}
              aria-label={t('message_variation', 'Message {{number}}', {
                number: index + 1,
              })}
              className={clsx(
                'w-full rounded-[8px] border bg-newBgColorInner px-[12px] py-[10px] text-[14px] outline-none resize-y min-h-[84px]',
                error
                  ? 'border-red-400'
                  : 'border-newTableBorder focus:border-newTextColor/60'
              )}
            />
            <div className="flex gap-[8px] text-[12px]">
              <div className="flex-1 text-red-400">{error}</div>
              <div
                className={clsx(
                  'tabular-nums',
                  length > action.maxLength * 0.9
                    ? 'text-newTextColor font-[600]'
                    : 'text-textItemBlur'
                )}
              >
                {length}/{action.maxLength}
              </div>
            </div>
          </div>
        );
      })}
      {fields.length < MAX_VARIATIONS && (
        <div className="flex items-center gap-[12px] flex-wrap">
          <button
            type="button"
            onClick={() => append({ value: '' })}
            className="text-[13px] font-[500] text-btnPrimary hover:underline min-h-[32px]"
          >
            + {t('add_a_variation', 'Add a variation')}
          </button>
          <div className="text-[12px] text-textItemBlur">
            {t(
              'variations_help',
              'One is picked at random every time, so your answers do not all look the same.'
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// an action of the automation, turned on and off with its checkbox
const ActionCard: FC<{
  name: 'reply' | 'dm';
  action: AutomationActionInterface;
  title: string;
  description: string;
  placeholder: string;
  notes: string[];
  warning?: string;
}> = (props) => {
  const { name, action, title, description, placeholder, notes, warning } =
    props;
  const form = useFormContext();
  const on = useWatch({ control: form.control, name: `${name}On` });
  const id = `automation-${name}-on`;

  return (
    <div
      className={clsx(
        'flex flex-col gap-[12px] p-[12px] rounded-[8px] border transition-colors',
        on ? 'border-newTextColor/60' : 'border-newTableBorder'
      )}
    >
      <label
        htmlFor={id}
        className="flex items-start gap-[10px] cursor-pointer"
      >
        <input
          id={id}
          type="checkbox"
          {...form.register(`${name}On`, {
            onChange: (event) => {
              if (event.target.checked && !form.getValues(name)?.length) {
                form.setValue(name, [{ value: '' }]);
              }
              form.trigger('dmOn');
            },
          })}
          className="mt-[2px] w-[18px] h-[18px] shrink-0 accent-newTextColor cursor-pointer"
        />
        <span className="flex flex-col gap-[2px]">
          <span className="text-[14px] font-[600]">{title}</span>
          <span className="text-[13px] text-textItemBlur">{description}</span>
        </span>
      </label>
      {on && (
        <div className="flex flex-col gap-[10px] ps-[28px] mobile:ps-0">
          {!!warning && <AutomationNote>{warning}</AutomationNote>}
          <Messages name={name} action={action} placeholder={placeholder} />
          {notes.map((note) => (
            <div key={note} className="text-[12px] text-textItemBlur">
              {note}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const AutomationModal: FC<{
  type: AutomationTypeInterface;
  automation?: AutomationInterface;
  draft?: AutomationDraft;
  reload: () => void;
  // the automation was saved, with its id
  onSaved?: (id: string) => void;
}> = (props) => {
  const { type, automation, draft, reload, onSaved } = props;
  const fetch = useFetch();
  const toaster = useToaster();
  const modal = useModals();
  const t = useT();
  const [showPreview, setShowPreview] = useState(false);

  const reply = type.actions.find((p) => p.type === 'reply');
  const dm = type.actions.find((p) => p.type === 'dm');

  const messages = (action?: AutomationActionInterface) =>
    array().of(
      object({
        value: string()
          .trim()
          .required(t('message_can_not_be_empty', 'A message can not be empty'))
          .max(
            action?.maxLength || 100000,
            t('message_too_long', 'Up to {{count}} characters', {
              count: action?.maxLength,
            })
          ),
      })
    );

  const schema = useMemo(
    () =>
      object({
        name: string().trim().max(100),
        match: string().required(),
        keywords: array()
          .of(string())
          .when('match', {
            is: (match: string) => match !== 'any',
            then: (p) =>
              p.min(
                1,
                t('add_at_least_one_keyword', 'Add at least one keyword')
              ),
          }),
        exclude: array().of(string()),
        scope: string().required(),
        channels: array()
          .of(string())
          .when('scope', {
            is: 'channels',
            then: (p) =>
              p.min(
                1,
                t('pick_at_least_one_channel', 'Pick at least one channel')
              ),
          }),
        replyOn: boolean(),
        dmOn: boolean().test(
          'one-action',
          t(
            'add_a_reply_or_a_private_message',
            'Add a reply, a private message or both'
          ),
          (value, context) => !!value || !!context.parent?.replyOn
        ),
        reply: array().when('replyOn', {
          is: true,
          then: () => messages(reply),
        }),
        dm: array().when('dmOn', {
          is: true,
          then: () => messages(dm),
        }),
      }),
    [reply, dm]
  );

  const start = {
    name: automation?.name || draft?.name || '',
    match: automation?.trigger?.match || draft?.match || 'word',
    keywords: automation?.trigger?.keywords || draft?.keywords || [],
    exclude: automation?.trigger?.exclude || draft?.exclude || [],
    reply: automation?.reply || draft?.reply || [],
    dm: automation?.dm || draft?.dm || [],
    channels: automation?.channels || draft?.channels || [],
  };
  const scopeStart =
    draft?.scope || (start.channels.length ? 'channels' : 'posts');
  // a template without an action keeps it off, a blank one has both on
  const startsOn = (values?: string[]) =>
    automation || draft?.reply || draft?.dm ? !!values?.length : true;

  const form = useForm<any>({
    resolver: yupResolver(schema) as any,
    values: {
      ...start,
      scope: scopeStart,
      reply: (start.reply.length ? start.reply : ['']).map((value) => ({
        value,
      })),
      dm: (start.dm.length ? start.dm : ['']).map((value) => ({ value })),
      replyOn: !!reply && startsOn(start.reply),
      dmOn: !!dm && startsOn(start.dm),
    },
    mode: 'onTouched',
  });

  const match: Match = useWatch({ control: form.control, name: 'match' });
  const keywords: string[] =
    useWatch({ control: form.control, name: 'keywords' }) || [];
  const scope = useWatch({ control: form.control, name: 'scope' });
  const channels: string[] =
    useWatch({ control: form.control, name: 'channels' }) || [];
  const replyOn = useWatch({ control: form.control, name: 'replyOn' });
  const dmOn = useWatch({ control: form.control, name: 'dmOn' });
  const replyValues: { value: string }[] =
    useWatch({ control: form.control, name: 'reply' }) || [];
  const dmValues: { value: string }[] =
    useWatch({ control: form.control, name: 'dm' }) || [];
  const [showExclude, setShowExclude] = useState(!!start.exclude.length);

  const { data: integrations } = useIntegrationList();
  const { data: allAutomations } = useAutomations();
  const platformChannels = (integrations || []).filter(
    (p: any) => p.identifier === type.identifier && !p.disabled
  );
  const previewChannel =
    platformChannels.find((p: any) =>
      scope === 'channels' ? channels.includes(p.id) : true
    ) || platformChannels[0];

  const setValue = (name: string, value: any) =>
    form.setValue(name, value, { shouldValidate: true, shouldDirty: true });

  const toggleChannel = (id: string) =>
    setValue(
      'channels',
      channels.includes(id)
        ? channels.filter((p) => p !== id)
        : [...channels, id]
    );

  // the name it gets when none is typed
  const automaticName = (values: { match: Match; keywords: string[] }) =>
    (values.match === 'any'
      ? t('every_comment', 'Every comment')
      : !values.keywords.length
      ? t('automation_name_placeholder', 'Free guide')
      : t('automation_auto_name', 'Comments with {{keywords}}', {
          keywords: values.keywords.slice(0, 3).join(', '),
          interpolation: { escapeValue: false },
        })
    ).slice(0, 100);

  const [saving, setSaving] = useState<'live' | 'paused' | ''>('');
  const save = useCallback(
    async (activate: boolean, values: any) => {
      const response = await fetch(
        automation?.id ? `/automations/${automation.id}` : '/automations',
        {
          method: automation?.id ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: values.name?.trim() || automaticName(values),
            platform: type.identifier,
            trigger: {
              match: values.match,
              keywords: values.match === 'any' ? [] : values.keywords,
              exclude: values.exclude,
            },
            reply: values.replyOn
              ? (values.reply || []).map((p: any) => p.value)
              : [],
            dm: values.dmOn ? (values.dm || []).map((p: any) => p.value) : [],
            channels: values.scope === 'channels' ? values.channels : [],
            // a new automation is saved live or paused at once
            ...(automation?.id ? {} : { activated: activate }),
          }),
        }
      );

      if (!response.ok) {
        const { message } = await response.json().catch(() => ({}));
        toaster.show(
          typeof message === 'string'
            ? message
            : t(
                'could_not_save_the_automation',
                'Could not save the automation'
              ),
          'warning'
        );
        return;
      }

      const saved = await response.json().catch(() => ({}));
      const id: string = automation?.id || saved?.id;

      toaster.show(
        automation?.id
          ? t('automation_updated', 'Automation updated')
          : activate
          ? t('automation_is_live', 'Automation created, it is live')
          : t('automation_saved_paused', 'Automation saved, it is paused'),
        'success'
      );
      reload();
      if (id) {
        onSaved?.(id);
      }
      modal.closeCurrent();
    },
    [automation, type, reload, onSaved]
  );

  const submit = useCallback(
    (activate: boolean) => async (values: any) => {
      setSaving(activate ? 'live' : 'paused');
      try {
        await save(activate, values);
      } finally {
        setSaving('');
      }
    },
    [save]
  );

  const errors = form.formState.errors as any;

  // another live automation of the same channels that answers the same
  // comments: the one created first is used
  const lower = keywords.map((p) => p.toLowerCase());
  const conflict =
    scope === 'channels'
      ? (allAutomations || []).find(
          (other) =>
            other.id !== automation?.id &&
            other.activated &&
            other.platform === type.identifier &&
            (other.channels || []).some((p) => channels.includes(p)) &&
            (match === 'any' ||
              other.trigger.match === 'any' ||
              other.trigger.keywords.some((p) =>
                lower.includes(p.toLowerCase())
              ))
        )
      : undefined;
  const firstReply = replyValues.find((p) => p.value?.trim())?.value;
  const firstDm = dmValues.find((p) => p.value?.trim())?.value;

  return (
    <FormProvider {...form}>
      <form
        onSubmit={form.handleSubmit(submit(true))}
        className="flex flex-col gap-[20px]"
      >
        <button
          type="button"
          onClick={() => setShowPreview(!showPreview)}
          className="hidden mobile:flex self-start text-[13px] font-[500] text-btnPrimary min-h-[32px] items-center"
        >
          {showPreview
            ? t('hide_preview', 'Hide preview')
            : t('show_preview', 'Show preview')}
        </button>
        <div className="flex gap-[24px] mobile:flex-col-reverse">
          <div className="flex-1 min-w-0 flex flex-col gap-[16px]">
            <Section
              step={1}
              title={t('when_someone_comments_on', 'When someone comments on')}
              error={errors?.channels?.message}
            >
              <div
                aria-label={t(
                  'when_someone_comments_on',
                  'When someone comments on'
                )}
                className="flex gap-[8px] mobile:flex-col"
              >
                <Choice
                  selected={scope === 'posts'}
                  onSelect={() => setValue('scope', 'posts')}
                  title={t('scope_posts_title', 'Posts I pick')}
                  description={t(
                    'scope_posts_description',
                    'Pick it on a post when you schedule it'
                  )}
                />
                <Choice
                  selected={scope === 'channels'}
                  onSelect={() => setValue('scope', 'channels')}
                  title={t('scope_channels_title', 'Every post of a channel')}
                  description={t(
                    'scope_channels_description',
                    'Also posts published outside Postiz'
                  )}
                />
              </div>
              {scope === 'channels' && (
                <div className="flex flex-col gap-[8px]">
                  <div className="flex flex-wrap gap-[8px]">
                    {platformChannels.map((channel: any) => {
                      const selected = channels.includes(channel.id);
                      return (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={selected}
                          key={channel.id}
                          onClick={() => toggleChannel(channel.id)}
                          className={clsx(
                            'flex items-center gap-[8px] h-[40px] ps-[6px] pe-[12px] rounded-full border text-[13px] max-w-full',
                            selected
                              ? 'border-newTextColor/60 bg-boxHover'
                              : 'border-newTableBorder hover:bg-boxHover'
                          )}
                        >
                          <ImageWithFallback
                            src={channel.picture || '/no-picture.jpg'}
                            fallbackSrc="/no-picture.jpg"
                            alt=""
                            width={28}
                            height={28}
                            className="w-[28px] h-[28px] rounded-full shrink-0"
                          />
                          <span className="truncate">{channel.name}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[12px] text-textItemBlur">
                    {t(
                      'automation_scope_channels_note',
                      'A post with its own automation uses its own one.'
                    )}
                  </div>
                </div>
              )}
            </Section>

            <Section
              step={2}
              title={t('and_the_comment', 'And the comment')}
              error={errors?.keywords?.message}
            >
              <div
                aria-label={t('and_the_comment', 'And the comment')}
                className="flex gap-[8px] mobile:flex-col"
              >
                <Choice
                  selected={match !== 'any'}
                  onSelect={() => match === 'any' && setValue('match', 'word')}
                  title={t('has_a_keyword', 'Has a keyword')}
                />
                <Choice
                  selected={match === 'any'}
                  onSelect={() => setValue('match', 'any')}
                  title={t('is_any_comment', 'Is any comment')}
                />
              </div>
              {match !== 'any' && (
                <div className="flex flex-col gap-[8px]">
                  <WordsInput
                    name="keywords"
                    label={t('keywords', 'Keywords')}
                    placeholder={t(
                      'keywords_input_placeholder',
                      'Type a keyword like LINK and press Enter'
                    )}
                  />
                  <Select
                    label={t('match_label', 'Matches when the keyword is')}
                    name="match"
                    hideErrors={true}
                  >
                    <option value="word">
                      {t('match_word_short', 'a whole word in the comment')}
                    </option>
                    <option value="contains">
                      {t('match_contains_short', 'anywhere in the comment')}
                    </option>
                    <option value="exact">
                      {t('match_exact_short', 'the whole comment')}
                    </option>
                  </Select>
                </div>
              )}
              {!!conflict && (
                <AutomationNote>
                  {t(
                    'automation_conflict',
                    '{{name}} already answers these comments on the same channel. The automation created first is the one used.',
                    {
                      name: conflict.name,
                      interpolation: { escapeValue: false },
                    }
                  )}
                </AutomationNote>
              )}
              {showExclude ? (
                <div className="flex flex-col gap-[6px]">
                  <div className="text-[13px] text-textItemBlur">
                    {t('exclude_words', 'Ignore comments with these words')}
                  </div>
                  <WordsInput
                    name="exclude"
                    label={t(
                      'exclude_words',
                      'Ignore comments with these words'
                    )}
                    placeholder={t('exclude_words_placeholder', 'spam, scam')}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowExclude(true)}
                  className="self-start text-[13px] font-[500] text-btnPrimary hover:underline min-h-[32px]"
                >
                  + {t('ignore_some_words', 'Ignore comments with some words')}
                </button>
              )}
              <div className="text-[12px] text-textItemBlur">
                {t(
                  'matching_help',
                  'Upper and lower case do not matter. Every person gets it once per post.'
                )}
              </div>
            </Section>

            <Section
              step={3}
              title={t('then_they_get', 'Then they get')}
              error={errors?.dmOn?.message}
            >
              {!!reply && (
                <ActionCard
                  name="reply"
                  action={reply}
                  title={t('reply_to_the_comment', 'Reply to the comment')}
                  description={t(
                    'reply_to_the_comment_description',
                    'A public reply under the comment, everyone can see it.'
                  )}
                  placeholder={t(
                    'reply_placeholder',
                    'Thank you! Check your DMs'
                  )}
                  warning={
                    !reply.linksClickable
                      ? t(
                          'links_not_clickable_in_replies',
                          'Links in replies are not clickable on this platform, send the link in the private message.'
                        )
                      : undefined
                  }
                  notes={[]}
                />
              )}
              {!!dm && (
                <ActionCard
                  name="dm"
                  action={dm}
                  title={t('send_a_private_message', 'Send a private message')}
                  description={t(
                    'send_a_private_message_short',
                    'Sent to the person who commented.'
                  )}
                  placeholder={t(
                    'dm_placeholder',
                    'Hey! Here is the link you asked for: https://...'
                  )}
                  notes={[
                    t(
                      'send_a_private_message_description',
                      'Sent once per comment, within 7 days of it. People can answer STOP to stop getting them.'
                    ),
                  ]}
                />
              )}
            </Section>

            <Input
              label={t('name', 'Name')}
              name="name"
              placeholder={automaticName({ match, keywords })}
            />
          </div>

          <div
            className={clsx(
              'w-[300px] shrink-0 mobile:w-full',
              !showPreview && 'mobile:hidden'
            )}
          >
            <div className="sticky top-0">
              <AutomationPreview
                channel={previewChannel}
                keyword={match !== 'any' ? keywords[0] : undefined}
                reply={replyOn ? firstReply : undefined}
                replyVariations={replyOn ? replyValues.length : 0}
                replyLinksClickable={!!reply?.linksClickable}
                dm={dmOn ? firstDm : undefined}
                dmVariations={dmOn ? dmValues.length : 0}
              />
            </div>
          </div>
        </div>

        {!automation && (
          <div className="text-[12px] text-textItemBlur text-end mobile:text-start">
            {t(
              'automation_test_hint',
              'To test it, comment a keyword from another account once the post is live.'
            )}
          </div>
        )}
        <div className="flex gap-[8px] justify-end mobile:flex-col-reverse">
          <Button secondary={true} onClick={() => modal.closeCurrent()}>
            {t('cancel', 'Cancel')}
          </Button>
          {automation ? (
            <Button type="submit" loading={!!saving}>
              {t('save', 'Save')}
            </Button>
          ) : (
            <>
              <Button
                secondary={true}
                loading={saving === 'paused'}
                disabled={!!saving}
                onClick={form.handleSubmit(submit(false))}
              >
                {t('save_as_paused', 'Save as paused')}
              </Button>
              <Button
                type="submit"
                loading={saving === 'live'}
                disabled={!!saving}
              >
                {t('save_and_turn_on', 'Save and turn on')}
              </Button>
            </>
          )}
        </div>
      </form>
    </FormProvider>
  );
};
