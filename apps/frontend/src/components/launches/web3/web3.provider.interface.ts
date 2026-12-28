export interface Web3ProviderInterface {
  onComplete: (code: string, state: string) => void;
  nonce: string;
}

export interface Web3ReconnectInterface extends Web3ProviderInterface {
  account: string;
}
