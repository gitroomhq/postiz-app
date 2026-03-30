import {
  ThirdParty,
  ThirdPartyAbstract,
} from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { timer } from '@gitroom/helpers/utils/timer';

const REELFARM_BASE_URL = 'https://reel.farm/api/v1';

function extractImages(video: any): string[] {
  return (video.slideshow_images || [])
    .map((img: any) => (typeof img === 'string' ? img : img.image_url))
    .filter(Boolean);
}
const MAX_POLL_ATTEMPTS = 60; // 60 * 5s = 5 minutes max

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
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
    };
    if (options?.body) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(`${REELFARM_BASE_URL}${path}`, {
      ...options,
      headers: {
        ...headers,
        ...((options?.headers as Record<string, string>) || {}),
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

  private async findVideoByTime(
    apiKey: string,
    createdAfter: string
  ): Promise<string | null> {
    for (let attempt = 0; attempt < 12; attempt++) {
      await timer(5000);

      const res = await this.reelfarmFetch(
        apiKey,
        `/videos?created_after=${encodeURIComponent(createdAfter)}&status=completed&limit=1`
      );

      if (!res.ok) {
        continue;
      }

      const data = await res.json();
      if (data.videos?.length) {
        return data.videos[0].video_id;
      }
    }

    return null;
  }

  async sendData(
    apiKey: string,
    data: {
      additional_context: string;
      images?: string[];
    }
  ): Promise<string[]> {
    const body: any = {
      additional_context: data.additional_context,
    };
    if (data.images?.length) {
      body.images = data.images;
    }

    // Note the time before generation so we can find the video by created_after
    const createdAfter = new Date().toISOString();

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

    const generateData = await generateRes.json();
    const slideshowId = generateData.slideshow_id;

    if (!slideshowId) {
      throw new Error('No slideshow_id returned from ReelFarm');
    }

    // Poll slideshow status for video_id (typically 30-90s)
    let videoId: string | null = null;
    let slideshowCompleted = false;
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      await timer(5000);

      const statusRes = await this.reelfarmFetch(
        apiKey,
        `/slideshows/${slideshowId}/status`
      );

      if (!statusRes.ok) {
        continue;
      }

      const statusData = await statusRes.json();

      if (statusData.status === 'failed') {
        throw new Error('Slideshow generation failed');
      }

      if (statusData.video_id) {
        videoId = statusData.video_id;
        break;
      }

      if (statusData.status === 'completed') {
        slideshowCompleted = true;
        break;
      }
    }

    // Fallback: slideshow completed but no video_id in status response.
    // Search the videos list by creation time to find it.
    if (!videoId && slideshowCompleted) {
      videoId = await this.findVideoByTime(apiKey, createdAfter);
    }

    if (!videoId) {
      throw new Error(
        'Slideshow generation timed out — no video was produced'
      );
    }

    // Get the video details
    const videoRes = await this.reelfarmFetch(apiKey, `/videos/${videoId}`);

    if (!videoRes.ok) {
      throw new Error(`Failed to fetch video (${videoRes.status})`);
    }

    const video = await videoRes.json();

    const images = extractImages(video);

    if (!images.length) {
      throw new Error('No slideshow images returned from ReelFarm');
    }

    return images;
  }
}
