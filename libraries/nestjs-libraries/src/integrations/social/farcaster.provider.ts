import {
  AnalyticsData,
  AuthTokenDetails,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import dayjs from 'dayjs';
import {
  SocialAbstract,
  ValidityMedia,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { NeynarAPIClient } from '@neynar/nodejs-sdk';
import { Integration } from '@prisma/client';
import { FarcasterDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/farcaster.dto';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import { mnemonicToAccount } from 'viem/accounts';
import { toDataURL } from 'qrcode';

const client = new NeynarAPIClient({
  apiKey: process.env.NEYNAR_SECRET_KEY || '00000000-000-0000-000-000000000000',
});

const SIGNED_KEY_REQUEST_VALIDATOR_EIP_712_DOMAIN = {
  name: 'Farcaster SignedKeyRequestValidator',
  version: '1',
  chainId: 10,
  verifyingContract: '0x00000000fc700472606ed4fa22623acf62c60553',
} as const;

const SIGNED_KEY_REQUEST_TYPE = [
  { name: 'requestFid', type: 'uint256' },
  { name: 'key', type: 'bytes' },
  { name: 'deadline', type: 'uint256' },
] as const;

@Rules(
  'Farcaster/Warpcast can only accept pictures'
)
export class FarcasterProvider
  extends SocialAbstract
  implements SocialProvider
{
  identifier = 'wrapcast';
  name = 'Farcaster';
  isBetweenSteps = false;
  isWeb3 = true;
  scopes = [] as string[];
  override maxConcurrentJob = 3; // Farcaster has moderate limits
  editor = 'normal' as const;
  maxLength() {
    return 800;
  }
  dto = FarcasterDto;

  override async checkValidity(
    list: Array<ValidityMedia[]>
  ): Promise<string | true> {
    if (
      list?.some((item) =>
        item?.some((field) => (field?.path?.indexOf?.('mp4') ?? -1) > -1)
      )
    ) {
      return 'Can only accept images';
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

  async generateAuthUrl() {
    const state = makeSecureId(17);
    return {
      url: `${process.env.NEYNAR_CLIENT_ID}||${state}` || '',
      codeVerifier: makeSecureId(10),
      state,
    };
  }

  async createSigner(): Promise<{
    signerUuid: string;
    approvalUrl: string;
    qrCode: string;
  }> {
    if (!process.env.NEYNAR_APP_FID || !process.env.NEYNAR_APP_MNEMONIC) {
      throw new Error(
        'Farcaster is not configured: set NEYNAR_APP_FID and NEYNAR_APP_MNEMONIC'
      );
    }

    const appFid = Number(process.env.NEYNAR_APP_FID);
    const signer = await client.createSigner();
    const deadline = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const signature = await mnemonicToAccount(
      process.env.NEYNAR_APP_MNEMONIC
    ).signTypedData({
      domain: SIGNED_KEY_REQUEST_VALIDATOR_EIP_712_DOMAIN,
      types: { SignedKeyRequest: SIGNED_KEY_REQUEST_TYPE },
      primaryType: 'SignedKeyRequest',
      message: {
        requestFid: BigInt(appFid),
        key: signer.public_key as `0x${string}`,
        deadline: BigInt(deadline),
      },
    });

    const registered = await client.registerSignedKey({
      signerUuid: signer.signer_uuid,
      appFid,
      deadline,
      signature,
      ...(process.env.NEYNAR_SPONSOR_SIGNERS === 'true'
        ? { sponsor: { sponsored_by_neynar: true } }
        : {}),
    });

    return {
      signerUuid: registered.signer_uuid,
      approvalUrl: registered.signer_approval_url!,
      qrCode: await toDataURL(registered.signer_approval_url!),
    };
  }

  async signerStatus(
    signerUuid: string
  ): Promise<{ status: string; code?: string }> {
    const signer = await client.lookupSigner({ signerUuid });
    if (signer.status !== 'approved') {
      return { status: signer.status };
    }

    const {
      users: [user],
    } = await client.fetchBulkUsers({ fids: [signer.fid!] });

    return {
      status: signer.status,
      code: Buffer.from(
        JSON.stringify({
          signer_uuid: signerUuid,
          fid: signer.fid,
          username: user.username,
          display_name: user.display_name,
          pfp_url: user.pfp_url,
        })
      ).toString('base64'),
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const data = JSON.parse(Buffer.from(params.code, 'base64').toString());
    return {
      id: String(data.fid),
      name: data.display_name,
      accessToken: data.signer_uuid,
      refreshToken: '',
      expiresIn: dayjs().add(200, 'year').unix() - dayjs().unix(),
      picture: data?.pfp_url || '',
      username: data.username,
    };
  }

  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FarcasterDto>[]
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const ids: { releaseURL: string; postId: string }[] = [];

    const channels =
      !firstPost?.settings?.subreddit ||
      firstPost?.settings?.subreddit.length === 0
        ? [undefined]
        : firstPost?.settings?.subreddit;

    for (const channel of channels) {
      const data = await client.publishCast({
        embeds:
          firstPost?.media?.map((media) => ({
            url: media.path,
          })) || [],
        signerUuid: accessToken,
        text: firstPost.message,
        ...(channel?.value?.id ? { channelId: channel?.value?.id } : {}),
      });

      ids.push({
        // @ts-ignore
        releaseURL: `https://warpcast.com/${data.cast.author.username}/${data.cast.hash}`,
        postId: data.cast.hash,
      });
    }

    return [
      {
        id: firstPost.id,
        postId: ids.map((p) => p.postId).join(','),
        releaseURL: ids.map((p) => p.releaseURL).join(','),
        status: 'published',
      },
    ];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails<FarcasterDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [commentPost] = postDetails;
    const ids: { releaseURL: string; postId: string }[] = [];

    // postId can be comma-separated if posted to multiple channels
    const parentIds = (lastCommentId || postId).split(',');

    for (const parentHash of parentIds) {
      const data = await client.publishCast({
        embeds:
          commentPost?.media?.map((media) => ({
            url: media.path,
          })) || [],
        signerUuid: accessToken,
        text: commentPost.message,
        parent: parentHash,
      });

      ids.push({
        // @ts-ignore
        releaseURL: `https://warpcast.com/${data.cast.author.username}/${data.cast.hash}`,
        postId: data.cast.hash,
      });
    }

    return [
      {
        id: commentPost.id,
        postId: ids.map((p) => p.postId).join(','),
        releaseURL: ids.map((p) => p.releaseURL).join(','),
        status: 'published',
      },
    ];
  }

  // A release id can be set by the user and each cast in it costs a Neynar call
  // on the operator's key, so the analytics of one post read at most this many
  private static readonly FARCASTER_MAX_ANALYTICS_CASTS = 20;

  async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string,
    date: number
  ): Promise<AnalyticsData[]> {
    const today = dayjs().format('YYYY-MM-DD');

    try {
      // postId can be comma-separated if posted to multiple channels
      const hashes = postId
        .split(',', FarcasterProvider.FARCASTER_MAX_ANALYTICS_CASTS)
        .map((p) => p.trim())
        .filter((p) => /^0x[0-9a-f]{40}$/i.test(p));

      if (!hashes.length) {
        return [];
      }

      // One lookup per hash: Neynar bills 2 credits for a single cast and 50
      // for the bulk endpoint, and a post rarely has more than a few hashes
      const casts = (
        await Promise.all(
          hashes.map(async (hash) => {
            try {
              const { cast } = await client.lookupCastByHashOrUrl({
                identifier: hash,
                type: 'hash',
              });
              return cast;
            } catch (err: any) {
              // A cast deleted from one channel must not hide the others
              console.error(
                'Error fetching Farcaster post analytics:',
                err?.cause?.code || err?.message || err
              );
              return undefined;
            }
          })
        )
      ).filter((cast) => !!cast);

      if (casts.length === 0) {
        return [];
      }

      const totals = casts.reduce(
        (all, cast) => ({
          likes: all.likes + (cast.reactions?.likes_count || 0),
          recasts: all.recasts + (cast.reactions?.recasts_count || 0),
          replies: all.replies + (cast.replies?.count || 0),
        }),
        { likes: 0, recasts: 0, replies: 0 }
      );

      return [
        {
          label: 'Likes',
          percentageChange: 0,
          data: [{ total: String(totals.likes), date: today }],
        },
        {
          label: 'Recasts',
          percentageChange: 0,
          data: [{ total: String(totals.recasts), date: today }],
        },
        {
          label: 'Replies',
          percentageChange: 0,
          data: [{ total: String(totals.replies), date: today }],
        },
      ];
    } catch (err: any) {
      console.error(
        'Error fetching Farcaster post analytics:',
        err?.cause?.code || err?.message || err
      );
      return [];
    }
  }

  @Tool({
    description: 'Search channels',
    dataSchema: [{ key: 'word', type: 'string', description: 'Search word' }],
    mcp: {
      title: 'Search Channels',
      name: 'channelsSearch',
      description:
        'Search the Farcaster channels a cast can be posted to',
    },
  })
  async subreddits(
    accessToken: string,
    data: any,
    id: string,
    integration: Integration
  ) {
    const search = await client.searchChannels({
      q: data.word,
      limit: 10,
    });

    return search.channels.map((p) => {
      return {
        title: p.name,
        name: p.name,
        id: p.id,
      };
    });
  }
}
