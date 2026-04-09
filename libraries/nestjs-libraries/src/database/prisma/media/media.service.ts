import { HttpException, Injectable } from '@nestjs/common';
import { MediaRepository } from '@gitroom/nestjs-libraries/database/prisma/media/media.repository';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { Organization } from '@prisma/client';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';
import { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';
import {
  SLIDESHOW_ORIENTATION_SIZES,
  SlideshowDto,
  SlideshowTextPosition,
  SlideshowTextStyle,
} from '@gitroom/nestjs-libraries/dtos/media/slideshow.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import sharp from 'sharp';
import { Readable } from 'stream';
import axios from 'axios';

const SLIDESHOW_FONT_FAMILY = 'Plus Jakarta Sans';
const SLIDESHOW_FONT_PATH = '/fonts/PlusJakartaSans-ExtraBold.ttf';

let slideshowFontCache: Promise<string | null> | null = null;
const loadSlideshowFont = (): Promise<string | null> => {
  if (slideshowFontCache) {
    return slideshowFontCache;
  }

  slideshowFontCache = (async () => {
    try {
      const url = `${process.env.FRONTEND_URL}${SLIDESHOW_FONT_PATH}`;
      const response = await axios.get(url, { responseType: 'arraybuffer' });
      return Buffer.from(response.data).toString('base64');
    } catch (err) {
      console.error('Failed to load slideshow font from frontend:', err);
      return null;
    }
  })();

  return slideshowFontCache;
};

@Injectable()
export class MediaService {
  private storage = UploadFactory.createStorage();

  constructor(
    private _mediaRepository: MediaRepository,
    private _openAi: OpenaiService,
    private _subscriptionService: SubscriptionService,
    private _videoManager: VideoManager
  ) {}

  async deleteMedia(org: string, id: string) {
    return this._mediaRepository.deleteMedia(org, id);
  }

  getMediaById(id: string) {
    return this._mediaRepository.getMediaById(id);
  }

  async generateImage(
    prompt: string,
    org: Organization,
    generatePromptFirst?: boolean
  ) {
    const generating = await this._subscriptionService.useCredit(
      org,
      'ai_images',
      async () => {
        if (generatePromptFirst) {
          prompt = await this._openAi.generatePromptForPicture(prompt);
          console.log('Prompt:', prompt);
        }
        return this._openAi.generateImage(prompt, !!generatePromptFirst);
      }
    );

    return generating;
  }

  saveFile(org: string, fileName: string, filePath: string, originalName?: string) {
    return this._mediaRepository.saveFile(org, fileName, filePath, originalName);
  }

  getMedia(org: string, page: number) {
    return this._mediaRepository.getMedia(org, page);
  }

  saveMediaInformation(org: string, data: SaveMediaInformationDto) {
    return this._mediaRepository.saveMediaInformation(org, data);
  }

  getVideoOptions() {
    return this._videoManager.getAllVideos();
  }

  async generateVideoAllowed(org: Organization, type: string) {
    const video = this._videoManager.getVideoByName(type);
    if (!video) {
      throw new Error(`Video type ${type} not found`);
    }

    if (!video.trial && org.isTrailing) {
      throw new HttpException('This video is not available in trial mode', 406);
    }

    return true;
  }

  async generateVideo(org: Organization, body: VideoDto) {
    const totalCredits = await this._subscriptionService.checkCredits(
      org,
      'ai_videos'
    );

    if (totalCredits.credits <= 0) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.VIDEOS_PER_MONTH,
      });
    }

    const video = this._videoManager.getVideoByName(body.type);
    if (!video) {
      throw new Error(`Video type ${body.type} not found`);
    }

    if (!video.trial && org.isTrailing) {
      throw new HttpException('This video is not available in trial mode', 406);
    }

    console.log(body.customParams);
    await video.instance.processAndValidate(body.customParams);
    console.log('no err');

    return await this._subscriptionService.useCredit(
      org,
      'ai_videos',
      async () => {
        const loadedData = await video.instance.process(
          body.output,
          body.customParams
        );

        const file = await this.storage.uploadSimple(loadedData);
        return this.saveFile(org.id, file.split('/').pop(), file);
      }
    );
  }

  async generateSlideshow(org: Organization, body: SlideshowDto) {
    // When consistent character is enabled, we also charge 1 credit for the
    // upfront reference-character image used by every subsequent slide.
    const requiredCredits = body.consistentCharacter
      ? body.numSlides + 1
      : body.numSlides;

    const totalCredits = await this._subscriptionService.checkCredits(
      org,
      'ai_images'
    );

    if (totalCredits.credits < requiredCredits) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.AI,
      });
    }

    const orientationSize = SLIDESHOW_ORIENTATION_SIZES[body.orientation];

    let characterDescription: string | null = null;
    let referenceImage: Buffer | null = null;

    if (body.consistentCharacter) {
      characterDescription = await this._openAi.generateCharacterDescription(
        body.prompt
      );

      if (!characterDescription) {
        throw new HttpException(
          { msg: 'Failed to design a consistent character for the slideshow' },
          500
        );
      }

      referenceImage = await this._subscriptionService.useCredit(
        org,
        'ai_images',
        async () =>
          this._openAi.generateSlideshowImage(
            `Full-body character reference sheet, neutral plain background, no text. ${characterDescription}`,
            orientationSize.openai
          )
      );
    }

    const story = await this._openAi.generateSlideshowStory(
      body.prompt,
      body.numSlides
    );

    if (!story.length) {
      throw new HttpException(
        { msg: 'Failed to break the prompt into a slideshow story' },
        500
      );
    }

    const slides: Array<{
      media: any;
      text: string;
      imagePrompt: string;
    }> = [];

    for (const slide of story) {
      const slideImagePrompt =
        body.consistentCharacter && characterDescription
          ? `Keep the exact same main character as in the reference image (same face, hair, outfit, art style: ${characterDescription}). Scene: ${slide.imagePrompt}. Do not render any text on the image.`
          : slide.imagePrompt;

      const saved = await this._subscriptionService.useCredit(
        org,
        'ai_images',
        async () => {
          const imageBuffer =
            body.consistentCharacter && referenceImage
              ? await this._openAi.generateSlideshowImageFromReference(
                  slideImagePrompt,
                  referenceImage,
                  orientationSize.openai
                )
              : await this._openAi.generateSlideshowImage(
                  slideImagePrompt,
                  orientationSize.openai
                );

          const withText = await this.applyTextOverlay(
            imageBuffer,
            slide.text,
            body.textPosition,
            body.textStyle
          );

          const file = await this.storage.uploadFile({
            buffer: withText,
            mimetype: 'image/png',
            size: withText.length,
            path: '',
            fieldname: '',
            destination: '',
            stream: new Readable(),
            filename: '',
            originalname: `slideshow-${Date.now()}.png`,
            encoding: '',
          });

          return this.saveFile(org.id, file.originalname, file.path);
        }
      );

      slides.push({
        media: saved,
        text: slide.text,
        imagePrompt: slideImagePrompt,
      });
    }

    return {
      slides,
      character: characterDescription,
    };
  }

  private async applyTextOverlay(
    imageBuffer: Buffer,
    text: string,
    position: SlideshowTextPosition,
    style: SlideshowTextStyle
  ): Promise<Buffer> {
    const meta = await sharp(imageBuffer).metadata();
    const width = meta.width || 1024;
    const height = meta.height || 1024;

    const fontBase64 = await loadSlideshowFont();
    const svg = this.buildOverlaySvg(
      width,
      height,
      text,
      position,
      style,
      fontBase64
    );

    return sharp(imageBuffer)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png()
      .toBuffer();
  }

  private buildOverlaySvg(
    width: number,
    height: number,
    rawText: string,
    position: SlideshowTextPosition,
    style: SlideshowTextStyle,
    fontBase64: string | null
  ): string {
    const text = rawText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // Word-wrap the text to roughly fit the image width.
    const fontSize = Math.round(width / 18);
    const charsPerLine = Math.max(12, Math.floor(width / (fontSize * 0.55)));
    const lines = this.wrapText(text, charsPerLine);
    const lineHeight = Math.round(fontSize * 1.2);
    const blockHeight = lines.length * lineHeight;

    // Anchor + coordinates based on position.
    const padding = Math.round(width * 0.05);
    let x = width / 2;
    let yStart = padding + fontSize;
    let textAnchor: 'start' | 'middle' | 'end' = 'middle';

    switch (position) {
      case 'top':
        x = width / 2;
        yStart = padding + fontSize;
        textAnchor = 'middle';
        break;
      case 'bottom':
        x = width / 2;
        yStart = height - padding - blockHeight + fontSize;
        textAnchor = 'middle';
        break;
      case 'center':
        x = width / 2;
        yStart = height / 2 - blockHeight / 2 + fontSize;
        textAnchor = 'middle';
        break;
      case 'top-left':
        x = padding;
        yStart = padding + fontSize;
        textAnchor = 'start';
        break;
      case 'top-right':
        x = width - padding;
        yStart = padding + fontSize;
        textAnchor = 'end';
        break;
      case 'bottom-left':
        x = padding;
        yStart = height - padding - blockHeight + fontSize;
        textAnchor = 'start';
        break;
      case 'bottom-right':
        x = width - padding;
        yStart = height - padding - blockHeight + fontSize;
        textAnchor = 'end';
        break;
    }

    const styleAttrs = this.styleAttributes(style, fontSize);

    const tspans = lines
      .map(
        (line, idx) =>
          `<tspan x="${x}" dy="${idx === 0 ? 0 : lineHeight}">${line}</tspan>`
      )
      .join('');

    const fontFaceStyle = fontBase64
      ? `<style>
      @font-face {
        font-family: '${SLIDESHOW_FONT_FAMILY}';
        src: url('data:font/ttf;base64,${fontBase64}') format('truetype');
        font-weight: 400 900;
        font-style: normal;
      }
    </style>`
      : '';

    return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    ${fontFaceStyle}
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="${Math.max(
        2,
        Math.round(fontSize / 12)
      )}" stdDeviation="${Math.max(
      2,
      Math.round(fontSize / 10)
    )}" flood-color="#000" flood-opacity="0.85"/>
    </filter>
    <filter id="neon" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="${Math.max(
        2,
        Math.round(fontSize / 8)
      )}" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <text x="${x}" y="${yStart}" text-anchor="${textAnchor}" ${styleAttrs}>${tspans}</text>
</svg>`;
  }

  private styleAttributes(style: SlideshowTextStyle, fontSize: number): string {
    const baseFont = `font-family="'${SLIDESHOW_FONT_FAMILY}', 'Plus Jakarta Sans', Roboto, system-ui, sans-serif" font-size="${fontSize}"`;
    switch (style) {
      case 'bold':
        return `${baseFont} font-weight="900" fill="#ffffff" stroke="#000000" stroke-width="${Math.max(
          2,
          Math.round(fontSize / 18)
        )}"`;
      case 'outlined':
        return `${baseFont} font-weight="700" fill="#ffffff" stroke="#000000" stroke-width="${Math.max(
          3,
          Math.round(fontSize / 10)
        )}" paint-order="stroke"`;
      case 'shadow':
        return `${baseFont} font-weight="700" fill="#ffffff" filter="url(#shadow)"`;
      case 'neon':
        return `${baseFont} font-weight="800" fill="#00ffe1" stroke="#ff00d4" stroke-width="${Math.max(
          1,
          Math.round(fontSize / 24)
        )}" filter="url(#neon)"`;
      case 'subtitle':
        return `${baseFont} font-weight="600" fill="#ffff00" stroke="#000000" stroke-width="${Math.max(
          2,
          Math.round(fontSize / 16)
        )}" paint-order="stroke"`;
      case 'classic':
      default:
        return `${baseFont} font-weight="700" fill="#ffffff" stroke="#000000" stroke-width="${Math.max(
          1,
          Math.round(fontSize / 24)
        )}"`;
    }
  }

  private wrapText(text: string, charsPerLine: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      if (!current.length) {
        current = word;
      } else if ((current + ' ' + word).length <= charsPerLine) {
        current += ' ' + word;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current.length) {
      lines.push(current);
    }
    return lines;
  }

  async videoFunction(identifier: string, functionName: string, body: any) {
    const video = this._videoManager.getVideoByName(identifier);
    if (!video) {
      throw new Error(`Video with identifier ${identifier} not found`);
    }

    // @ts-ignore
    const functionToCall = video.instance[functionName];
    if (
      typeof functionToCall !== 'function' ||
      this._videoManager.checkAvailableVideoFunction(functionToCall)
    ) {
      throw new HttpException(
        `Function ${functionName} not found on video instance`,
        400
      );
    }

    return functionToCall(body);
  }
}
