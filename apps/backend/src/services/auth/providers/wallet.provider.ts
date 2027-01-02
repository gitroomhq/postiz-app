import {
  AuthProvider,
  AuthProviderAbstract,
} from '@gitroom/backend/services/auth/providers.interface';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import bs58 from 'bs58';
import nacl from 'tweetnacl';

function hexToUint8Array(hex) {
  if (hex.startsWith('0x')) {
    hex = hex.slice(2);
  }

  if (hex.length % 2 !== 0) {
    throw new Error('Invalid hex string. It must have an even length.');
  }

  const byteLength = hex.length / 2;
  const uint8Array = new Uint8Array(byteLength);

  for (let i = 0; i < byteLength; i++) {
    const byteHex = hex.substr(i * 2, 2);
    uint8Array[i] = parseInt(byteHex, 16);
  }

  return uint8Array;
}

@AuthProvider({ provider: 'WALLET' })
export class WalletProvider extends AuthProviderAbstract {
  // the wallet signs the state nonce, which pairs with the oauth_state cookie
  // set by /auth/oauth/WALLET and lives as long as it
  async generateLink(params: { publicKey: string; state: string }) {
    if (!params.publicKey) {
      return;
    }

    await ioRedis.set(`wallet:${params.publicKey}`, params.state, 'EX', 600);

    return params.state;
  }

  async getToken(code: string, _redirectUri?: string) {
    const { publicKey, challenge, signature } = JSON.parse(
      Buffer.from(code, 'base64').toString()
    );

    if (!publicKey || !challenge || !signature) {
      return '';
    }

    const redisGet = await ioRedis.get(`wallet:${publicKey}`);
    if (redisGet !== challenge) {
      return '';
    }

    const publicKeyUint8 = bs58.decode(publicKey);
    const messageUint8 = new TextEncoder().encode(challenge);
    const signatureUint8 = hexToUint8Array(signature);
    const isValid = nacl.sign.detached.verify(
      messageUint8,
      signatureUint8,
      publicKeyUint8
    );

    if (!isValid) {
      return '';
    }

    await ioRedis.del(`wallet:${publicKey}`);

    return publicKey;
  }

  // the public key comes from getToken, which checked the signature
  async getUser(publicKey: string) {
    if (bs58.decodeUnsafe(publicKey)?.length !== 32) {
      return {
        id: '',
        email: '',
      };
    }

    return {
      id: String(`wallet_${publicKey}`),
      email: String(`wallet_${publicKey}`),
    };
  }
}
