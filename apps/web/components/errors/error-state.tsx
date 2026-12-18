'use client';

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { ErrorShell, type ErrorShellAction } from './error-shell';
import dynamic from 'next/dynamic';

// Every error and not-found boundary on a route is downloaded with the page,
// each with its own copy of this drawing. Loading the drawing only when the
// screen shows keeps it out of every normal page load.
const SpilledInkwell = dynamic(() => import('./illustrations/spilled-inkwell').then((m) => m.SpilledInkwell), {
  loading: () => <div className="size-32 sm:size-40" />,
});

export type ErrorStateProps = {
  title?: React.ReactNode;
  description?: React.ReactNode;
  primaryAction?: ErrorShellAction;
  secondaryAction?: ErrorShellAction;
  digest?: string;
};

export function ErrorState({
  title,
  description,
  primaryAction,
  secondaryAction,
  digest,
}: ErrorStateProps) {
  const t = useTranslations('error-pages');
  return (
    <ErrorShell
      illustration={<SpilledInkwell className="size-32 sm:size-40" />}
      title={title ?? t('generic.title')}
      description={description ?? t('generic.description')}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
      digest={digest}
      referenceLabel={t('reference.label')}
    />
  );
}
