import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { GitFork, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PublicLocaleSwitcher } from '@/components/auth/public-locale-switcher';
import type { Locale } from '@/i18n/routing';

// Public landing page. Signed-in users never see it: proxy.ts sends them
// from `/` to `/dashboard` before this renders, so the page stays static.
export default async function LandingPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('auth.landing');

  const features = [
    { key: 'tree', icon: GitFork },
    { key: 'ai', icon: Sparkles },
    { key: 'private', icon: ShieldCheck },
  ] as const;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-md bg-primary text-sm font-bold text-primary-foreground"
          >
            A
          </span>
          {t('brand')}
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          <div className="max-sm:hidden">
            <PublicLocaleSwitcher floating={false} />
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">{t('logIn')}</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup">{t('signUp')}</Link>
          </Button>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-12 sm:px-6 sm:py-20">
        <section className="max-w-2xl">
          <h1 className="text-balance text-4xl font-semibold tracking-tight sm:text-5xl">
            {t('headline')}
          </h1>
          <p className="mt-4 text-pretty text-base text-muted-foreground sm:text-lg">
            {t('lede')}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="max-md:h-11 px-5">
              <Link href="/signup">{t('ctaPrimary')}</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="max-md:h-11 px-5">
              <Link href="/login">{t('ctaSecondary')}</Link>
            </Button>
          </div>
        </section>

        <ul className="mt-16 grid gap-6 border-t pt-8 sm:grid-cols-3 sm:gap-8">
          {features.map(({ key, icon: Icon }) => (
            <li key={key}>
              <Icon className="size-5 text-primary" aria-hidden />
              <h2 className="mt-3 font-medium">{t(`features.${key}.title`)}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t(`features.${key}.body`)}</p>
            </li>
          ))}
        </ul>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-6 text-xs text-muted-foreground sm:px-6">
        <span>{t('footer')}</span>
        <div className="sm:hidden">
          <PublicLocaleSwitcher floating={false} />
        </div>
      </footer>
    </div>
  );
}
