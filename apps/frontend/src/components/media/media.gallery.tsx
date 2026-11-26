'use client';

import React, { FC, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  PlayIcon,
} from '@gitroom/frontend/components/ui/icons';
import {
  MediaRow,
  mediaKind,
} from '@gitroom/frontend/components/media/media.table';

// the expanded media, with the others of the page as thumbnails below it:
// arrows (on screen or on the keyboard) move between them, Escape closes
export const MediaGallery: FC<{
  items: MediaRow[];
  index: number;
  setIndex: (index: number) => void;
  onClose: () => void;
}> = ({ items, index, setIndex, onClose }) => {
  const t = useT();
  const mediaDirectory = useMediaDirectory();
  const stripRef = useRef<HTMLDivElement>(null);
  const current = items[index];

  const go = useCallback(
    (step: number) => {
      if (!items.length) {
        return;
      }
      setIndex((index + step + items.length) % items.length);
    },
    [index, items.length, setIndex]
  );

  useEffect(() => {
    // captured first, so the modal under the gallery doesn't react to it
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        go(1);
      } else if (e.key === 'ArrowLeft') {
        go(-1);
      } else if (e.key === 'Escape') {
        onClose();
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, onClose]);

  useEffect(() => {
    stripRef.current
      ?.querySelector(`[data-index="${index}"]`)
      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [index]);

  if (!current || typeof document === 'undefined') {
    return null;
  }

  const src = mediaDirectory.set(current.path);
  const kind = mediaKind(current);

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-[#0b0b0b] flex flex-col text-white select-none"
      onClick={onClose}
    >
      <div
        className="flex items-center gap-[12px] px-[20px] py-[14px] text-[14px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-1 min-w-0 flex items-center gap-[10px]">
          <span className="truncate font-[600]">
            {current.originalName || current.name}
          </span>
          <span className="text-white/50 whitespace-nowrap">
            {fromUtc(current.createdAt).format('D MMM YYYY, HH:mm')}
          </span>
        </div>
        <span className="text-white/60 whitespace-nowrap">
          {index + 1} / {items.length}
        </span>
        <div
          onClick={onClose}
          title={t('close', 'Close')}
          className="cursor-pointer w-[34px] h-[34px] rounded-full hover:bg-white/10 flex items-center justify-center"
        >
          <CloseIcon />
        </div>
      </div>

      <div className="flex-1 min-h-0 relative flex items-center justify-center px-[70px] mobile:px-[10px]">
        <div
          className="max-w-full max-h-full flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          {kind === 'video' ? (
            <VideoFrame
              key={current.id}
              url={src}
              autoplay={true}
              controls={true}
              className="max-h-[calc(100vh-200px)] w-auto"
            />
          ) : (
            <img
              key={current.id}
              src={src}
              alt={current.alt || current.originalName || current.name}
              className="max-w-full max-h-[calc(100vh-200px)] object-contain rounded-[4px]"
            />
          )}
        </div>
        {items.length > 1 && (
          <>
            <div
              onClick={(e) => {
                e.stopPropagation();
                go(-1);
              }}
              title={t('previous', 'Previous')}
              className="absolute start-[16px] top-1/2 -translate-y-1/2 w-[44px] h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer mobile:start-[4px]"
            >
              <ChevronLeftIcon />
            </div>
            <div
              onClick={(e) => {
                e.stopPropagation();
                go(1);
              }}
              title={t('next', 'Next')}
              className="absolute end-[16px] top-1/2 -translate-y-1/2 w-[44px] h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer mobile:end-[4px]"
            >
              <ChevronRightIcon />
            </div>
          </>
        )}
      </div>

      <div
        ref={stripRef}
        onClick={(e) => e.stopPropagation()}
        className="px-[20px] py-[14px] overflow-x-auto scrollbar-none"
      >
        <div className="flex gap-[8px] w-max mx-auto">
        {items.map((item, i) => (
          <div
            key={item.id}
            data-index={i}
            onClick={() => setIndex(i)}
            title={item.originalName || item.name}
            className={clsx(
              'relative shrink-0 w-[64px] h-[64px] rounded-[6px] overflow-hidden cursor-pointer border-[2px] transition-all',
              i === index
                ? 'border-[#612BD3] opacity-100'
                : 'border-transparent opacity-50 hover:opacity-90'
            )}
          >
            {mediaKind(item) === 'video' ? (
              <>
                <VideoFrame url={mediaDirectory.set(item.path)} />
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-[20px] h-[20px] rounded-full bg-black/70 flex items-center justify-center">
                    <PlayIcon size={10} />
                  </div>
                </div>
              </>
            ) : (
              <img
                src={item.thumbnail || mediaDirectory.set(item.path)}
                className="w-full h-full object-cover"
                alt={item.originalName || item.name}
                loading="lazy"
              />
            )}
          </div>
        ))}
        </div>
      </div>
    </div>,
    document.body
  );
};
