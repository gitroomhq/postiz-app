import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import dayjs from 'dayjs';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { randomBytes, createHash } from 'crypto';

export class SnapchatProvider extends SocialAbstract implements SocialProvider {
  identifier = 'snapchat';
  name = 'Snapchat';
  isBetweenSteps = false;
  maxLength = () => 63206;
  editor = 'normal' as const;
  scopes = [
    'snapchat-profile-api',
    // 'https://auth.snapchat.com/oauth2/api/user.display_name',
    // 'https://auth.snapchat.com/oauth2/api/user.bitmoji.avatar',
  ];

  async refreshToken(refresh: string): Promise<AuthTokenDetails> {
    const formData = new FormData();
    formData.append('refresh_token', refresh);
    formData.append('client_id', process.env.SNAPCHAT_CLIENT_ID!);
    formData.append('grant_type', 'refresh_token');
    formData.append('client_secret', process.env.SNAPCHAT_CLIENT_SECRET!);

    const { access_token, refresh_token, expires_in } = await (
      await this.fetch(
        'https://accounts.snapchat.com/login/oauth2/access_token',
        {
          method: 'POST',
          body: formData,
        }
      )
    ).json();

    const {
      public_profiles: {
        public_profile: {
          id,
          display_name,
          logo_urls: { original_logo_url },
          snap_user_name,
        },
      },
    } = await (
      await this.fetch(
        'https://businessapi.snapchat.com/v1/public_profiles/my_profile',
        {
          method: 'GET',
          headers: {
            Authorization: access_token,
          },
        }
      )
    ).json();

    return {
      id: id,
      name: display_name,
      accessToken: access_token,
      refreshToken: refresh_token,
      expiresIn: dayjs().add(expires_in, 'seconds').unix() - dayjs().unix(),
      picture: original_logo_url,
      username: snap_user_name,
    };
  }

  async generateAuthUrl() {
    const state = randomBytes(32)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

    // PKCE: Generate code verifier (43-128 characters)
    const codeVerifier = randomBytes(32)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

    // PKCE: Generate code challenge (SHA256 hash of verifier, base64url encoded)
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

    return {
      url: `https://accounts.snapchat.com/accounts/oauth2/auth?response_type=code&client_id=${
        process.env.SNAPCHAT_CLIENT_ID
      }&redirect_uri=${encodeURIComponent(
        `${
          process?.env?.FRONTEND_URL?.indexOf('https') === -1
            ? 'https://redirectmeto.com/'
            : ''
        }${process?.env?.FRONTEND_URL}/integrations/social/snapchat`
      )}&scope=${encodeURIComponent(this.scopes.join(' '))}&state=${state}&code_challenge=${codeChallenge}&code_challenge_method=S256`,
      codeVerifier,
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const formData = new FormData();
    formData.append('client_id', process.env.SNAPCHAT_CLIENT_ID!);
    formData.append('grant_type', 'authorization_code');
    formData.append('client_secret', process.env.SNAPCHAT_CLIENT_SECRET!);
    formData.append('code', params.code);
    formData.append(
      'redirect_uri',
      `${
        process?.env.FRONTEND_URL?.indexOf('https') == -1
          ? `https://redirectmeto.com/${process?.env.FRONTEND_URL}`
          : `${process?.env.FRONTEND_URL}`
      }/integrations/social/snapchat`
    );
    formData.append('code_verifier', params.codeVerifier);

    const prms = new URLSearchParams();
    for (const [key, value] of formData.entries()) {
      // @ts-ignore
      prms.append(key, value);
    }

    const { access_token, refresh_token, expires_in, scope, ...all } = await (
      await this.fetch(
        `https://accounts.snapchat.com/login/oauth2/access_token?${prms.toString()}`,
        {
          method: 'POST',
        }
      )
    ).json();

    console.log(access_token, refresh_token, expires_in, scope, all);

    const allIn = await (
      await fetch('https://kit.snapchat.com/v1/me', {
        method: 'POST',
        body: JSON.stringify({
          query: `
          query {
            me {
              displayName
              bitmoji {
                avatar
              }
              externalId
            }
          }
        `,
        }),
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      })
    ).json();

    console.log(all);

    return {
      id: '',
      name: '',
      accessToken: access_token,
      refreshToken: refresh_token,
      expiresIn: dayjs().add(expires_in, 'seconds').unix() - dayjs().unix(),
      picture: '',
      username: '',
    };
  }

  async post(
    userId: string,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    return [];
  }
}
