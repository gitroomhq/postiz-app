import { createHash, randomBytes } from 'crypto';
import {
  AuthTokenDetails,
  MediaContent,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { timer } from '@gitroom/helpers/utils/timer';
import {
  BadBody,
  SocialAbstract,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';
import { WhopDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/whop.dto';
import { Integration } from '@prisma/client';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';

export class WhopProvider extends SocialAbstract implements SocialProvider {
  override maxConcurrentJob = 3; // Whop limits are per token
  identifier = 'whop';
  name = 'Whop';
  isBetweenSteps = false;
  scopes = ['openid', 'profile', 'email', 'forum:post:create', 'forum:read', 'company:basic:read'];
  refreshCron = false;
  editor = 'markdown' as const;
  dto = WhopDto;
  toolTip = 'Schedule posts to forums';

  maxLength() {
    return 50000;
  }

  private generateCodeChallenge(codeVerifier: string): string {
    return createHash('sha256').update(codeVerifier).digest('base64url');
  }

  override handleErrors(
    body: string
  ):
    | { type: 'refresh-token' | 'bad-body'; value: string }
    | undefined {
    if (body.includes('invalid_grant')) {
      return {
        type: 'refresh-token' as const,
        value: 'Invalid token, please re-authenticate',
      };
    }

    if (body.includes('insufficient_scope')) {
      return {
        type: 'refresh-token' as const,
        value:
          'Insufficient permissions, please re-authenticate with required scopes',
      };
    }

    if (body.includes('invalid_request')) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid request parameters',
      };
    }

    if (body.includes('not_found')) {
      return {
        type: 'bad-body' as const,
        value: 'Forum or experience not found',
      };
    }

    return undefined;
  }

  async refreshToken(refreshToken: string): Promise<AuthTokenDetails> {
    const response = await (
      await fetch('https://api.whop.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: process.env.WHOP_CLIENT_ID,
        }),
      })
    ).json();

    const userInfo = await (
      await fetch('https://api.whop.com/oauth/userinfo', {
        headers: { Authorization: `Bearer ${response.access_token}` },
      })
    ).json();

    return {
      id: userInfo.sub,
      name: userInfo.name || userInfo.preferred_username || '',
      accessToken: response.access_token,
      refreshToken: response.refresh_token,
      expiresIn: response.expires_in || 3600,
      picture: userInfo.picture || '',
      username: userInfo.preferred_username || '',
    };
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = this.generateCodeChallenge(codeVerifier);
    const nonce = makeSecureId(16);

    return {
      url:
        'https://api.whop.com/oauth/authorize' +
        `?response_type=code` +
        `&client_id=${process.env.WHOP_CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(
          `${process.env.FRONTEND_URL}/integrations/social/whop`
        )}` +
        `&scope=${encodeURIComponent(this.scopes.join(' '))}` +
        `&state=${state}` +
        `&nonce=${nonce}` +
        `&code_challenge=${codeChallenge}` +
        `&code_challenge_method=S256`,
      codeVerifier,
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const redirectUri = `${process.env.FRONTEND_URL}/integrations/social/whop${
      params.refresh ? `?refresh=${params.refresh}` : ''
    }`;

    const tokenResponse = await (
      await fetch('https://api.whop.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          code: params.code,
          redirect_uri: redirectUri,
          client_id: process.env.WHOP_CLIENT_ID,
          code_verifier: params.codeVerifier,
        }),
      })
    ).json();

    if (tokenResponse.error) {
      return `Authentication failed: ${
        tokenResponse.error_description || tokenResponse.error
      }`;
    }

    const userInfo = await (
      await fetch('https://api.whop.com/oauth/userinfo', {
        headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
      })
    ).json();

    return {
      id: userInfo.sub,
      name: userInfo.name || userInfo.preferred_username || '',
      accessToken: tokenResponse.access_token,
      refreshToken: tokenResponse.refresh_token,
      expiresIn: tokenResponse.expires_in || 3600,
      picture: userInfo.picture || '',
      username: userInfo.preferred_username || '',
    };
  }

  @Tool({
    description: 'Companies',
    dataSchema: [],
    mcp: {
      title: 'List Companies',
      name: 'companiesList',
      description:
        'List the Whop companies of the user',
    },
  })
  async companies(accessToken: string, params: any, id: string) {
    try {
      const response = await fetch(
        'https://api.whop.com/api/v1/companies?first=50',
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      const { data } = await response.json();

      return (data || []).map((company: any) => ({
        id: company.id,
        name: company.title,
      }));
    } catch {
      return [];
    }
  }

  @Tool({
    description: 'Experiences',
    dataSchema: [],
    mcp: {
      title: 'List Forums',
      name: 'experiencesList',
      description:
        'List the forums (experiences) of a Whop company a post can be published to',
      dataSchema: [
        {
          key: 'id',
          type: 'string',
          description: 'The id of the company, from the companiesList tool',
        },
      ],
    },
  })
  async experiences(accessToken: string, params: any, id: string) {
    try {
      if (!params?.id) return [];

      const response = await fetch(
        `https://api.whop.com/api/v1/forums?company_id=${params.id}&first=50`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      const { data } = await response.json();

      return (data || []).map((forum: any) => ({
        id: forum.experience?.id || forum.id,
        name: forum.experience?.name || forum.id,
      }));
    } catch {
      return [];
    }
  }

  private async uploadMediaToWhop(
    media: MediaContent[],
    accessToken: string
  ): Promise<{ id: string }[]> {
    if (!media || media.length === 0) return [];

    const attachments: { id: string }[] = [];

    for (const item of media) {
      // The size comes from a HEAD request; the PUT below streams the bytes
      // so the file is never buffered in memory (it used to stay resident
      // through the whole ~9 minute status poll).
      const headResponse = await fetch(item.path, {
        method: 'HEAD',
        // identity encoding so content-length matches the bytes the GET streams
        headers: { 'accept-encoding': 'identity' },
        // @ts-ignore - undici-only option; blocks SSRF to internal IPs
        dispatcher: getSsrfSafeDispatcher(),
      });
      const contentLength = Number(
        headResponse.headers.get('content-length') || 0
      );
      if (!headResponse.ok || !contentLength) {
        // A permanent condition - fail fast instead of letting Temporal retry
        throw new BadBody(
          this.identifier,
          '{}',
          '{}',
          'Could not determine the media size for upload'
        );
      }
      const fileName = item.path.split('/').pop() || 'file';

      const createFileResponse = await (
        await this.fetch(
          'https://api.whop.com/api/v1/files',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              filename: fileName,
            }),
          },
          'create file record'
        )
      ).json();

      if (createFileResponse.upload_url) {
        const fileResponse = await fetch(item.path, {
          headers: { 'accept-encoding': 'identity' },
          // @ts-ignore - undici-only option; blocks SSRF to internal IPs
          dispatcher: getSsrfSafeDispatcher(),
        });
        if (!fileResponse.ok || !fileResponse.body) {
          throw new Error(`Failed to fetch media: ${fileResponse.statusText}`);
        }
        const uploadResponse = await fetch(createFileResponse.upload_url, {
          method: 'PUT',
          headers: {
            // Whop's own upload_headers win if they ever include a length.
            'Content-Length': String(contentLength),
            ...(createFileResponse.upload_headers || {}),
          },
          body: fileResponse.body,
          // Required by undici when streaming a request body.
          duplex: 'half',
        } as any);
        // A rejected PUT leaves the file pending forever - fail fast instead
        // of burning the ~9 minute status poll below.
        if (!uploadResponse.ok) {
          throw new BadBody(
            this.identifier,
            await uploadResponse.text().catch(() => '{}'),
            '{}',
            'Failed to upload the media file'
          );
        }

        let uploadStatus = 'pending';
        let attempts = 0;
        const maxAttempts = 108; // ~9 minutes at 5s interval
        while (uploadStatus !== 'ready') {
          if (attempts++ >= maxAttempts) {
            throw new Error('File upload timed out');
          }

          const fileStatus = await (
            await this.fetch(
              `https://api.whop.com/api/v1/files/${createFileResponse.id}`,
              {
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                },
              },
              'check file status',
              0,
              true
            )
          ).json();
          uploadStatus = fileStatus.upload_status;
          if (uploadStatus === 'failed') {
            throw new Error('File upload failed');
          }
          if (uploadStatus !== 'ready') {
            await timer(5000);
          }
        }
      }

      attachments.push({ id: createFileResponse.id });
    }

    return attachments;
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails<WhopDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [post] = postDetails;

    const attachments = await this.uploadMediaToWhop(
      post.media || [],
      accessToken
    );

    const data = await (
      await this.fetch(
        'https://api.whop.com/api/v1/forum_posts',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            experience_id: post.settings.experience,
            content: post.message,
            ...(post.settings.title ? { title: post.settings.title } : {}),
            ...(attachments.length ? { attachments } : {}),
          }),
        },
        'create forum post'
      )
    ).json();

    return [
      {
        id: post.id,
        postId: data.id,
        releaseURL: `https://whop.com/experiences/${post.settings.experience}/${data.id}`,
        status: 'success',
      },
    ];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails<WhopDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [post] = postDetails;
    const replyToId = lastCommentId || postId;

    const attachments = await this.uploadMediaToWhop(
      post.media || [],
      accessToken
    );

    const data = await (
      await this.fetch(
        'https://api.whop.com/api/v1/forum_posts',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            experience_id: post.settings.experience,
            content: post.message,
            parent_id: replyToId,
            ...(attachments.length ? { attachments } : {}),
          }),
        },
        'create comment'
      )
    ).json();

    return [
      {
        id: post.id,
        postId: data.id,
        releaseURL: `https://whop.com/experiences/${post.settings.experience}/${postId}`,
        status: 'success',
      },
    ];
  }
}
