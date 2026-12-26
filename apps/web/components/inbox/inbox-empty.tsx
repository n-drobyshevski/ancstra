import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

/** Nothing is waiting at all: say what would appear here. */
export function InboxEmpty() {
  const t = useTranslations('inbox.empty');
  return (
    <div className="max-w-prose py-10">
      <h2 className="text-base font-medium">{t('title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('body')}</p>
      <Button variant="outline" asChild className="mt-4">
        <Link href="/research/threads">{t('threads')}</Link>
      </Button>
    </div>
  );
}
