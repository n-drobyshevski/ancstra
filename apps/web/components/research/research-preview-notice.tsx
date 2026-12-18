import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Shown instead of a research page while the research preview is off. */
export async function ResearchPreviewNotice() {
  const t = await getTranslations('settings.labs.preview.notice');
  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-3 py-16">
      <FlaskConical className="size-6 text-muted-foreground" aria-hidden />
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-muted-foreground">{t('body')}</p>
      <Button asChild size="sm">
        <Link href="/settings/labs">{t('action')}</Link>
      </Button>
    </div>
  );
}
