import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { Integration } from '@prisma/client';
import dayjs from 'dayjs';

export class LineProvider extends SocialAbstract implements SocialProvider {
  override maxConcurrentJob = 3; // LINE has moderate API limits
  identifier = 'line';
  name = 'LINE';
  isBetweenSteps = false;
  isWeb3 = true; // Uses custom authentication flow (manual group ID entry)
  editor = 'normal' as const;
  scopes = [] as string[];

  maxLength() {
    return 5000; // LINE message limit
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    // LINE channel access tokens don't expire (long-lived tokens)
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
    // The code here is the group/room ID that the user provides manually
    const groupId = params.code;

    try {
      // Verify the group exists and bot has access by getting group summary
      const response = await fetch(
        `https://api.line.me/v2/bot/group/${groupId}/summary`,
        {
          headers: {
            Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
          },
        }
      );

      if (!response.ok) {
        // Try as a room instead of group
        const roomResponse = await fetch(
          `https://api.line.me/v2/bot/room/${groupId}/member/${groupId}`,
          {
            headers: {
              Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
            },
          }
        );

        if (!roomResponse.ok) {
          return 'Unable to access LINE group/room. Please ensure the bot is added to the group and the Group ID is correct.';
        }

        // For rooms, we don't have a name, so use a generic one
        return {
          id: groupId,
          name: `LINE Room`,
          accessToken: groupId,
          refreshToken: '',
          expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
          picture: '',
          username: groupId,
        };
      }

      const data = await response.json();

      return {
        id: groupId,
        name: data.groupName || 'LINE Group',
        accessToken: groupId,
        refreshToken: '',
        expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
        picture: data.pictureUrl || '',
        username: groupId,
      };
    } catch (error) {
      console.error('LINE authentication error:', error);
      return 'Failed to connect to LINE. Please check your configuration.';
    }
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const results: PostResponse[] = [];
    const targetId = accessToken; // The group/room ID is stored as access token

    for (const post of postDetails) {
      try {
        const messages: any[] = [];

        // Handle text message
        if (post.message) {
          messages.push({
            type: 'text',
            text: post.message,
          });
        }

        // Handle media
        if (post.media && post.media.length > 0) {
          for (const media of post.media) {
            if (media.type === 'image') {
              messages.push({
                type: 'image',
                originalContentUrl: media.path,
                previewImageUrl: media.thumbnail || media.path,
              });
            } else if (media.type === 'video') {
              messages.push({
                type: 'video',
                originalContentUrl: media.path,
                previewImageUrl:
                  media.thumbnail ||
                  'https://via.placeholder.com/240x240?text=Video',
              });
            }
          }
        }

        // Send messages in batches of 5 (LINE limit)
        const batches = this.chunkArray(messages, 5);

        for (const batch of batches) {
          const response = await fetch(
            'https://api.line.me/v2/bot/message/push',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
                'X-Line-Retry-Key': makeId(32), // Prevent duplicate sends
              },
              body: JSON.stringify({
                to: targetId,
                messages: batch,
              }),
            }
          );

          if (!response.ok) {
            const errorText = await response.text();
            console.error('LINE post error:', errorText);
            throw new Error(`Failed to post to LINE: ${errorText}`);
          }
        }

        results.push({
          id: post.id,
          postId: `line-${Date.now()}-${makeId(8)}`,
          releaseURL: `https://line.me/R/`, // LINE doesn't provide direct message URLs
          status: 'completed',
        });
      } catch (error) {
        console.error('Error posting to LINE:', error);
        results.push({
          id: post.id,
          postId: '',
          releaseURL: '',
          status: 'failed',
        });
      }
    }

    return results;
  }

  private chunkArray<T>(array: T[], size: number): T[][] {
    const result: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      result.push(array.slice(i, i + size));
    }
    return result;
  }
}
