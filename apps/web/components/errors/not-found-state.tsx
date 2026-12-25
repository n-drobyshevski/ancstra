'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { ErrorShell, type ErrorShellAction } from './error-shell';
import dynamic from 'next/dynamic';

// Every error and not-found boundary on a route is downloaded with the page,
// each with its own copy of this drawing. Loading the drawing only when the
// screen shows keeps it out of every normal page load.
const BrokenBranch = dynamic(() => import('./illustrations/broken-branch').then((m) => m.BrokenBranch), {
  loading: () => <div className="size-32 sm:size-40" />,
});

export type NotFoundStateProps = {
  title?: React.ReactNode;
  description?: React.ReactNode;
  primaryAction?: ErrorShellAction;
  secondaryAction?: ErrorShellAction;
  digest?: string;
};

export function NotFoundState({
  title,
  description,
  primaryAction,
  secondaryAction,
  digest,
}: NotFoundStateProps) {
  const t = useTranslations('error-pages');
  return (
    <ErrorShell
      illustration={<BrokenBranch className="size-32 sm:size-40" />}
      title={title ?? t('notFound.title')}
      description={description ?? t('notFound.description')}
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
