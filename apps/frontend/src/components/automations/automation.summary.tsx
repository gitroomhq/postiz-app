'use client';

import { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { AutomationInterface } from '@gitroom/frontend/components/automations/use.automations';

// a short sentence of what the automation answers and what it sends
export const AutomationSummary: FC<{
  automation: AutomationInterface;
  channels?: { id: string; name: string; picture?: string }[];
}> = (props) => {
  const { automation, channels } = props;
  const t = useT();
  const keywords = automation.trigger.keywords;
  const scopeChannels = (channels || []).filter((p) =>
    (automation.channels || []).includes(p.id)
  );

  return (
    <div className="flex items-center gap-[6px] flex-wrap text-[13px] text-textItemBlur min-w-0">
      {automation.trigger.match === 'any' || !keywords.length ? (
        <span>{t('every_comment', 'Every comment')}</span>
      ) : (
        <>
          <span>{t('summary_comments_with', 'Comments with')}</span>
          {keywords.slice(0, 3).map((keyword) => (
            <span
              key={keyword}
              className="px-[6px] h-[20px] leading-[20px] rounded-[4px] bg-btnSimple text-newTextColor text-[12px] font-[500] truncate max-w-[140px]"
            >
              {keyword}
            </span>
          ))}
          {keywords.length > 3 && <span>+{keywords.length - 3}</span>}
        </>
      )}
      <span aria-hidden="true">·</span>
      {automation.channels?.length ? (
        <span className="flex items-center gap-[4px]">
          {t('summary_every_post_of', 'every post of')}
          <span className="flex -space-x-[6px] rtl:space-x-reverse">
            {scopeChannels.slice(0, 3).map((channel) => (
              <ImageWithFallback
                key={channel.id}
                src={channel.picture || '/no-picture.jpg'}
                fallbackSrc="/no-picture.jpg"
                alt={channel.name}
                width={18}
                height={18}
                className="w-[18px] h-[18px] rounded-full border border-newBgColorInner"
              />
            ))}
          </span>
          {scopeChannels.length === 1 && (
            <span className="truncate max-w-[160px]">
              {scopeChannels[0].name}
            </span>
          )}
          {scopeChannels.length > 1 && (
            <span>
              {t('summary_channels_count', '{{count}} channels', {
                count: scopeChannels.length,
              })}
            </span>
          )}
        </span>
      ) : (
        <span>{t('summary_posts_you_pick', 'posts you pick')}</span>
      )}
      <span aria-hidden="true">→</span>
      {!!automation.reply.length && (
        <span className="text-newTextColor">
          {t('summary_public_reply', 'public reply')}
        </span>
      )}
      {!!automation.reply.length && !!automation.dm.length && <span>+</span>}
      {!!automation.dm.length && (
        <span className="text-newTextColor">
          {t('summary_private_message', 'private message')}
        </span>
      )}
    </div>
  );
};
