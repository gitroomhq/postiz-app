'use client';

import { FC, useCallback, useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { setCookie } from '@gitroom/frontend/components/layout/layout.context';
import { Button } from '@gitroom/react/form/button';
import { useConfirmDeleteAccount } from '@gitroom/frontend/components/settings/delete-account.component';

// Mounted only for a signed-in visitor: the confirmation loads the account info
const DeleteAccountLinkButton: FC<{
  token: string;
  onDeleted: () => void;
  onError: (message: string) => void;
}> = ({ token, onDeleted, onError }) => {
  const fetch = useFetch();
  const t = useT();
  const { isSecured } = useVariables();
  const confirmDelete = useConfirmDeleteAccount();
  const [deleting, setDeleting] = useState(false);

  const deleteAccount = useCallback(async () => {
    if (!(await confirmDelete())) {
      return;
    }

    setDeleting(true);
    const response = await fetch('/user/delete-account-link', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });

    if (response.status !== 200 && response.status !== 201) {
      const { message } = await response.json().catch(() => ({
        message: '',
      }));
      setDeleting(false);
      onError(message);
      return;
    }

    if (!isSecured) {
      setCookie('auth', '', -10);
    }
    onDeleted();
  }, [token, isSecured]);

  return (
    <Button
      onClick={deleteAccount}
      loading={deleting}
      className="!bg-red-700 rounded-[4px]"
    >
      {t('delete_account', 'Delete Account')}
    </Button>
  );
};

// Opened from the deletion link email, the link is checked again on delete
export const DeleteAccountLink: FC<{ token: string; logged: boolean }> = ({
  token,
  logged,
}) => {
  const fetch = useFetch();
  const t = useT();
  const [expires, setExpires] = useState('');
  const [error, setError] = useState('');
  const [state, setState] = useState<
    | 'loading'
    | 'confirm'
    | 'expired'
    | 'other_account'
    | 'deleted'
    | 'already_deleted'
    | 'error'
  >('loading');

  useEffect(() => {
    (async () => {
      const status = await fetch('/public/delete-account-link', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      if (status.ok && (await status.json()).deleted) {
        setState('already_deleted');
        return;
      }

      if (!logged) {
        window.location.href = `/auth/login?returnUrl=${encodeURIComponent(
          window.location.href
        )}`;
        return;
      }

      const response = await fetch('/user/delete-account-link/check', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      const data = response.ok ? await response.json() : {};
      if (data.valid) {
        setExpires(data.expires);
        setState('confirm');
        return;
      }
      setState(data.reason === 'other_account' ? 'other_account' : 'expired');
    })();
  }, [token, logged]);

  if (state === 'loading') {
    return <LoadingComponent />;
  }

  const expiredText = t(
    'deletion_link_expired',
    'This deletion link has expired or is not valid. You can delete your account yourself from Settings in the app, or contact support for a new deletion link.'
  );

  return (
    <div className="text-newTextColor fixed start-0 top-0 w-full h-full flex justify-center items-center p-[20px]">
      <div className="flex flex-col items-center gap-[16px] max-w-[420px] p-[24px] rounded-[12px] bg-newBgColorInner border border-newTableBorder text-center">
        {state === 'confirm' && (
          <>
            <div className="text-[14px]">
              {t(
                'deletion_link_valid_until',
                'This deletion link is valid until {{date}}. If it has expired, you can delete your account yourself from Settings in the app, or contact support for a new deletion link.',
                {
                  date: new Date(expires).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                  interpolation: { escapeValue: false },
                }
              )}
            </div>
            <DeleteAccountLinkButton
              token={token}
              onDeleted={() => setState('deleted')}
              onError={(message) => {
                setError(message);
                setState('error');
              }}
            />
          </>
        )}
        {state === 'already_deleted' && (
          <div className="text-[16px]">
            {t(
              'account_already_deleted',
              'This account has already been deleted.'
            )}
          </div>
        )}
        {state === 'deleted' && (
          <div className="text-[16px]">
            {t('account_deleted', 'Your account has been deleted.')}
          </div>
        )}
        {state !== 'confirm' &&
          state !== 'deleted' &&
          state !== 'already_deleted' && (
            <>
              <div className="text-[14px]">
                {state === 'other_account'
                  ? t(
                      'deletion_link_other_account',
                      'This deletion link belongs to another account. Log in to the account you want to delete and open the link again.'
                    )
                  : state === 'error'
                  ? error ||
                    t(
                      'could_not_delete_account',
                      'Could not delete your account'
                    )
                  : expiredText}
              </div>
              <Button
                onClick={() => (window.location.href = '/')}
                className="rounded-[4px]"
              >
                {t('go_to_dashboard', 'Go to dashboard')}
              </Button>
            </>
          )}
      </div>
    </div>
  );
};
