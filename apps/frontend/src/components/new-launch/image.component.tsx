'use client';

import { FC, useCallback } from 'react';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { MediaBox } from '@gitroom/frontend/components/media/media.component';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { InsertMediaIcon } from '@gitroom/frontend/components/ui/icons';

export const ImageComponent: FC<{
  editor: any;
}> = ({ editor }) => {
  const modals = useModals();
  const t = useT();

  const insertImage = useCallback(() => {
    modals.openModal({
      title: t('media_library', 'Media Library'),
      askClose: false,
      closeOnEscape: true,
      fullScreen: true,
      size: 'calc(100% - 80px)',
      height: 'calc(100% - 80px)',
      children: (close) => (
        <MediaBox
          type="image"
          setMedia={(media) => {
            for (const item of media) {
              editor?.chain()?.focus()?.setImage({ src: item.path })?.run();
            }
            close();
          }}
          closeModal={close}
        />
      ),
    });
  }, [editor, modals, t]);

  return (
    <div
      data-tooltip-id="tooltip"
      data-tooltip-content={t('insert_image', 'Insert Image')}
      onClick={insertImage}
      className="select-none cursor-pointer rounded-[6px] w-[30px] h-[30px] bg-newColColor flex justify-center items-center"
    >
      <InsertMediaIcon size={16} />
    </div>
  );
};
