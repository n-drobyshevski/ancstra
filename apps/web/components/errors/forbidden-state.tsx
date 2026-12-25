'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { ErrorShell, type ErrorShellAction } from './error-shell';
import dynamic from 'next/dynamic';

// Every error and not-found boundary on a route is downloaded with the page,
// each with its own copy of this drawing. Loading the drawing only when the
// screen shows keeps it out of every normal page load.
const SealedScroll = dynamic(() => import('./illustrations/sealed-scroll').then((m) => m.SealedScroll), {
  loading: () => <div className="size-32 sm:size-40" />,
});

export type ForbiddenStateProps = {
  title?: React.ReactNode;
  description?: React.ReactNode;
  primaryAction?: ErrorShellAction;
  secondaryAction?: ErrorShellAction;
  digest?: string;
};

export function ForbiddenState({
  title,
  description,
  primaryAction,
  secondaryAction,
  digest,
}: ForbiddenStateProps) {
  const t = useTranslations('error-pages');
  return (
    <ErrorShell
      illustration={<SealedScroll className="size-32 sm:size-40" />}
      title={title ?? t('forbidden.title')}
      description={description ?? t('forbidden.description')}
      primaryAction={
        primaryAction ?? {
          label: t('actions.backToHome'),
          href: '/',
        }
      }
      secondaryAction={secondaryAction}
      digest={digest}
      referenceLabel={t('reference.label')}
    />
  );
}
