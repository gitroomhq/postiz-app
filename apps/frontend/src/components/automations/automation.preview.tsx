'use client';

import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';

// links in a message, shown the way the platform shows them
const withLinks = (text: string, clickable: boolean): ReactNode[] =>
  text.split(/(https?:\/\/[^\s]+)/g).map((part, index) =>
    /^https?:\/\//.test(part) ? (
      <span key={index} className={clsx('break-all', clickable && 'underline')}>
        {part}
      </span>
    ) : (
      <span key={index}>{part}</span>
    )
  );

const Avatar: FC<{ picture?: string; letter?: string; size?: number }> = (
  props
) => {
  const { picture, letter, size = 28 } = props;
  return picture ? (
    <ImageWithFallback
      src={picture}
      fallbackSrc="/no-picture.jpg"
      alt=""
      width={size}
      height={size}
      className="rounded-full shrink-0 object-cover"
    />
  ) : (
    <div
      className="rounded-full shrink-0 bg-btnSimple text-[12px] font-[600] flex items-center justify-center uppercase"
      style={{ width: size, height: size }}
    >
      {letter}
    </div>
  );
};

// What a commenter sees: their comment, the public reply under it and the
// private message, updated while the automation is edited
export const AutomationPreview: FC<{
  channel?: { name: string; picture?: string };
  keyword?: string;
  reply?: string;
  replyVariations: number;
  replyLinksClickable: boolean;
  dm?: string;
  dmVariations: number;
}> = (props) => {
  const {
    channel,
    keyword,
    reply,
    replyVariations,
    replyLinksClickable,
    dm,
    dmVariations,
  } = props;
  const t = useT();
  const name = channel?.name || t('your_account', 'Your account');
  const comment = keyword
    ? t('preview_comment_keyword', 'Can I get the {{keyword}}?', {
        keyword: keyword.toUpperCase(),
        interpolation: { escapeValue: false },
      })
    : t('preview_comment_any', 'Love this!');

  const variationsNote = (count: number) =>
    count > 1 ? (
      <span className="text-[11px] text-textItemBlur">
        {t('preview_one_of_variations', '1 of {{count}}, picked at random', {
          count,
        })}
      </span>
    ) : null;

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="text-[12px] font-[600] uppercase tracking-[0.04em] text-textItemBlur">
        {t('preview', 'Preview')}
      </div>
      <div className="rounded-[24px] border border-newTableBorder bg-newBgColor p-[14px] flex flex-col gap-[14px]">
        <div className="flex flex-col gap-[10px]">
          <div className="text-[11px] font-[600] uppercase tracking-[0.04em] text-textItemBlur">
            {t('preview_under_your_post', 'Under your post')}
          </div>
          <div className="flex gap-[8px] items-start">
            <Avatar letter="j" />
            <div className="flex flex-col min-w-0 text-[13px] leading-[18px]">
              <span className="font-[600]">jane.doe</span>
              <span className="break-words">{comment}</span>
            </div>
          </div>
          {!!reply && (
            <div className="flex gap-[8px] items-start ps-[36px]">
              <Avatar picture={channel?.picture} letter={name[0]} size={22} />
              <div className="flex flex-col min-w-0 text-[13px] leading-[18px]">
                <span className="font-[600]">{name}</span>
                <span className="break-words whitespace-pre-wrap">
                  {withLinks(reply, replyLinksClickable)}
                </span>
                {variationsNote(replyVariations)}
              </div>
            </div>
          )}
        </div>
        <div className="h-[1px] bg-newTableBorder" />
        <div className="flex flex-col gap-[10px]">
          <div className="text-[11px] font-[600] uppercase tracking-[0.04em] text-textItemBlur">
            {t('preview_in_their_messages', 'In their messages')}
          </div>
          {dm ? (
            <div className="flex flex-col gap-[6px]">
              <div className="flex items-center gap-[8px]">
                <Avatar picture={channel?.picture} letter={name[0]} size={22} />
                <span className="text-[13px] font-[600] truncate">{name}</span>
              </div>
              <div className="self-start max-w-[90%] rounded-[18px] rounded-ss-[4px] bg-btnSimple px-[12px] py-[8px] text-[13px] leading-[18px] break-words whitespace-pre-wrap">
                {withLinks(dm, true)}
              </div>
              {variationsNote(dmVariations)}
            </div>
          ) : (
            <div className="text-[13px] text-textItemBlur">
              {t('preview_no_message', 'No private message is sent')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
