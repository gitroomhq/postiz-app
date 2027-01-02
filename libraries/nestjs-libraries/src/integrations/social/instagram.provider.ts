import {
  AnalyticsData,
  AuthTokenDetails,
  AutomationComment,
  AutomationEvent,
  AutomationWebhookRequest,
  PendingCheckResponse,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { timer } from '@gitroom/helpers/utils/timer';
import dayjs from 'dayjs';
import {
  BadBody,
  Disconnect,
  SocialAbstract,
  ValidityMedia,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { InstagramDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/instagram.dto';
import { Integration } from '@prisma/client';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import {
  FacebookProvider,
  META_GRAPH_API_VERSION,
} from '@gitroom/nestjs-libraries/integrations/social/facebook.provider';
import {
  AutomationAction,
  requestedScopes,
} from '@gitroom/nestjs-libraries/integrations/automation.decorator';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';
import { DashboardFunction } from '@gitroom/nestjs-libraries/integrations/dashboard.function.decorator';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';

@Rules(
  [
    "Instagram should have at least one attachment, if it's a story, it can have only one picture.",
    'If the content of the post (text, pictures or video) was made with AI, ask the user if they want to mark it as AI, and set made_with_ai to true only when they say yes.',
  ].join(' ')
)
export class InstagramProvider
  extends SocialAbstract
  implements SocialProvider
{
  identifier = 'instagram';
  name = 'Instagram\n(Facebook Business)';
  // one Instagram webhook callback per Meta app, for both logins
  automationWebhookGroup = 'instagram';
  isBetweenSteps = true;
  multiAdd = true;
  pageRequiredToPost = true;
  noRefreshBeforeCall = true;
  toolTip = 'Instagram must be business and connected to a Facebook page';
  scopes = [
    'instagram_basic',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
    'instagram_content_publish',
    'instagram_manage_comments',
    'instagram_manage_insights',
  ];
  // automations: page webhooks and private replies to comments
  optionalScopes = ['pages_manage_metadata', 'instagram_manage_messages'];
  override maxConcurrentJob = 400;
  editor = 'normal' as const;
  dto = InstagramDto;
  maxLength() {
    return 2200;
  }

  override async checkValidity(
    [firstPost]: Array<ValidityMedia[]>,
    settings: any
  ): Promise<string | true> {
    if (!firstPost?.length) {
      return 'Should have at least one media';
    }
    if (firstPost.length > 20) {
      return 'Instagram carousel only supports up to 20 media attachments';
    }
    if (this.assetBoolean(settings?.is_trial_reel)) {
      if ((firstPost?.length ?? 0) > 1) {
        return 'Trial Reels can only have one video';
      }
      const hasVideo = firstPost?.some(
        (f) => (f?.path?.indexOf?.('mp4') ?? -1) > -1
      );
      if (!hasVideo) {
        return 'Trial Reels must be a video';
      }
    }
    if (firstPost?.some((f) => (f?.alt?.length ?? 0) > 1000)) {
      return 'Instagram alt text can be up to 1000 characters';
    }
    if (settings?.audio?.id) {
      if (settings?.post_type === 'story') {
        return 'Audio can only be added to Reels, not to Stories';
      }
      if ((firstPost?.length ?? 0) > 1) {
        return 'Audio can only be added to a single video Reel';
      }
      const hasVideo = firstPost?.some(
        (f) => (f?.path?.indexOf?.('mp4') ?? -1) > -1
      );
      if (!hasVideo) {
        return 'Audio can only be added to a video Reel';
      }
    }
    return true;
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

  public override handleErrors(
    body: string,
    status: number
  ):
    | {
        type: 'refresh-token' | 'bad-body' | 'retry' | 'disconnect';
        value: string;
      }
    | undefined {
    if (body.indexOf('2207099') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Instagram does not accept an audio volume of 0, please raise the audio volume or remove the audio',
      };
    }

    if (body.indexOf('An unknown error occurred') > -1) {
      return {
        type: 'retry' as const,
        value: 'An unknown error occurred, please try again later',
      };
    }
    if (body.indexOf('2207081') > -1) {
      return {
        type: 'bad-body' as const,
        value: "This account doesn't support Trial Reels",
      };
    }
    if (body.indexOf('2207078') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Instagram Trial Reel publish limit reached for this account, please try again later or publish the post as a regular Reel',
      };
    }

    if (
      body.indexOf('REVOKED_ACCESS_TOKEN') > -1 ||
      body.indexOf('"error_subcode":33') > -1
    ) {
      return {
        type: 'refresh-token' as const,
        value:
          'Something is wrong with your connected user, please re-authenticate',
      };
    }

    if (
      body.toLowerCase().indexOf('the user is not an instagram business') > -1
    ) {
      return {
        type: 'refresh-token' as const,
        value:
          'Your Instagram account is not a business account, please convert it to a business account',
      };
    }

    if (body.toLowerCase().indexOf('session has been invalidated') > -1) {
      return {
        type: 'refresh-token' as const,
        value:
          'Your Instagram session has been invalidated, this can happen after a password change or a security check by Instagram, please reconnect your channel',
      };
    }

    if (body.indexOf('2207050') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Instagram user is restricted',
      };
    }

    // Media download/upload errors
    if (body.indexOf('2207003') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Timeout downloading media, please try again',
      };
    }

    if (body.indexOf('2207020') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Media expired, please upload again',
      };
    }

    if (body.indexOf('2207032') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Failed to create media, please try again',
      };
    }

    if (body.indexOf('2207053') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          "Instagram failed to upload the video. If it exceeds Instagram's limits (300MB, 1920px width, 25Mbps bitrate), export a smaller version and try again",
      };
    }

    if (body.indexOf('2207052') > -1) {
      return {
        type: 'retry' as const,
        value: 'Media fetch failed, please try again',
      };
    }

    if (body.indexOf('2207057') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid thumbnail offset for video',
      };
    }

    if (body.indexOf('2207026') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Unsupported video format',
      };
    }

    if (body.indexOf('2207023') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Unknown media type',
      };
    }

    if (body.indexOf('2207006') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Media not found, please upload again',
      };
    }

    if (body.indexOf('2207008') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Media builder expired, please try again',
      };
    }

    // Content validation errors
    if (body.indexOf('2207028') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Carousel validation failed',
      };
    }

    if (body.indexOf('2207010') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Caption is too long',
      };
    }

    // Product tagging errors
    if (body.indexOf('2207035') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Product tag positions not supported for videos',
      };
    }

    if (body.indexOf('2207036') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Product tag positions required for photos',
      };
    }

    if (body.indexOf('2207037') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Product tag validation failed',
      };
    }

    if (body.indexOf('2207040') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Too many product tags',
      };
    }

    // Image format/size errors
    if (body.indexOf('2207004') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Image is too large',
      };
    }

    if (body.indexOf('2207005') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Unsupported image format',
      };
    }

    if (body.indexOf('2207009') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Aspect ratio not supported, must be between 4:5 to 1.91:1',
      };
    }

    if (body.indexOf('Page request limit reached') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Page posting for today is limited, please try again tomorrow',
      };
    }

    if (body.indexOf('2207042') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'You have reached the maximum of 25 posts per day, allowed for your account',
      };
    }

    if (body.indexOf('(#200)') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Facebook rejected the post due to missing permissions. Make sure your Facebook account has full content access to the Page linked to this Instagram account, then reconnect the channel.',
      };
    }

    if (body.indexOf('Not enough permissions to post') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Not enough permissions to post',
      };
    }

    if (body.indexOf('36003') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Aspect ratio not supported, must be between 4:5 to 1.91:1',
      };
    }

    // Meta put the account behind a checkpoint: the token is still valid, so a
    // refresh cannot help and every post fails until the user logs in on
    // Instagram and re-connects the channel.
    if (
      body.indexOf('You cannot access the app till you log in to') > -1 ||
      body.indexOf('needs to complete a checkpoint') > -1 ||
      body.indexOf('Session key is malformed') > -1
    ) {
      return {
        type: 'disconnect' as const,
        value:
          'Instagram requires you to log in at instagram.com and follow its instructions before posting can resume. After that, please reconnect this channel.',
      };
    }

    if (body.indexOf('190,') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'The account is missing some permissions to perform this action, please re-add the account and allow all permissions',
      };
    }

    if (body.indexOf('36001') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid Instagram image resolution max: 1920x1080px',
      };
    }

    if (body.indexOf('2207051') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Instagram blocked your request',
      };
    }

    if (body.indexOf('2207001') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Instagram detected that your post is spam, please try again with different content',
      };
    }

    if (body.indexOf('1772107') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Instagram did not add the comment, the post itself was published. Please try again with different comment text',
      };
    }

    if (body.indexOf('2207082') > -1) {
      return {
        type: 'retry' as const,
        value:
          'Instagram could not process this video. If you attached audio to a video that has no sound track, set the original video volume to 0 and try again',
      };
    }

    if (body.indexOf('2207085') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Instagram could not process the video, please check the video format, duration and resolution and try again',
      };
    }

    if (body.indexOf('2207077') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Instagram Video download failed',
      };
    }

    if (body.indexOf('too little or too many attachments') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Instagram carousel should have between 2 and 20 media attachments',
      }
    }

    if (body.indexOf('2207027') > -1) {
      return {
        type: 'retry' as const,
        value: 'Instagram media was not ready for publishing, please try again',
      };
    }

    if (body.indexOf('2207018') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          "One of the collaborators could not be tagged, please check the username is correct, the account is public, and that it allows collaborator invites",
      };
    }

    if (body.indexOf('param collaborators is not allowed') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Collaborators are not allowed for carousel',
      };
    }

    return undefined;
  }

  async reConnect(
    id: string,
    requiredId: string,
    token: string
  ): Promise<Omit<AuthTokenDetails, 'refreshToken' | 'expiresIn'>> {
    const [accessToken, userToken] = token.split('___');
    const findPage = (await this.pages(accessToken)).find(
      (p) => p.id === requiredId
    );

    const information = await this.fetchPageInformation(accessToken, {
      id: requiredId,
      pageId: findPage?.pageId!,
    });

    return {
      id: information.id,
      name: information.name,
      accessToken: information.access_token,
      picture: information.picture,
      username: information.username,
    };
  }

  async generateAuthUrl() {
    const state = makeSecureId(6);
    return {
      url:
        `https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth` +
        `?client_id=${process.env.FACEBOOK_APP_ID}` +
        `&redirect_uri=${encodeURIComponent(
          `${process.env.FRONTEND_URL}/integrations/social/instagram`
        )}` +
        `&state=${state}` +
        `&scope=${encodeURIComponent(requestedScopes(this).join(','))}` +
        // a permission declined once is only asked again with rerequest, a
        // reconnect must be able to grant the optional ones
        `&auth_type=rerequest`,
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh: string;
  }) {
    const getAccessToken = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token` +
          `?client_id=${process.env.FACEBOOK_APP_ID}` +
          `&redirect_uri=${encodeURIComponent(
            `${process.env.FRONTEND_URL}/integrations/social/instagram${
              params.refresh ? `?refresh=${params.refresh}` : ''
            }`
          )}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&code=${params.code}`
      )
    ).json();

    const { access_token, expires_in, ...all } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token` +
          '?grant_type=fb_exchange_token' +
          `&client_id=${process.env.FACEBOOK_APP_ID}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&fb_exchange_token=${getAccessToken.access_token}`
      )
    ).json();

    const { data } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/permissions?access_token=${access_token}`
      )
    ).json();

    const permissions = data
      .filter((d: any) => d.status === 'granted')
      .map((p: any) => p.permission);
    this.checkScopes(this.scopes, permissions);

    const { id, name, picture } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me?fields=id,name,picture&access_token=${access_token}`
      )
    ).json();

    return {
      id,
      name,
      accessToken: access_token,
      refreshToken: access_token,
      expiresIn: dayjs().add(59, 'days').unix() - dayjs().unix(),
      picture: picture?.data?.url || '',
      username: '',
      scopes: permissions,
    };
  }

  @DashboardFunction()
  async pages(token: string) {
    const [accessToken, userToken] = token.split('___');
    const seenPageIds = new Set<string>();
    const allFacebookPages: any[] = [];
    const errors: any[] = [];

    const fetchPaginated = async (startUrl: string) => {
      let nextUrl: string | undefined = startUrl;
      while (nextUrl) {
        const response = await (await fetch(nextUrl)).json();
        if (response.error) {
          errors.push(response.error);
        }
        if (response.data) {
          for (const page of response.data) {
            if (!seenPageIds.has(page.id)) {
              seenPageIds.add(page.id);
              allFacebookPages.push(page);
            }
          }
        }
        nextUrl = response.paging?.next;
      }
    };

    // Fetch pages the user explicitly shared during the OAuth dialog
    await fetchPaginated(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts?fields=id,instagram_business_account,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
    );

    // Also fetch pages via Business Manager API to discover pages
    // not selected during the OAuth page selection step
    try {
      let bizUrl:
        | string
        | undefined = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/businesses?access_token=${accessToken}`;

      while (bizUrl) {
        const bizResponse = await (await fetch(bizUrl)).json();
        if (bizResponse.error) {
          errors.push(bizResponse.error);
        }
        if (bizResponse.data) {
          for (const business of bizResponse.data) {
            try {
              await fetchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/owned_pages?fields=id,instagram_business_account,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }

            try {
              await fetchPaginated(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${business.id}/client_pages?fields=id,instagram_business_account,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }
          }
        }
        bizUrl = bizResponse.paging?.next;
      }
    } catch {
      // Business Manager API not available for all users
    }

    const onlyConnectedAccounts = await Promise.all(
      allFacebookPages
        .filter((f: any) => f.instagram_business_account)
        .map(async (p: any) => {
          return {
            pageId: p.id,
            disabledReason: !p.access_token ? 'not_granted' : undefined,
            ...(await (
              await fetch(
                `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${p.instagram_business_account.id}?fields=name,profile_picture_url&access_token=${accessToken}`
              )
            ).json()),
            id: p.instagram_business_account.id,
          };
        })
    );

    if (!onlyConnectedAccounts.length) {
      console.log(
        `Instagram listed no accounts to select: ${
          allFacebookPages.length
        } Pages without an Instagram account, errors ${JSON.stringify(errors)}`
      );
    }

    return onlyConnectedAccounts.map((p: any) => ({
      pageId: p.pageId,
      id: p.id,
      name: p.name,
      picture: { data: { url: p.profile_picture_url } },
      disabledReason: p.disabledReason,
    }));
  }

  async fetchPageInformation(
    token: string,
    data: { pageId: string; id: string }
  ) {
    const [accessToken, userToken] = token.split('___');
    const { access_token, ...all } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${data.pageId}?fields=access_token,name,picture.type(large)&access_token=${accessToken}`
      )
    ).json();

    if (!access_token) {
      throw new Error(
        'Your Facebook user has no permission to manage this page. Ask a page admin for full content access, then reconnect the channel'
      );
    }

    const { id, name, profile_picture_url, username } = await (
      await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${data.id}?fields=username,name,profile_picture_url&access_token=${accessToken}`
      )
    ).json();

    return {
      id,
      name,
      picture: profile_picture_url,
      access_token: access_token + '___' + accessToken,
      username,
    };
  }

  // Instagram rejects collaborator handles that carry a leading @ with
  // error_subcode 2207018, and the tag input stores whatever the user typed.
  private stripHandle(handle: string) {
    return handle.replace(/^@+/, '');
  }

  // Single, read-only status check of a media container - the polling loops
  // that used to live inside post() are now driven by the post workflow.
  private async igContainerStatus(
    containerId: string,
    checkToken: string,
    type: string
  ): Promise<string> {
    const { status_code, status } = await (
      await this.fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${containerId}?access_token=${checkToken}&fields=status_code,status`,
        undefined,
        '',
        0,
        true
      )
    ).json();

    if (status_code === 'ERROR' || status_code === 'EXPIRED') {
      const handleError = this.handleErrors(status || '', 200);
      if (handleError?.type === 'disconnect') {
        throw new Disconnect(
          this.identifier,
          JSON.stringify({ status_code, status }),
          '{}',
          handleError?.value
        );
      }
      throw new BadBody(
        this.identifier,
        JSON.stringify({ status_code, status }),
        '{}',
        handleError?.value ||
          (status !== status_code && status) ||
          'Instagram could not process the media'
      );
    }

    return status_code;
  }

  // After a media_publish rejected with 2207051: the id of the post if it went
  // live anyway, '' if not. The container status never says PUBLISHED here, so
  // look for a single new media with our caption. The 30 seconds cover the
  // difference between our clock and Instagram's timestamp.
  private async igPublishedMediaId(
    containerId: string,
    igId: string,
    caption: string,
    publishStarted: number,
    checkToken: string,
    type: string
  ): Promise<string> {
    try {
      const { data } = await (
        await this.fetch(
          `https://${type}/${META_GRAPH_API_VERSION}/${igId}/media?fields=id,caption,timestamp&limit=5&access_token=${checkToken}`,
          undefined,
          '',
          0,
          true
        )
      ).json();
      const recent = (data || []).filter(
        (m: { timestamp?: string }) =>
          new Date(m.timestamp || 0).getTime() >= publishStarted - 30 * 1000
      );
      const matches = recent.filter(
        (m: { caption?: string }) =>
          !!caption.trim() && (m.caption || '').trim() === caption.trim()
      );
      // two posts with the same caption: can't tell which one is ours
      const mediaId = matches.length === 1 ? matches[0].id : '';
      console.log(
        `Instagram blocked media_publish for container ${containerId}: recent media ${recent.length}, caption matches ${matches.length}, media ${mediaId || 'none'}`
      );
      return mediaId;
    } catch (e) {
      console.error(
        `Instagram blocked media_publish for container ${containerId}: recent media read failed`,
        e
      );
      return '';
    }
  }

  // After a media_publish rejected with 2207032: whether Instagram reports
  // the container as published anyway.
  private async igPublishedFailedMediaCreate(
    containerId: string,
    checkToken: string,
    type: string
  ): Promise<boolean> {
    let status = '';
    try {
      status = await this.igContainerStatus(containerId, checkToken, type);
    } catch (e) {
      status = 'probe failed';
    }
    console.log(
      `Instagram answered media_publish with 2207032 for container ${containerId}: status ${status}`
    );
    return status === 'PUBLISHED';
  }

  // The post is live, the permalink is only cosmetic: never fail (and risk
  // re-publishing) a live post over it.
  private async igPermalink(
    mediaId: string,
    checkToken: string,
    type: string,
    integration: Integration
  ): Promise<string> {
    try {
      const { permalink } = await (
        await this.fetch(
          `https://${type}/${META_GRAPH_API_VERSION}/${mediaId}?fields=permalink&access_token=${checkToken}`
        )
      ).json();
      return permalink;
    } catch (err) {
      return `https://www.instagram.com/${integration.profile}`;
    }
  }

  async postPending(
    id: string,
    token: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration,
    type = 'graph.facebook.com'
  ): Promise<PostResponse[]> {
    const [accessToken] = token.split('___');
    const [firstPost] = postDetails;
    const isStory = firstPost.settings.post_type === 'story';
    const collaborators =
      firstPost?.settings?.collaborators?.length && !isStory
        ? `&collaborators=${encodeURIComponent(
            JSON.stringify(
              firstPost?.settings?.collaborators.map((p) =>
                this.stripHandle(p.label)
              )
            )
          )}`
        : ``;
    const isTrialReel = this.assetBoolean(firstPost.settings.is_trial_reel);
    const madeWithAi = this.assetBoolean(firstPost.settings.made_with_ai);
    // is_paid_partnership is only available with Facebook Login
    const paidPartnership =
      type === 'graph.facebook.com' &&
      this.assetBoolean(firstPost.settings.paid_partnership);
    const medias = await Promise.all(
      firstPost?.media?.map(async (m) => {
        const caption =
          firstPost.media?.length === 1
            ? `&caption=${encodeURIComponent(firstPost.message)}`
            : ``;
        const isCarousel =
          (firstPost?.media?.length || 0) > 1 && !isStory
            ? `&is_carousel_item=true`
            : ``;
        const mediaType = hasExtension(m.path, 'mp4')
          ? firstPost?.media?.length === 1
            ? isStory
              ? `video_url=${m.path}&media_type=STORIES`
              : m?.thumbnail
              ? `video_url=${m.path}&media_type=REELS&cover_url=${encodeURIComponent(
                  m.thumbnail
                )}`
              : `video_url=${m.path}&media_type=REELS&thumb_offset=${
                  m?.thumbnailTimestamp || 0
                }`
            : isStory
            ? `video_url=${m.path}&media_type=STORIES`
            : `video_url=${m.path}&media_type=VIDEO&thumb_offset=${
                m?.thumbnailTimestamp || 0
              }`
          : isStory
          ? `image_url=${m.path}&media_type=STORIES`
          : `image_url=${m.path}`;

        // alt_text is only supported on images (single or carousel item),
        // not on videos or stories
        const altText =
          m.alt && !isStory && !hasExtension(m.path, 'mp4')
            ? `&alt_text=${encodeURIComponent(m.alt)}`
            : ``;

        const trialParams = isTrialReel
          ? `&trial_params=${encodeURIComponent(
              JSON.stringify({
                graduation_strategy:
                  firstPost.settings.graduation_strategy || 'MANUAL',
              })
            )}`
          : ``;

        // collaborators are not allowed on carousel child items,
        // they go on the carousel container instead
        const itemCollaborators =
          firstPost?.media?.length === 1 ? collaborators : ``;

        // is_ai_generated is rejected on carousel child items,
        // it goes on the carousel container instead
        const itemAiGenerated =
          madeWithAi && !isCarousel ? `&is_ai_generated=true` : ``;

        const itemPaidPartnership =
          paidPartnership && !isCarousel ? `&is_paid_partnership=true` : ``;

        // audio_configuration is only supported for Reels (single video, not a story)
        // and only with Facebook Login (not Instagram Login / graph.instagram.com)
        const audioConfiguration =
          firstPost?.settings?.audio?.id &&
          type === 'graph.facebook.com' &&
          !isStory &&
          firstPost?.media?.length === 1 &&
          hasExtension(m.path, 'mp4')
            ? `&audio_configuration=${encodeURIComponent(
                JSON.stringify({
                  audio_id: firstPost.settings.audio.id,
                  ...(typeof firstPost.settings.audio.audio_volume !==
                  'undefined'
                    ? { audio_volume: +firstPost.settings.audio.audio_volume }
                    : {}),
                  ...(typeof firstPost.settings.audio.video_volume !==
                  'undefined'
                    ? { video_volume: +firstPost.settings.audio.video_volume }
                    : {}),
                })
              )}`
            : ``;

        // Instagram fails container creation with 2207032 now and then and asks
        // to create it again; nothing is published yet, so a new one is safe
        // (not a 'retry' in handleErrors: that would also resend media_publish)
        let photoId = '';
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            ({ id: photoId } = await (
              await this.fetch(
                `https://${type}/${META_GRAPH_API_VERSION}/${id}/media?${mediaType}${altText}${isCarousel}${itemCollaborators}${itemAiGenerated}${itemPaidPartnership}${trialParams}${audioConfiguration}&access_token=${accessToken}${caption}`,
                {
                  method: 'POST',
                }
              )
            ).json());
            break;
          } catch (err) {
            if (
              attempt === 2 ||
              !(err instanceof BadBody) ||
              !err.message.includes('Failed to create media')
            ) {
              throw err;
            }
            await timer(5000);
          }
        }

        return photoId;
      }) || []
    );

    // Containers are invisible until media_publish runs: the processing wait
    // and the publish itself move to checkPostStatus / finalizePost so a
    // failure there can never re-create (and re-publish) the whole post.
    return [
      {
        id: firstPost.id,
        postId: '',
        releaseURL: '',
        status: 'pending',
        pendingData: {
          type,
          postType:
            isStory && medias.length > 1
              ? 'stories'
              : medias.length === 1
              ? 'single'
              : 'carousel',
          containers: medias,
          message: firstPost?.message || '',
          ...(collaborators
            ? {
                collaborators: firstPost.settings.collaborators!.map((p) =>
                  this.stripHandle(p.label)
                ),
              }
            : {}),
          ...(isTrialReel ? { isTrialReel } : {}),
          ...(madeWithAi ? { madeWithAi } : {}),
          ...(paidPartnership ? { paidPartnership } : {}),
          ...(isStory ? { isStory } : {}),
        },
      },
    ];
  }

  override async checkPostStatus(
    token: string,
    pendingData: {
      type: string;
      postType: 'stories' | 'single' | 'carousel';
      containers: string[];
      message?: string;
      carouselId?: string;
      collaborators?: string[];
      isTrialReel?: boolean;
      madeWithAi?: boolean;
      paidPartnership?: boolean;
      isStory?: boolean;
    },
    integration: Integration
  ): Promise<PendingCheckResponse> {
    const [accessToken, userToken] = token.split('___');
    const checkToken = userToken || accessToken;

    // the carousel container was already created: wait for it
    if (pendingData.carouselId) {
      const status = await this.igContainerStatus(
        pendingData.carouselId,
        checkToken,
        pendingData.type
      );

      if (status === 'IN_PROGRESS') {
        return { status: 'pending', pendingData };
      }

      // a previous finalizePost published but died before reporting: the post
      // is live, never publish again
      if (status === 'PUBLISHED') {
        return {
          status: 'completed',
          postId: pendingData.carouselId,
          releaseURL: `https://www.instagram.com/${integration.profile}`,
        };
      }

      return { status: 'ready', pendingData };
    }

    for (const containerId of pendingData.containers) {
      const status = await this.igContainerStatus(
        containerId,
        checkToken,
        pendingData.type
      );

      if (status === 'IN_PROGRESS') {
        return { status: 'pending', pendingData };
      }

      if (status === 'PUBLISHED') {
        // a previous finalizePost died mid-way: a single post is fully live,
        // stories are resumed by finalizePost (it skips published containers)
        if (pendingData.postType === 'single') {
          return {
            status: 'completed',
            postId: containerId,
            releaseURL: `https://www.instagram.com/${integration.profile}`,
          };
        }
      }
    }

    return { status: 'ready', pendingData };
  }

  override async finalizePost(
    token: string,
    pendingData: {
      type: string;
      postType: 'stories' | 'single' | 'carousel';
      containers: string[];
      message?: string;
      carouselId?: string;
      collaborators?: string[];
      isTrialReel?: boolean;
      madeWithAi?: boolean;
      paidPartnership?: boolean;
      isStory?: boolean;
    },
    integration: Integration
  ): Promise<PendingCheckResponse> {
    const [accessToken, userToken] = token.split('___');
    const checkToken = userToken || accessToken;
    const igId = integration.internalId;

    if (pendingData.postType === 'stories') {
      // Stories don't support carousels - publish each media as a separate
      // story, skipping containers a previous (crashed) run already published
      let lastMediaId = '';
      for (const mediaCreationId of pendingData.containers) {
        const status = await this.igContainerStatus(
          mediaCreationId,
          checkToken,
          pendingData.type
        );
        if (status === 'PUBLISHED') {
          continue;
        }

        let mediaId = '';
        try {
          ({ id: mediaId } = await (
            await this.fetch(
              `https://${pendingData.type}/${META_GRAPH_API_VERSION}/${igId}/media_publish?creation_id=${mediaCreationId}&access_token=${accessToken}&field=id`,
              {
                method: 'POST',
              }
            )
          ).json());
        } catch (err) {
          // 2207032 on media_publish: ask Instagram whether the story went
          // live anyway before failing it
          if (
            !(err instanceof BadBody) ||
            !err.message.includes('Failed to create media') ||
            !(await this.igPublishedFailedMediaCreate(
              mediaCreationId,
              checkToken,
              pendingData.type
            ))
          ) {
            throw err;
          }
        }
        lastMediaId = mediaId || lastMediaId;
      }

      return {
        status: 'completed',
        postId: lastMediaId || pendingData.containers.at(-1)!,
        releaseURL: !lastMediaId
          ? `https://www.instagram.com/${integration.profile}`
          : await this.igPermalink(
              lastMediaId,
              checkToken,
              pendingData.type,
              integration
            ),
      };
    }

    if (pendingData.postType === 'carousel' && !pendingData.carouselId) {
      // create the carousel container and hand back to the workflow to wait
      // for it (an orphan container from a crashed run is invisible, so
      // re-running this is safe)
      const { id: containerId } = await (
        await this.fetch(
          `https://${pendingData.type}/${META_GRAPH_API_VERSION}/${igId}/media?caption=${encodeURIComponent(
            pendingData.message || ''
          )}&media_type=CAROUSEL&children=${encodeURIComponent(
            pendingData.containers.join(',')
          )}${
            pendingData.collaborators?.length
              ? `&collaborators=${encodeURIComponent(
                  JSON.stringify(pendingData.collaborators)
                )}`
              : ``
          }${
            pendingData.madeWithAi ? `&is_ai_generated=true` : ``
          }${
            pendingData.paidPartnership ? `&is_paid_partnership=true` : ``
          }&access_token=${accessToken}`,
          {
            method: 'POST',
          }
        )
      ).json();

      return {
        status: 'pending',
        pendingData: { ...pendingData, carouselId: containerId },
      };
    }

    const creationId =
      pendingData.postType === 'carousel'
        ? pendingData.carouselId
        : pendingData.containers[0];

    let mediaId: string;
    const publishStarted = Date.now();
    try {
      ({ id: mediaId } = await (
        await this.fetch(
          `https://${pendingData.type}/${META_GRAPH_API_VERSION}/${igId}/media_publish?creation_id=${creationId}&access_token=${accessToken}&field=id`,
          {
            method: 'POST',
          }
        )
      ).json());
    } catch (err) {
      // Instagram sometimes answers media_publish with 2207051 ("action is
      // blocked") and still publishes the container: ask Instagram before
      // failing a post that may already be live.
      if (
        err instanceof BadBody &&
        err.message.includes('Failed to create media') &&
        (await this.igPublishedFailedMediaCreate(
          creationId!,
          checkToken,
          pendingData.type
        ))
      ) {
        // same for 2207032; this can be a single story, which the newest
        // media lookup may not return, so no media id here
        return {
          status: 'completed',
          postId: creationId!,
          releaseURL: `https://www.instagram.com/${integration.profile}`,
        };
      }

      // Instagram answers a generic code 2 when it stops accepting Trial Reels
      // from an account. Not in handleErrors: that would skip fetch's retries.
      const json = String((err as any)?.details?.[0]?.json ?? '');
      if (
        pendingData.isTrialReel &&
        err instanceof BadBody &&
        err.message === 'Unknown Error' &&
        /"code":\s*2\b/.test(json)
      ) {
        throw new BadBody(
          this.identifier,
          json,
          '{}',
          "Instagram returned an error when publishing this Trial Reel. The account may have reached Instagram's Trial Reel limit. Please check Instagram before posting again, then try later or publish it as a regular Reel"
        );
      }

      if (!(err instanceof BadBody) || !err.message.includes('blocked')) {
        throw err;
      }

      // stories are not in the media list: a match would be another post
      mediaId = pendingData.isStory
        ? ''
        : await this.igPublishedMediaId(
            creationId!,
            igId,
            pendingData.message || '',
            publishStarted,
            checkToken,
            pendingData.type
          );
      if (!mediaId) {
        throw new BadBody(
          this.identifier,
          String((err as any).details?.[0]?.json ?? '{}'),
          '{}',
          "Instagram blocked this request and we couldn't confirm the post was published. Please check Instagram before posting again to avoid duplicates"
        );
      }
    }

    return {
      status: 'completed',
      postId: mediaId,
      releaseURL: await this.igPermalink(
        mediaId,
        checkToken,
        pendingData.type,
        integration
      ),
    };
  }

  // Old blocking behavior, kept for workflow versions before v1.0.6 that don't
  // know how to resolve a `pending` response.
  async post(
    id: string,
    token: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration,
    type = 'graph.facebook.com'
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const [response] = await this.postPending(
      id,
      token,
      postDetails,
      integration,
      type
    );

    let pendingData = response.pendingData;
    const started = Date.now();

    // eslint-disable-next-line no-constant-condition
    while (true) {
      // Cap below the 10-minute activity timeout of the old workflows using
      // this method: failing here (non-retryable) is safe, timing the
      // activity out is not - a retried activity would publish again.
      if (Date.now() - started > 8 * 60 * 1000) {
        throw new BadBody(
          this.identifier,
          '{}',
          '{}',
          'Media processing timed out'
        );
      }

      const check = await this.checkPostStatus(token, pendingData, integration);

      if (check.status === 'pending') {
        pendingData = check.pendingData;
        await timer(30000);
        continue;
      }

      const result =
        check.status === 'ready'
          ? await this.finalizePost(token, check.pendingData, integration)
          : check;

      if (result.status === 'completed') {
        return [
          {
            id: firstPost.id,
            postId: result.postId,
            releaseURL: result.releaseURL,
            status: 'success',
          },
        ];
      }

      pendingData = result.pendingData;
      await timer(30000);
    }
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    token: string,
    postDetails: PostDetails<InstagramDto>[],
    integration: Integration,
    type = 'graph.facebook.com'
  ): Promise<PostResponse[]> {
    const [accessToken, userToken] = token.split('___');
    const [commentPost] = postDetails;

    const { id: commentId } = await (
      await this.fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${postId}/comments?message=${encodeURIComponent(
          commentPost.message
        )}&access_token=${accessToken}`,
        {
          method: 'POST',
        }
      )
    ).json();

    // Get the permalink from the parent post
    const { permalink } = await (
      await this.fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${postId}?fields=permalink&access_token=${
          userToken || accessToken
        }`
      )
    ).json();

    return [
      {
        id: commentPost.id,
        postId: commentId,
        releaseURL: permalink,
        status: 'success',
      },
    ];
  }

  private setTitle(name: string) {
    switch (name) {
      case 'likes': {
        return 'Likes';
      }

      case 'followers': {
        return 'Followers';
      }

      case 'reach': {
        return 'Reach';
      }

      case 'follower_count': {
        return 'Follower Count';
      }

      case 'views': {
        return 'Views';
      }

      case 'comments': {
        return 'Comments';
      }

      case 'shares': {
        return 'Shares';
      }

      case 'saves': {
        return 'Saves';
      }

      case 'replies': {
        return 'Replies';
      }

      case 'reposts': {
        return 'Reposts';
      }

      case 'total_interactions': {
        return 'Interactions';
      }

      case 'accounts_engaged': {
        return 'Accounts Engaged';
      }
    }

    return '';
  }

  analyticsDays() {
    return [7, 30];
  }

  async analytics(
    id: string,
    token: string,
    date: number,
    offset = 0,
    type = 'graph.facebook.com'
  ): Promise<AnalyticsData[]> {
    const [accessToken, userToken] = token.split('___');
    // offset moves the window back, its length stays `date` days. No
    // previous period: follower_count returns only the last 30 days.
    const end = dayjs().subtract(offset, 'day');
    const until = end.startOf('day').unix();
    const since = end.subtract(date, 'day').unix();

    const { data, ...all } = await (
      await fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${id}/insights?metric=follower_count,reach&access_token=${accessToken}&period=day&since=${since}&until=${until}`
      )
    ).json();

    const { data: data2, ...all2 } = await (
      await fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${id}/insights?metric_type=total_value&metric=likes,views,comments,shares,saves,replies&access_token=${accessToken}&period=day&since=${since}&until=${until}`
      )
    ).json();

    // Separate requests, so a metric Instagram rejects can't drop the existing ones above
    // the requests added after the two above never fail the whole response
    const data3 = await fetch(
      `https://${type}/${META_GRAPH_API_VERSION}/${id}/insights?metric_type=total_value&metric=accounts_engaged,reposts,total_interactions&access_token=${accessToken}&period=day&since=${since}&until=${until}`
    )
      .then((res) => res.json())
      .then((res) => res.data || [])
      .catch(() => []);

    // A breakdown fails the whole request when one of its metrics doesn't
    // support it, so each split is asked on its own. The follower split is
    // documented as follow_type for reach and follower_type for views.
    const breakdown = async (metrics: string, by: string) => {
      try {
        return (
          (
            await (
              await fetch(
                `https://${type}/${META_GRAPH_API_VERSION}/${id}/insights?metric_type=total_value&metric=${metrics}&breakdown=${by}&access_token=${accessToken}&period=day&since=${since}&until=${until}`
              )
            ).json()
          ).data || []
        );
      } catch (err) {
        return [];
      }
    };

    const [byContentType, reachByFollowers, viewsByFollowers] =
      await Promise.all([
        breakdown(
          'views,reach,total_interactions,likes,comments,shares,saves',
          'media_product_type'
        ),
        breakdown('reach', 'follow_type'),
        breakdown('views', 'follower_type'),
      ]);

    const analytics: any[] = [];

    analytics.push(
      ...(data?.map((d: any) => ({
        label: this.setTitle(d.name),
        percentageChange: 5,
        // reach counts unique accounts per day, new followers add up
        aggregation: d.name === 'reach' ? 'average' : 'sum',
        data: d.values.map((v: any) => ({
          total: v.value,
          date: dayjs(v.end_time).format('YYYY-MM-DD'),
        })),
      })) || [])
    );

    analytics.push(
      ...[...(data2 || []), ...(data3 || [])].map((d: any) => ({
        label: this.setTitle(d.name),
        percentageChange: 5,
        data: [
          {
            total: d.total_value?.value,
            date: end.format('YYYY-MM-DD'),
          },
        ],
      }))
    );

    // Each split goes inside the card of its metric. The content type request
    // creates a card its plain request didn't return.
    const addBreakdowns = (
      list: any[],
      label: string,
      names: Record<string, string>,
      create: boolean
    ) => {
      for (const d of list) {
        let card = analytics.find((p) => p.label === this.setTitle(d.name));
        if (!card && create) {
          card = {
            label: this.setTitle(d.name),
            percentageChange: 5,
            data: [
              {
                total: d.total_value?.value || 0,
                date: end.format('YYYY-MM-DD'),
              },
            ],
          };
          analytics.push(card);
        }

        const breakdowns = this.toBreakdown(
          label,
          this.breakdownValues(d),
          names
        );
        if (card && breakdowns.length) {
          card.breakdowns = [...(card.breakdowns || []), ...breakdowns];
        }
      }
    };

    addBreakdowns(
      byContentType,
      'Content type',
      {
        post: 'Posts',
        carousel_container: 'Carousels',
        reel: 'Reels',
        reels: 'Reels',
        story: 'Stories',
        ad: 'Ads',
      },
      true
    );

    const followers = {
      follower: 'Followers',
      non_follower: 'Non-followers',
    };
    addBreakdowns(reachByFollowers, 'Audience', followers, false);
    addBreakdowns(viewsByFollowers, 'Audience', followers, false);

    return analytics;
  }

  // { dimension value: count } of the first breakdown of an insights metric
  private breakdownValues(metric: any): Record<string, number> {
    return (metric?.total_value?.breakdowns?.[0]?.results || []).reduce(
      (all: Record<string, number>, result: any) => ({
        ...all,
        [result.dimension_values?.[0]]: result.value,
      }),
      {}
    );
  }

  music(accessToken: string, data: { q: string }) {
    return this.fetch(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/music/search?q=${encodeURIComponent(
        data.q
      )}&access_token=${accessToken}`
    );
  }

  // https://developers.facebook.com/docs/instagram-platform/content-publishing/audio-api/
  // empty search_query returns trending audio
  @Tool({
    description:
      'Search audio (music or original sounds) to attach to a Reel via the "audio" setting, an empty query returns trending audio',
    dataSchema: [
      {
        key: 'q',
        type: 'string',
        description: 'Search query, leave empty for trending audio',
      },
      {
        key: 'type',
        type: 'string',
        description: 'Either "music" or "original_sound", defaults to "music"',
      },
    ],
    mcp: {
      title: 'Search Audio',
      optional: ['q', 'type'],
    },
  })
  async audioSearch(
    token: string,
    data: { q?: string; type?: 'music' | 'original_sound' },
    internalId?: string
  ) {
    const [accessToken, userToken] = token.split('___');
    const audioType =
      data?.type === 'original_sound' ? 'original_sound' : 'music';

    const { audio } = await (
      await this.fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/ig_audio?audio_type=${audioType}&user_id=${internalId}${
          data?.q ? `&search_query=${encodeURIComponent(data.q)}` : ''
        }&access_token=${userToken || accessToken}`
      )
    ).json();

    return (audio || []).map((audio: any) => ({
      id: audio.audio_id,
      title: audio.title || '',
      artist: audio.display_artist || audio.ig_username || '',
      image:
        audio.cover_artwork_thumbnail_uri ||
        audio.cover_artwork_thumbnail_url ||
        audio.profile_picture_url ||
        '',
      duration: audio.duration_in_ms || 0,
      previewUrl: audio.download_url || '',
    }));
  }

  async postAnalytics(
    integrationId: string,
    token: string,
    postId: string,
    date: number,
    integration?: Integration,
    type = 'graph.facebook.com'
  ): Promise<AnalyticsData[]> {
    const [accessToken, userToken] = token.split('___');
    const today = dayjs().format('YYYY-MM-DD');
    const loadMetrics = async (metrics: string, breakdown = '') => {
      const { data } = await (
        await fetch(
          `https://${type}/${META_GRAPH_API_VERSION}/${postId}/insights?metric=${metrics}${
            breakdown ? `&breakdown=${breakdown}` : ''
          }&access_token=${accessToken}`
        )
      ).json();
      return data || [];
    };

    try {
      const { media_product_type } = await (
        await fetch(
          `https://${type}/${META_GRAPH_API_VERSION}/${postId}?fields=media_product_type&access_token=${accessToken}`
        )
      ).json();

      // Each media type supports different metrics, and asking for one it
      // doesn't support fails the whole request: the newer metrics are asked
      // separately, so they can't drop the base ones
      const [baseMetrics, extraMetrics] =
        media_product_type === 'REELS'
          ? [
              'views,reach,saved,likes,comments,shares',
              'reposts,total_interactions,ig_reels_avg_watch_time,ig_reels_video_view_total_time,reels_skip_rate',
            ]
          : media_product_type === 'STORY'
          ? [
              'views,reach,saved,likes,comments,shares',
              'replies,total_interactions,follows,profile_visits,navigation',
            ]
          : [
              'views,reach,saved,likes,comments,shares',
              'reposts,total_interactions,follows,profile_visits',
            ];

      // The metric of each media type that Instagram splits by action, asked
      // on its own since only that metric supports the breakdown
      const split =
        media_product_type === 'STORY'
          ? {
              metric: 'navigation',
              by: 'story_navigation_action_type',
              label: 'Story Navigation',
              names: {
                tap_forward: 'Tap forward',
                tap_back: 'Tap back',
                tap_exit: 'Exit',
                swipe_forward: 'Swipe forward',
              },
            }
          : media_product_type === 'REELS'
          ? undefined
          : {
              metric: 'profile_activity',
              by: 'action_type',
              label: 'Profile Activity',
              names: {
                bio_link_clicked: 'Bio link',
                call: 'Call',
                email: 'Email',
                text: 'Text',
                direction: 'Directions',
                other: 'Other',
              },
            };

      // The metrics every media type was asked before, so they come back the
      // same; a story, which doesn't support them all, then gets its own
      const loadBase = async () => {
        const loaded = await loadMetrics(baseMetrics);
        return loaded.length || media_product_type !== 'STORY'
          ? loaded
          : loadMetrics('views,reach,shares');
      };

      // Fetch media insights from Instagram Graph API
      const [base, extra, splitData] = await Promise.all([
        loadBase(),
        // reposts is not available with Instagram Login (standalone)
        loadMetrics(
          type === 'graph.instagram.com'
            ? extraMetrics.replace('reposts,', '')
            : extraMetrics
        ),
        split ? loadMetrics(split.metric, split.by) : [],
      ]);
      const data = [...base, ...extra];

      if (data.length === 0 && splitData.length === 0) {
        return [];
      }

      const result: AnalyticsData[] = [];

      for (const metric of data) {
        const value = metric.values
          ? metric.values[0]?.value
          : metric.total_value?.value;
        if (value === undefined) continue;

        let label = '';
        let total = value;
        let average = false;

        switch (metric.name) {
          case 'views':
            label = 'Views';
            break;
          case 'reach':
            label = 'Reach';
            break;
          case 'engagement':
            label = 'Engagement';
            break;
          case 'saved':
            label = 'Saves';
            break;
          case 'likes':
            label = 'Likes';
            break;
          case 'comments':
            label = 'Comments';
            break;
          case 'shares':
            label = 'Shares';
            break;
          case 'reposts':
            label = 'Reposts';
            break;
          case 'total_interactions':
            label = 'Interactions';
            break;
          case 'follows':
            label = 'Follows';
            break;
          case 'profile_visits':
            label = 'Profile Visits';
            break;
          case 'replies':
            label = 'Replies';
            break;
          case 'navigation':
            label = 'Story Navigation';
            break;
          // Watch times come in milliseconds
          case 'ig_reels_avg_watch_time':
            label = 'Average Seconds Watched';
            total = Math.round(Number(value) / 1000);
            break;
          case 'ig_reels_video_view_total_time':
            label = 'Minutes Watched';
            total = Math.round(Number(value) / 60000);
            break;
          case 'reels_skip_rate':
            label = 'Skip Rate';
            average = true;
            break;
        }

        if (label) {
          result.push({
            label,
            percentageChange: 0,
            ...(average ? { average } : {}),
            data: [{ total: String(total), date: today }],
          });
        }
      }

      // The split goes inside the card of its metric, created when the metric
      // is only asked with the breakdown (profile activity)
      for (const metric of splitData) {
        const breakdowns = this.toBreakdown(
          'Action',
          this.breakdownValues(metric),
          split?.names
        );
        if (!split || !breakdowns.length) {
          continue;
        }

        let card = result.find((p) => p.label === split.label);
        if (!card) {
          card = {
            label: split.label,
            percentageChange: 0,
            data: [
              { total: String(metric.total_value?.value || 0), date: today },
            ],
          };
          result.push(card);
        }
        card.breakdowns = [...(card.breakdowns || []), ...breakdowns];
      }

      return result;
    } catch (err) {
      console.error('Error fetching Instagram post analytics:', err);
      return [];
    }
  }

  async automationVerification(
    request: AutomationWebhookRequest,
    secret = process.env.FACEBOOK_APP_SECRET
  ) {
    return FacebookProvider.metaWebhookVerification(request, secret);
  }

  // the channel's token is the page's, Instagram Login channels have no such
  // read, their permissions stay the ones they connected with
  async grantedScopes(integration: Integration) {
    const [accessToken] = integration.token.split('___');
    return FacebookProvider.metaGrantedScopes(accessToken);
  }

  adsNetwork = 'meta';

  // the media id of the published post, promoted through the Page the
  // Instagram account is connected to
  adsSource(integration: Pick<Integration, 'internalId'>, releaseId: string) {
    if (!releaseId) {
      return null;
    }
    return {
      network: 'meta',
      type: 'instagram_media',
      id: releaseId,
      accountId: integration.internalId,
    };
  }

  automationEvents(payload: any): AutomationEvent[] {
    const comments = (payload?.entry || []).flatMap((entry: any) => {
      // Facebook Login apps deliver a "changes" array, Instagram Login apps
      // can deliver the field and value directly on the entry
      const changes = entry?.changes?.length
        ? entry.changes
        : entry?.field
        ? [{ field: entry.field, value: entry.value }]
        : [];

      return changes
        .filter((change: any) => {
          const value = change?.value;
          return (
            change?.field === 'comments' &&
            FacebookProvider.isMetaId(entry?.id) &&
            FacebookProvider.isMetaId(value?.id || value?.comment_id) &&
            FacebookProvider.isMetaId(value?.media?.id) &&
            // top level comments only: the automation's own reply is a reply
            !value?.parent_id &&
            // the person is needed to answer them once
            FacebookProvider.isMetaId(value?.from?.id) &&
            // never the account itself
            String(value?.from?.id || '') !== String(entry.id)
          );
        })
        .map((change: any): AutomationEvent => {
          const value = change.value;
          const commentId = String(value.id || value.comment_id);
          return {
            type: 'comment',
            accountId: String(entry.id),
            postIds: [String(value.media.id)],
            commentId,
            senderId: String(value.from.id),
            senderName: value.from?.username,
            text: String(value.text || ''),
          };
        });
    });

    return [...comments, ...FacebookProvider.metaMessageEvents(payload)];
  }

  async subscribeToAutomations(
    integration: Integration,
    type = 'graph.facebook.com',
    fields = ['feed'],
    appId = process.env.FACEBOOK_APP_ID
  ) {
    const [accessToken] = integration.token.split('___');

    // installs the app on the account (the page for Facebook Login), the
    // Instagram fields themselves are chosen in the app dashboard
    await FacebookProvider.metaSubscribe(
      this.fetch.bind(this),
      type,
      accessToken,
      appId,
      fields,
      // a page token (Facebook Login) shares the page with its Facebook channel
      type === 'graph.facebook.com'
    );
  }

  async automationCommentExists(
    integration: Integration,
    comment: AutomationComment,
    type = 'graph.facebook.com'
  ) {
    const [accessToken] = integration.token.split('___');
    return FacebookProvider.metaCommentExists(
      `https://${type}/${META_GRAPH_API_VERSION}/${encodeURIComponent(
        comment.id
      )}?fields=from,media,timestamp&access_token=${accessToken}`,
      comment,
      { from: 'from', post: 'media', time: 'timestamp' }
    );
  }

  @AutomationAction({
    type: 'reply',
    title: 'Reply to the comment',
    description: 'A public reply under the comment',
    scopes: ['instagram_manage_comments', 'pages_manage_metadata'],
    maxLength: 2200,
    linksClickable: false,
  })
  async automationReply(
    integration: Integration,
    comment: AutomationComment,
    message: string,
    type = 'graph.facebook.com'
  ) {
    const [accessToken] = integration.token.split('___');
    const { id } = await (
      await this.fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/${
          encodeURIComponent(comment.id)
        }/replies?message=${encodeURIComponent(
          message
        )}&access_token=${accessToken}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(60000),
        },
        'automation reply'
      )
    ).json();

    return { id };
  }

  @AutomationAction({
    type: 'dm',
    title: 'Send a DM',
    description: 'A private message to the person who commented',
    scopes: ['instagram_manage_messages', 'pages_manage_metadata'],
    maxLength: 1000,
    linksClickable: true,
  })
  async automationDm(
    integration: Integration,
    comment: AutomationComment,
    message: string,
    type = 'graph.facebook.com'
  ) {
    const [accessToken] = integration.token.split('___');

    // a private reply: one per comment, within 7 days of it
    const { message_id, recipient_id } = await (
      await this.fetch(
        `https://${type}/${META_GRAPH_API_VERSION}/me/messages?access_token=${accessToken}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { comment_id: comment.id },
            message: { text: message },
          }),
          signal: AbortSignal.timeout(60000),
        },
        'automation dm'
      )
    ).json();

    return { id: message_id, recipientId: recipient_id };
  }

  @Tool({
    description:
      'Find an Instagram Business or Creator account to tag by its exact username. Tag it in the post content with <span data-mention-id="{id}" data-mention-label="{label}">@{label}</span>, published as @username in the caption of a post, carousel or Reel, or in a comment. Mentions are not supported in Stories. Returns an empty list for personal accounts, for usernames that do not exist, and on channels connected by someone whose access to the Facebook Page comes through Business Manager; tell the user the account could not be found from this channel. A plain @username written in the text is published as typed, without this check',
    dataSchema: [
      { key: 'query', type: 'string', description: 'Exact Instagram username' },
    ],
    mcp: {
      title: 'Find an Account to Mention',
      name: 'findAccountToMention',
      description:
        'Find an Instagram Business or Creator account to tag by its exact username. In the post content a mention is written as <span data-mention-id="{id}" data-mention-label="{label}">@{label}</span>, published as @username in the caption of a post, carousel or Reel, or in a comment. Mentions are not supported in Stories. Returns an empty list for personal accounts, for usernames that do not exist, and on channels connected by someone whose access to the Facebook Page comes through Business Manager. A plain @username written in the text is published as typed, without this check',
    },
  })
  override async mention(token: string, data: { query: string }, id: string) {
    const [accessToken] = token.split('___');
    try {
      const { business_discovery } = await (
        await fetch(
          `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${id}?fields=business_discovery.username(${encodeURIComponent(
            data.query.replace('@', '')
          )}){username,name,profile_picture_url}&access_token=${accessToken}`
        )
      ).json();

      if (!business_discovery?.username) {
        return [];
      }

      return [
        {
          id: business_discovery.username,
          label: business_discovery.name || business_discovery.username,
          image: business_discovery.profile_picture_url || '',
          doNotCache: true,
        },
      ];
    } catch (err) {
      console.log(err);
    }
    return [];
  }

  mentionFormat(idOrHandle: string, name: string) {
    return `@${idOrHandle}`;
  }
}
