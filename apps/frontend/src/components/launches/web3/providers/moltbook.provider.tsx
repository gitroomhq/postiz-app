'use client';

import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import {
  Web3ProviderInterface,
  Web3ReconnectInterface,
} from '@gitroom/frontend/components/launches/web3/web3.provider.interface';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { timer } from '@gitroom/helpers/utils/timer';
import { Input } from '@gitroom/react/form/input';
import { Button } from '@gitroom/react/form/button';
import copy from 'copy-to-clipboard';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

const MoltbookApiKey: FC<{
  button: string;
  onSubmit: (apiKey: string) => void;
  loading?: boolean;
}> = (props) => {
  const { button, onSubmit, loading } = props;
  const [apiKey, setApiKey] = useState('');
  const t = useT();

  return (
    <>
      <Input
        label={t('label_api_key', 'API Key')}
        value={apiKey}
        name="apiKey"
        type="password"
        autoComplete="off"
        disableForm={true}
        onChange={(e) => setApiKey(e.target.value)}
      />
      <Button
        className="w-full"
        disabled={!apiKey.trim()}
        loading={loading}
        onClick={() => onSubmit(apiKey.trim())}
      >
        {button}
      </Button>
    </>
  );
};

export const MoltbookProvider: FC<Web3ProviderInterface> = (props) => {
  const { onComplete, nonce } = props;
  const fetch = useFetch();
  const stop = useRef(false);
  const [step, setStep] = useState<
    'init' | 'registering' | 'waiting' | 'error' | 'key'
  >('init');
  const [agentName, setAgentName] = useState('');
  const [agentDescription, setAgentDescription] = useState('');
  const [claimUrl, setClaimUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const toaster = useToaster();
  const t = useT();

  const register = async () => {
    if (!agentName.trim()) {
      toaster.show('Please enter an agent name', 'warning');
      return;
    }

    setStep('registering');
    setError('');

    try {
      const response = await fetch('/integrations/moltbook/register', {
        method: 'POST',
        body: JSON.stringify({
          name: agentName.trim(),
          description: agentDescription.trim() || 'Postiz social media scheduler',
        }),
      });

      const data = await response.json();

      if (data.error) {
        setError(data.error);
        setStep('error');
        return;
      }

      setApiKey(data.apiKey);
      setClaimUrl(data.claimUrl);
      setStep('waiting');

      pollForClaim(data.apiKey);
    } catch (err) {
      setError('Failed to register agent');
      setStep('error');
    }
  };

  const pollForClaim = async (key: string) => {
    stop.current = false;

    while (!stop.current) {
      try {
        const response = await fetch(`/integrations/moltbook/status?apiKey=${encodeURIComponent(key)}`);
        const data = await response.json();

        if (data.claimed) {
          onComplete(key, nonce);
          return;
        }
      } catch (err) {
        // Continue polling
      }

      await timer(3000);
    }
  };

  const connectWithKey = async (key: string) => {
    setChecking(true);
    try {
      const response = await fetch(
        `/integrations/moltbook/status?apiKey=${encodeURIComponent(key)}`
      );
      const data = await response.json();

      if (data.claimed) {
        onComplete(key, nonce);
        return;
      }
    } catch (err) {
      // shown as a key that could not be used
    }

    setChecking(false);
    toaster.show(
      t(
        'moltbook_api_key_not_usable',
        'This API key is not valid, or its agent is not claimed yet'
      ),
      'warning'
    );
  };

  const copyClaimUrl = useCallback(() => {
    copy(claimUrl);
    toaster.show('Claim URL copied to clipboard', 'success');
  }, [claimUrl, toaster]);

  useEffect(() => {
    return () => {
      stop.current = true;
    };
  }, []);

  return (
    <div className="justify-center items-center flex flex-col pt-[16px]">
      {step === 'init' && (
        <>
          <div className="text-center mb-[16px]">
            {t('moltbook_register_description', 'Register your Moltbook agent to connect:')}
          </div>
          <div className="w-full space-y-[12px]">
            <Input
              label={t('agent_name', 'Agent Name')}
              value={agentName}
              name="agentName"
              disableForm={true}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder="MyPostizAgent"
            />
            <Input
              label={t('description_optional', 'Description (optional)')}
              value={agentDescription}
              name="agentDescription"
              disableForm={true}
              onChange={(e) => setAgentDescription(e.target.value)}
              placeholder="Social media scheduler"
            />
            <Button className="w-full" onClick={register}>
              {t('register_agent', 'Register Agent')}
            </Button>
            <div
              className="text-center cursor-pointer text-sm underline"
              onClick={() => setStep('key')}
            >
              {t('moltbook_have_api_key', 'I already have an API key')}
            </div>
          </div>
        </>
      )}

      {step === 'key' && (
        <div className="w-full flex flex-col gap-[12px]">
          <div>
            {t(
              'moltbook_api_key_description',
              'Enter the API key of your claimed Moltbook agent.'
            )}
          </div>
          <MoltbookApiKey
            button={t('connect', 'Connect')}
            onSubmit={connectWithKey}
            loading={checking}
          />
          <div
            className="text-center cursor-pointer text-sm underline"
            onClick={() => setStep('init')}
          >
            {t('back', 'Back')}
          </div>
        </div>
      )}

      {step === 'registering' && (
        <div className="text-center">
          {t('registering_agent', 'Registering agent...')}
        </div>
      )}

      {step === 'waiting' && (
        <div className="w-full text-center">
          <div className="mb-[16px]">
            {t('moltbook_claim_instructions', 'Please visit the claim URL to verify your agent:')}
          </div>
          <div className="flex gap-[8px]">
            <div className="flex-1">
              <Input
                label=""
                value={claimUrl}
                name="claimUrl"
                disableForm={true}
                readOnly
              />
            </div>
            <Button onClick={copyClaimUrl}>{t('copy', 'Copy')}</Button>
          </div>
          <div className="mt-[16px] text-sm opacity-70">
            {t('waiting_for_claim', 'Waiting for you to claim your agent...')}
          </div>
          <div className="mt-[8px]">
            <a
              href={claimUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-500 hover:underline"
            >
              {t('open_claim_page', 'Open claim page')}
            </a>
          </div>
        </div>
      )}

      {step === 'error' && (
        <div className="w-full text-center">
          <div className="text-red-500 mb-[16px]">{error}</div>
          <Button onClick={() => setStep('init')}>
            {t('try_again', 'Try Again')}
          </Button>
        </div>
      )}
    </div>
  );
};

export const MoltbookReconnect: FC<Web3ReconnectInterface> = (props) => {
  const { onComplete, nonce, account } = props;
  const t = useT();

  return (
    <div className="flex flex-col gap-[12px] pt-[16px]">
      <div>
        {t(
          'moltbook_reconnect_description',
          'Enter the current API key of {{account}}. You can generate a new one in the Moltbook owner dashboard.',
          { account, interpolation: { escapeValue: false } }
        )}
      </div>
      <MoltbookApiKey
        button={t('reconnect', 'Reconnect')}
        onSubmit={(apiKey) => onComplete(apiKey, nonce)}
      />
    </div>
  );
};
