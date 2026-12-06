'use client';

import { FC } from 'react';
import { ReactSortable } from 'react-sortablejs';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { AutomationButton } from '@gitroom/frontend/components/automations/automation.button';
import { showMediaBox } from '@gitroom/frontend/components/media/media.component';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import { DragHandleIcon } from '@gitroom/frontend/components/ui/icons';
import { AdsCapabilitiesInterface } from '@gitroom/frontend/components/ads/use.ads';
import {
  Counter,
  Field,
  inputClass,
  linkClass,
} from '@gitroom/frontend/components/ads/ads.launch.fields';

// a picture or video of the media library, and its card in a carousel
export interface AdsLaunchMediaItem {
  id: string;
  path: string;
  headline: string;
  link: string;
}

const Thumb: FC<{ path: string }> = ({ path }) => (
  <div className="w-[48px] h-[48px] rounded-[6px] overflow-hidden shrink-0 bg-newBgColor">
    <VideoOrImage src={path} autoplay={false} videoClassName="object-cover" />
  </div>
);

// The picture or video of a new ad. Where the network takes more than one
// (capabilities.media.max), pictures make a carousel: each card in the
// order shown, with its own headline and link.
export const AdsLaunchMedia: FC<{
  id: string;
  label: string;
  required: boolean;
  error?: string;
  rule: AdsCapabilitiesInterface['media'];
  items: AdsLaunchMediaItem[];
  onChange: (items: AdsLaunchMediaItem[]) => void;
  // something was chosen: its problems can show
  onPicked: () => void;
  // the network has headlines (a card takes one too)
  cardHeadline: boolean;
  headlineLimit?: number;
  // the id, error and description of a card's field, like "card-<id>-link"
  inputProps: (field: string) => {
    id: string;
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
    onBlur: () => void;
  };
  errorOf: (field: string) => string | undefined;
}> = ({
  id,
  label,
  required,
  error,
  rule,
  items,
  onChange,
  onPicked,
  cardHeadline,
  headlineLimit,
  inputProps,
  errorOf,
}) => {
  const t = useT();
  const first = items[0];
  // a carousel is made of pictures: a video is an ad on its own
  const canAdd =
    rule.max > 1 &&
    rule.types.includes('image') &&
    items.length < rule.max &&
    !items.some((item) => hasExtension(item.path, 'mp4'));

  const pick = (replace?: boolean) =>
    showMediaBox((value) => {
      onPicked();
      if (replace) {
        onChange([{ id: value.id, path: value.path, headline: '', link: '' }]);
        return;
      }
      // the same picture twice is one card
      if (items.some((item) => item.id === value.id)) {
        return;
      }
      onChange([
        ...items,
        { id: value.id, path: value.path, headline: '', link: '' },
      ]);
    });

  const update = (index: number, values: Partial<AdsLaunchMediaItem>) =>
    onChange(
      items.map((item, i) => (i === index ? { ...item, ...values } : item))
    );

  const hint =
    items.length > 1
      ? t(
          'ads_carousel_order',
          "{{count}} of up to {{max}} pictures, shown in this order. Drag to reorder. A card without its own headline or link uses the ad's.",
          { count: items.length, max: rule.max }
        )
      : canAdd && !!first
      ? t(
          'ads_carousel_hint',
          'Add more pictures to make a carousel, up to {{count}}.',
          { count: rule.max }
        )
      : undefined;
  // the group is read with its error, or the hint Field shows without one
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;

  if (items.length < 2) {
    return (
      <Field
        id={id}
        label={label}
        required={required}
        optional={!required}
        error={error}
        hint={hint}
        group
      >
        <div
          id={id}
          role="group"
          aria-labelledby={`${id}-label`}
          aria-describedby={described}
          tabIndex={-1}
          className="flex items-center gap-[10px] min-w-0 flex-wrap outline-none"
        >
          {!!first && <Thumb path={first.path} />}
          <div>
            <AutomationButton onClick={() => pick(true)}>
              {first
                ? t('ads_change_media', 'Change')
                : t('ads_choose_media', 'Choose from the media library')}
            </AutomationButton>
          </div>
          {!!first && canAdd && (
            <AutomationButton plus onClick={() => pick()}>
              {t('ads_add_picture', 'Add a picture')}
            </AutomationButton>
          )}
          {!!first && (
            <button
              type="button"
              onClick={() => onChange([])}
              className={linkClass}
            >
              {t('ads_remove', 'Remove')}
            </button>
          )}
        </div>
      </Field>
    );
  }

  return (
    <Field
      id={id}
      label={t('ads_carousel', 'Carousel')}
      required={required}
      error={error}
      hint={hint}
      group
    >
      <div
        id={id}
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={described}
        tabIndex={-1}
        className="flex flex-col gap-[8px] outline-none"
      >
        <ReactSortable
          list={items}
          // only a new order is kept (it also asks on mount and on a click)
          setList={(list) => {
            if (
              list.map((item) => item.id).join() !==
              items.map((item) => item.id).join()
            ) {
              onChange(
                list.map(({ id: mediaId, path, headline, link }) => ({
                  id: mediaId,
                  path,
                  headline,
                  link,
                }))
              );
            }
          }}
          animation={200}
          handle=".dragging"
          className="flex flex-col gap-[8px]"
        >
          {items.map((item, index) => {
            // by the picture: its problems follow it when it is moved
            const headlineField = inputProps(`card-${item.id}-headline`);
            const linkField = inputProps(`card-${item.id}-link`);
            return (
              <div
                key={item.id}
                className="flex items-start gap-[10px] p-[10px] rounded-[8px] border border-newTableBorder bg-newBgColorInner"
              >
                <div className="relative shrink-0">
                  <DragHandleIcon
                    aria-hidden="true"
                    className="dragging absolute -start-[4px] -top-[4px] z-[1] cursor-move"
                  />
                  <Thumb path={item.path} />
                </div>
                <div className="flex-1 min-w-0 grid grid-cols-2 mobile:grid-cols-1 gap-[8px]">
                  {cardHeadline && (
                    <Field
                      id={headlineField.id}
                      label={t(
                        'ads_card_headline',
                        'Card {{number}} headline',
                        { number: index + 1 }
                      )}
                      optional
                      error={errorOf(`card-${item.id}-headline`)}
                      counter={
                        <Counter
                          length={item.headline.length}
                          limit={headlineLimit}
                        />
                      }
                    >
                      <input
                        {...headlineField}
                        value={item.headline}
                        onChange={(event) =>
                          update(index, { headline: event.target.value })
                        }
                        maxLength={255}
                        className={inputClass}
                      />
                    </Field>
                  )}
                  <Field
                    id={linkField.id}
                    label={t('ads_card_link', 'Card {{number}} link', {
                      number: index + 1,
                    })}
                    optional
                    error={errorOf(`card-${item.id}-link`)}
                  >
                    <input
                      {...linkField}
                      value={item.link}
                      onChange={(event) =>
                        update(index, { link: event.target.value })
                      }
                      placeholder="https://"
                      inputMode="url"
                      className={inputClass}
                    />
                  </Field>
                </div>
                <button
                  type="button"
                  onClick={() => onChange(items.filter((_, i) => i !== index))}
                  aria-label={t('ads_remove_card', 'Remove card {{number}}', {
                    number: index + 1,
                  })}
                  className="w-[28px] h-[28px] shrink-0 rounded-[6px] flex items-center justify-center text-textItemBlur hover:text-newTextColor hover:bg-boxHover"
                >
                  ×
                </button>
              </div>
            );
          })}
        </ReactSortable>
        {canAdd && (
          <AutomationButton plus onClick={() => pick()}>
            {t('ads_add_picture', 'Add a picture')}
          </AutomationButton>
        )}
      </div>
    </Field>
  );
};
