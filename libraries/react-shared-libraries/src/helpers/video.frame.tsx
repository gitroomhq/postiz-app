'use client';

import { FC } from 'react';
import { clsx } from 'clsx';

export const VideoFrame: FC<{
  url: string;
  autoplay?: boolean;
  // a full player with sound and controls, instead of a still frame
  controls?: boolean;
  className?: string;
}> = (props) => {
  const { url, controls, className } = props;
  if (controls) {
    return (
      <video
        className={clsx(
          'w-full h-full max-h-[80vh] object-contain rounded-[4px] bg-black',
          className
        )}
        src={url}
        controls={true}
        playsInline={true}
        preload="metadata"
        autoPlay={!!props?.autoplay}
      />
    );
  }
  return (
    <video
      className={clsx('w-full h-full object-cover rounded-[4px]', className)}
      src={url + '#t=0.1'}
      preload="metadata"
      muted={true}
      autoPlay={!!props?.autoplay}
    />
  );
};
