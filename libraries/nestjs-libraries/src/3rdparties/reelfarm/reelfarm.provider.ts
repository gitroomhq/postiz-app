import {
  ThirdParty,
  ThirdPartyAbstract,
} from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { timer } from '@gitroom/helpers/utils/timer';

const REELFARM_BASE_URL = 'https://reel.farm/api/v1';

@ThirdParty({
  identifier: 'reelfarm',
  title: 'ReelFarm',
  description:
    'ReelFarm creates and auto-publishes TikTok slideshows using AI.',
  position: 'media',
  fields: [],
})
export class ReelfarmProvider extends ThirdPartyAbstract<{
  additional_context: string;
  images?: string[];
}> {
  private async reelfarmFetch(
    apiKey: string,
    path: string,
    options?: RequestInit
  ) {
    return fetch(`${REELFARM_BASE_URL}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });
  }

  async checkConnection(
    apiKey: string
  ): Promise<false | { name: string; username: string; id: string }> {
    const res = await this.reelfarmFetch(apiKey, '/account');

    if (!res.ok) {
      return false;
    }

    const data = await res.json();

    return {
      name: data.name || data.email,
      username: data.email,
      id: data.user_id,
    };
  }

  async account(apiKey: string) {
    const res = await this.reelfarmFetch(apiKey, '/account');
    return res.json();
  }

  async sendData(
    apiKey: string,
    data: {
      additional_context: string;
      images?: string[];
    }
  ): Promise<string> {
    const body: any = {
      additional_context: data.additional_context,
    };
    if (data.images?.length) {
      body.images = data.images;
    }

    const generateRes = await this.reelfarmFetch(
      apiKey,
      '/slideshows/generate',
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    );

    if (!generateRes.ok) {
      const err = await generateRes.json().catch(() => ({}));
      throw new Error(
        err.error || `Slideshow generation failed (${generateRes.status})`
      );
    }

    const { slideshow_id } = await generateRes.json();

    // Poll for completion (typically 30-90s)
    let videoId: string | null = null;
    while (true) {
      const statusRes = await this.reelfarmFetch(
        apiKey,
        `/slideshows/${slideshow_id}/status`
      );
      const status = await statusRes.json();

      if (status.status === 'completed' && status.video_id) {
        videoId = status.video_id;
        break;
      } else if (status.status === 'failed') {
        throw new Error('Slideshow generation failed');
      }

      await timer(5000);
    }

    // Get the video URL
    const videoRes = await this.reelfarmFetch(apiKey, `/videos/${videoId}`);
    const video = await videoRes.json();

    if (video.video_url) {
      return video.video_url;
    }

    // Fallback to first slideshow image if no video URL
    if (video.slideshow_images?.length) {
      return video.slideshow_images[0].image_url || video.slideshow_images[0];
    }

    throw new Error('No video URL returned from ReelFarm');
  }
}
