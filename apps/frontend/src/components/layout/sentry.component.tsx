'use client';

import { FC, ReactNode, useEffect } from 'react';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import {
  initializeSentryClient,
  reportInjectedReflect,
} from '@gitroom/react/sentry/initialize.sentry.client';
import { injectedReflect } from '@gitroom/frontend/components/layout/layout.context';

export const SentryComponent: FC<{ children: ReactNode }> = ({ children }) => {
  const { sentryDsn: dsn, environment } = useVariables();

  useEffect(() => {
    if (!dsn) {
      return;
    }

    initializeSentryClient(environment, dsn);
    reportInjectedReflect(injectedReflect);
  }, [dsn]);

  // Always render children - don't block the app
  return <>{children}</>;
};
