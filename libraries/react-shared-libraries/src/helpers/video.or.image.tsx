import { FC } from 'react';
import { clsx } from 'clsx';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';


export const VideoOrImage: FC<{
  src: string;
  autoplay: boolean;
  isContain?: boolean;
  imageClassName?: string;
  videoClassName?: string;
  controls?: boolean;
}> = (props) => {
  const {
    src,
    autoplay,
    isContain,
    imageClassName,
    videoClassName,
    controls = true,
  } = props;
  if (hasExtension(src, 'mp4')) {
    return (
      <video
        src={src}
        autoPlay={autoplay}
        className={clsx('w-full h-full', videoClassName)}
        // browsers only autoplay muted videos; the controls turn the sound on
        muted={autoplay}
        loop={true}
        playsInline={true}
        controls={controls}
        preload="metadata"
      />
    );
  }
  return (
    <img
      className={clsx(
        isContain ? 'object-contain' : 'object-cover',
        'w-full h-full',
        imageClassName
      )}
      src={src}
    />
  );
};
