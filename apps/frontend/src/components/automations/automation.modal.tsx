'use client';

import React, { FC, useCallback, useMemo } from 'react';
import {
  FormProvider,
  useFieldArray,
  useForm,
  useFormContext,
  useWatch,
} from 'react-hook-form';
import { array, object, string } from 'yup';
import { yupResolver } from '@hookform/resolvers/yup';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import { Select } from '@gitroom/react/form/select';
import { Textarea } from '@gitroom/react/form/textarea';
import { Checkbox } from '@gitroom/react/form/checkbox';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  AutomationActionInterface,
  AutomationInterface,
  AutomationTypeInterface,
} from '@gitroom/frontend/components/automations/use.automations';

const splitWords = (value: string) =>
  (value || '')
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean);

const variations = (action?: AutomationActionInterface) =>
  array().of(
    object({
      value: string()
        .trim()
        .required('A message can not be empty')
        .max(
          action?.maxLength || 100000,
          `Up to ${action?.maxLength} characters`
        ),
    })
  );

const Variations: FC<{
  name: 'reply' | 'dm';
  action: AutomationActionInterface;
  title: string;
  description: string;
  placeholder: string;
  warning?: string;
}> = (props) => {
  const { name, action, title, description, placeholder, warning } = props;
  const form = useFormContext();
  const t = useT();
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name,
  });

  return (
    <div className="flex flex-col gap-[8px] border border-newTableBorder rounded-[8px] p-[16px]">
      <div className="flex items-center gap-[8px]">
        <div className="text-[16px] font-[600] flex-1">{title}</div>
        <div className="text-[12px] text-textItemBlur">
          {t('optional', 'Optional')}
        </div>
      </div>
      <div className="text-[13px] text-textItemBlur">{description}</div>
      {!!warning && (
        <div className="text-[13px] text-orange-400">{warning}</div>
      )}
      {fields.map((field, index) => (
        <div key={field.id} className="flex gap-[8px] items-start">
          <div className="flex-1">
            <Textarea
              label={t('message_variation', 'Message {{number}}', {
                number: index + 1,
              })}
              name={`${name}.${index}.value`}
              placeholder={placeholder}
              maxLength={action.maxLength}
              className="!min-h-[80px] w-full"
              error={
                (form.formState.errors as any)?.[name]?.[index]?.value?.message
              }
            />
          </div>
          <div className="pt-[26px]">
            <Button secondary={true} onClick={() => remove(index)}>
              {t('remove', 'Remove')}
            </Button>
          </div>
        </div>
      ))}
      <div className="flex items-center gap-[12px]">
        <Button secondary={true} onClick={() => append({ value: '' })}>
          {fields.length
            ? t('add_another_message', 'Add another message')
            : t('add_a_message', 'Add a message')}
        </Button>
        {fields.length > 1 && (
          <div className="text-[13px] text-textItemBlur">
            {t(
              'a_random_message_is_picked',
              'A random message is picked every time'
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const AutomationModal: FC<{
  type: AutomationTypeInterface;
  automation?: AutomationInterface;
  reload: () => void;
}> = (props) => {
  const { type, automation, reload } = props;
  const fetch = useFetch();
  const toaster = useToaster();
  const modal = useModals();
  const t = useT();

  const reply = type.actions.find((p) => p.type === 'reply');
  const dm = type.actions.find((p) => p.type === 'dm');

  const schema = useMemo(
    () =>
      object({
        name: string()
          .trim()
          .required(t('name_is_required', 'Name is required')),
        match: string().required(),
        keywords: string().when('match', {
          is: (match: string) => match !== 'any',
          then: (p) =>
            p.test(
              'keywords',
              t('add_at_least_one_keyword', 'Add at least one keyword'),
              (value) => splitWords(value || '').length > 0
            ),
        }),
        exclude: string(),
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
        reply: variations(reply),
        dm: variations(dm).test(
          'one-action',
          t(
            'add_a_reply_or_a_private_message',
            'Add a reply, a private message or both'
          ),
          (value, context) => !!value?.length || !!context.parent?.reply?.length
        ),
      }),
    [reply, dm]
  );

  const form = useForm<any>({
    resolver: yupResolver(schema) as any,
    values: {
      name: automation?.name || '',
      match: automation?.trigger?.match || 'word',
      keywords: (automation?.trigger?.keywords || []).join(', '),
      exclude: (automation?.trigger?.exclude || []).join(', '),
      reply: (automation?.reply || (reply ? [''] : [])).map((value) => ({
        value,
      })),
      dm: (automation?.dm || (dm ? [''] : [])).map((value) => ({ value })),
      scope: automation?.channels?.length ? 'channels' : 'posts',
      channels: automation?.channels || [],
    },
    mode: 'all',
  });

  const match = useWatch({ control: form.control, name: 'match' });
  const scope = useWatch({ control: form.control, name: 'scope' });
  const channels: string[] =
    useWatch({ control: form.control, name: 'channels' }) || [];
  const { data: integrations } = useIntegrationList();
  const platformChannels = (integrations || []).filter(
    (p: any) => p.identifier === type.identifier && !p.disabled
  );
  const toggleChannel = (id: string) => {
    form.setValue(
      'channels',
      channels.includes(id)
        ? channels.filter((p) => p !== id)
        : [...channels, id],
      { shouldValidate: true }
    );
  };

  const submit = useCallback(
    async (values: any) => {
      const response = await fetch(
        automation?.id ? `/automations/${automation.id}` : '/automations',
        {
          method: automation?.id ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: values.name,
            platform: type.identifier,
            trigger: {
              match: values.match,
              keywords:
                values.match === 'any' ? [] : splitWords(values.keywords),
              exclude: splitWords(values.exclude),
            },
            reply: (values.reply || []).map((p: any) => p.value),
            dm: (values.dm || []).map((p: any) => p.value),
            channels: values.scope === 'channels' ? values.channels : [],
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

      toaster.show(
        automation?.id
          ? t('automation_updated', 'Automation updated')
          : t('automation_created', 'Automation created'),
        'success'
      );
      reload();
      modal.closeCurrent();
    },
    [automation, type, reload]
  );

  const dmError =
    (form.formState.errors as any)?.dm?.message ||
    (form.formState.errors as any)?.dm?.root?.message;

  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit(submit)}>
        <div className="flex flex-col gap-[16px]">
          <Input
            label={t('name', 'Name')}
            name="name"
            placeholder={t('automation_name_placeholder', 'Free guide')}
          />
          <div className="flex flex-col gap-[8px] border border-newTableBorder rounded-[8px] p-[16px]">
            <div className="text-[16px] font-[600]">
              {t('when_someone_comments', 'When someone comments')}
            </div>
            <Select label={t('comment_match', 'Comments that')} name="match">
              <option value="word">
                {t('match_word', 'Have one of the keywords as a word')}
              </option>
              <option value="contains">
                {t('match_contains', 'Contain one of the keywords anywhere')}
              </option>
              <option value="exact">
                {t('match_exact', 'Are exactly one of the keywords')}
              </option>
              <option value="any">{t('match_any', 'Any comment')}</option>
            </Select>
            {match !== 'any' && (
              <Input
                label={t('keywords', 'Keywords')}
                name="keywords"
                placeholder={t('keywords_placeholder', 'LINK, GUIDE, PRICE')}
              />
            )}
            <Input
              label={t('exclude_words', 'Ignore comments with these words')}
              name="exclude"
              placeholder={t('exclude_words_placeholder', 'spam, scam')}
            />
            <div className="text-[13px] text-textItemBlur">
              {t(
                'automation_once_per_person',
                'Separate words with commas. Matching ignores upper and lower case, and every person gets it once per post.'
              )}
            </div>
          </div>
          <div className="flex flex-col gap-[8px] border border-newTableBorder rounded-[8px] p-[16px]">
            <Select label={t('automation_runs_on', 'Runs on')} name="scope">
              <option value="posts">
                {t(
                  'automation_scope_posts',
                  'The posts I pick it for when I schedule them'
                )}
              </option>
              <option value="channels">
                {t(
                  'automation_scope_channels',
                  'Every post of these channels, also the ones published outside Postiz'
                )}
              </option>
            </Select>
            {scope === 'channels' && (
              <div className="flex flex-col gap-[8px]">
                {platformChannels.map((channel: any) => (
                  <div
                    key={channel.id}
                    className="flex items-center gap-[10px] cursor-pointer"
                    onClick={() => toggleChannel(channel.id)}
                  >
                    <Checkbox
                      disableForm={true}
                      checked={channels.includes(channel.id)}
                    />
                    <div className="text-[14px]">{channel.name}</div>
                  </div>
                ))}
                {!!(form.formState.errors as any)?.channels?.message && (
                  <div className="text-red-400 text-[12px]">
                    {(form.formState.errors as any).channels.message}
                  </div>
                )}
                <div className="text-[13px] text-textItemBlur">
                  {t(
                    'automation_scope_channels_note',
                    'A post with its own automation uses its own one.'
                  )}
                </div>
              </div>
            )}
          </div>
          {!!reply && (
            <Variations
              name="reply"
              action={reply}
              title={t('reply_to_the_comment', 'Reply to the comment')}
              description={t(
                'reply_to_the_comment_description',
                'A public reply under the comment, everyone can see it.'
              )}
              placeholder={t('reply_placeholder', 'Thank you! Check your DMs')}
              warning={
                !reply.linksClickable
                  ? t(
                      'links_not_clickable_in_replies',
                      'Links in replies are not clickable on this platform, send the link in the private message.'
                    )
                  : undefined
              }
            />
          )}
          {!!dm && (
            <Variations
              name="dm"
              action={dm}
              title={t('send_a_private_message', 'Send a private message')}
              description={t(
                'send_a_private_message_description',
                'Sent once per comment, within 7 days of it. People can answer STOP to stop getting them.'
              )}
              placeholder={t(
                'dm_placeholder',
                'Hey! Here is the link you asked for: https://...'
              )}
            />
          )}
          {!!dmError && (
            <div className="text-red-400 text-[12px]">{dmError}</div>
          )}
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t('save', 'Save')}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
};
