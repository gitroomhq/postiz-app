import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import dayjs from 'dayjs';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { Integration } from '@prisma/client';
import { LineDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/line.dto';

export class LineProvider extends SocialAbstract implements SocialProvider {
  identifier = 'line';
  name = 'LINE';
  isBetweenSteps = false;
  isWeb3 = true; // Token-based auth like Telegram
  scopes = [] as string[];
  override maxConcurrentJob = 3;
  editor = 'normal' as const;
  dto = LineDto;

  maxLength() {
    return 5000; // LINE text message character limit
  }

  async refreshToken(refresh_token: string): Promise<AuthTokenDetails> {
    return {
      refreshToken: '',
      expiresIn: 0,
      accessToken: '',
      id: '',
      name: '',
      picture: '',
      username: '',
    };
  }

  async generateAuthUrl() {
    const state = makeId(17);
    return {
      url: state,
      codeVerifier: makeId(10),
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    // params.code contains the channel access token provided by user
    const channelAccessToken = params.code;

    // Verify the token by getting bot info
    const botInfo = await this.getBotInfo(channelAccessToken);

    if (!botInfo || botInfo.error) {
      throw new Error(
        botInfo?.error?.message || 'Invalid channel access token'
      );
    }

    return {
      id: botInfo.userId,
      name: botInfo.displayName || botInfo.basicId || 'LINE Channel',
      accessToken: channelAccessToken,
      refreshToken: '',
      expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
      picture: botInfo.pictureUrl || '',
      username: botInfo.basicId || '',
    };
  }

  private async getBotInfo(
    accessToken: string
  ): Promise<{
    userId?: string;
    basicId?: string;
    displayName?: string;
    pictureUrl?: string;
    error?: { message: string };
  }> {
    try {
      const response = await fetch('https://api.line.me/v2/bot/info', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return await response.json();
    } catch (error) {
      return { error: { message: 'Failed to get bot info' } };
    }
  }

  private async sendBroadcastMessage(
    accessToken: string,
    messages: Array<{
      type: string;
      text?: string;
      originalContentUrl?: string;
      previewImageUrl?: string;
    }>
  ): Promise<{ success: boolean; messageId?: string }> {
    const response = await this.fetch(
      'https://api.line.me/v2/bot/message/broadcast',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages,
        }),
      }
    );

    // LINE broadcast returns 200 with empty body on success
    // or returns request ID in header
    const requestId = response.headers.get('x-line-request-id');
    return {
      success: response.status === 200,
      messageId: requestId || makeId(10),
    };
  }

  private buildMessages(
    postDetails: PostDetails
  ): Array<{
    type: string;
    text?: string;
    originalContentUrl?: string;
    previewImageUrl?: string;
  }> {
    const messages: Array<{
      type: string;
      text?: string;
      originalContentUrl?: string;
      previewImageUrl?: string;
    }> = [];

    // Add text message if there's content
    if (postDetails.message) {
      messages.push({
        type: 'text',
        text: postDetails.message.substring(0, 5000),
      });
    }

    // Add media messages (up to 4 more since LINE allows 5 messages per request)
    const mediaToSend = (postDetails.media || []).slice(0, 4);
    for (const media of mediaToSend) {
      const isVideo =
        media.path.includes('.mp4') || media.path.includes('.mov');

      if (isVideo) {
        messages.push({
          type: 'video',
          originalContentUrl: media.path,
          previewImageUrl: media.path, // Ideally should be a thumbnail
        });
      } else {
        messages.push({
          type: 'image',
          originalContentUrl: media.path,
          previewImageUrl: media.path,
        });
      }
    }

    return messages;
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const messages = this.buildMessages(firstPost);

    if (messages.length === 0) {
      return [
        {
          id: firstPost.id,
          postId: makeId(10),
          releaseURL: '',
          status: 'error',
        },
      ];
    }

    const result = await this.sendBroadcastMessage(accessToken, messages);

    return [
      {
        id: firstPost.id,
        postId: result.messageId || makeId(10),
        releaseURL: '', // LINE broadcasts don't have a public URL
        status: result.success ? 'posted' : 'error',
      },
    ];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    // LINE doesn't support threaded replies for broadcasts
    // Just send as a new broadcast message
    const [commentPost] = postDetails;
    const messages = this.buildMessages(commentPost);

    if (messages.length === 0) {
      return [
        {
          id: commentPost.id,
          postId: makeId(10),
          releaseURL: '',
          status: 'error',
        },
      ];
    }

    const result = await this.sendBroadcastMessage(accessToken, messages);

    return [
      {
        id: commentPost.id,
        postId: result.messageId || makeId(10),
        releaseURL: '',
        status: result.success ? 'posted' : 'error',
      },
    ];
  }
}
