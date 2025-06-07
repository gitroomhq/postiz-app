import {
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import dayjs from 'dayjs';
import { SocialAbstract } from '@gitroom/nestjs-libraries/integrations/social.abstract';

export class SnapchatProvider extends SocialAbstract implements SocialProvider {
  identifier = 'snapchat';
  name = 'Snapchat';
  isBetweenSteps = false;
  scopes = ['snapchat-profile-api'];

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
    const state = makeId(6);

    return {
      url: `https://accounts.snapchat.com/login/oauth2/authorize?response_type=code&client_id=${
        process.env.SNAPCHAT_CLIENT_ID
      }&redirect_uri=${encodeURIComponent(
        `${
          process?.env?.FRONTEND_URL?.indexOf('https') === -1
            ? 'https://redirectmeto.com/'
            : ''
        }${process?.env?.FRONTEND_URL}/integrations/social/snapchat`
      )}&scope=snapchat-profile-api&state=${state}`,
      codeVerifier: makeId(10),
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

    const prms = new URLSearchParams();
    for (const [key, value] of formData.entries()) {
      // @ts-ignore
      prms.append(key, value);
    }

    const { access_token, refresh_token, expires_in, scope } = await (
      await this.fetch(
        `https://accounts.snapchat.com/login/oauth2/access_token?${prms.toString()}`,
        {
          method: 'POST',
        }
      )
    ).json();

    console.log(access_token, refresh_token, expires_in, scope);

    const data = await (
      await fetch(
        'https://businessapi.snapchat.com/v1/public_profiles/my_profile',
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${access_token}`,
          },
        }
      )
    ).text();

    console.log(data);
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
        'https://businessapi.snapchat.com/public/v1/public_profiles/my_profile',
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${access_token}`,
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

  async post(
    userId: string,
    accessToken: string,
    postDetails: PostDetails[]
  ): Promise<PostResponse[]> {
    return [];
  }
}
