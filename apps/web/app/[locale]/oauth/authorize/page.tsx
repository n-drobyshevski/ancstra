import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { isExperimentalFeatureEnabled } from '@ancstra/auth';
import { auth } from '@/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { getCentralDb } from '@/lib/db-singleton';
import { publicOrigin, redirectWithParams, validateAuthorizeRequest } from '@/lib/mcp/oauth';
import { routing, type Locale } from '@/i18n/routing';
import { approveAuthorization, denyAuthorization } from './actions';

interface AuthorizePageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: AuthorizePageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth.oauthConsent' });
  return { title: t('pageTitle'), robots: { index: false } };
}

function toQuery(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') out.set(k, v);
    else if (Array.isArray(v) && v[0] !== undefined) out.set(k, v[0]);
  }
  return out;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md">{children}</Card>
    </div>
  );
}

/**
 * OAuth consent screen for MCP clients such as the claude.ai connector
 * (ADR-020). Signed-out users go to /login and come back here.
 */
async function AuthorizeContent({ params, searchParams }: AuthorizePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('auth.oauthConsent');
  const query = toQuery(await searchParams);

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    const prefix = locale === routing.defaultLocale ? '' : `/${locale}`;
    const back = `${prefix}/oauth/authorize?${query.toString()}`;
    redirect(`${prefix}/login?callbackUrl=${encodeURIComponent(back)}`);
  }

  const db = await getCentralDb();
  const result = await validateAuthorizeRequest(db, query, publicOrigin());
  if (!result.ok && result.redirectable) {
    redirect(
      redirectWithParams(result.redirectUri, {
        error: result.error,
        error_description: result.message,
        state: result.state,
      }),
    );
  }
  if (!result.ok) {
    return (
      <Shell>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <TriangleAlert className="size-5 text-destructive" aria-hidden />
            {t('invalidTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{result.message}</p>
        </CardContent>
      </Shell>
    );
  }

  const { request } = result;
  const enabled = await isExperimentalFeatureEnabled(db, userId, 'claudeConnector');
  const returnHost = new URL(request.redirectUri).host;
  const asksPromote = request.scopes.includes('promote');
  const asksTreeEdit = request.scopes.includes('tree:edit');

  if (!enabled) {
    return (
      <Shell>
        <CardHeader>
          <CardTitle className="text-lg">{t('disabledTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>{t('disabledBody')}</p>
        </CardContent>
        <CardFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <form action={denyAuthorization}>
            <input type="hidden" name="query" value={query.toString()} />
            <Button type="submit" variant="ghost" className="w-full sm:w-auto">
              {t('cancel')}
            </Button>
          </form>
          <Button asChild className="w-full sm:w-auto">
            <Link href="/settings/labs">{t('openLabs')}</Link>
          </Button>
        </CardFooter>
      </Shell>
    );
  }

  return (
    <Shell>
      <form action={approveAuthorization}>
        <input type="hidden" name="query" value={query.toString()} />
        <CardHeader className="space-y-2">
          <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="size-5" aria-hidden />
          </div>
          <CardTitle className="text-lg leading-snug">
            {t('title', { client: request.client.clientName })}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {t('signedInAs', { email: session?.user?.email ?? '' })}
          </p>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="space-y-2">
            <p className="font-medium">{t('willBeAbleTo')}</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>{t('scopeRead')}</li>
              <li>{t('scopeResearch')}</li>
            </ul>
            <p className="text-muted-foreground">{t('scopeLimits')}</p>
          </div>

          {asksPromote ? (
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox id="allowPromote" name="allowPromote" className="mt-0.5" />
              <div className="space-y-1">
                <Label htmlFor="allowPromote" className="font-medium leading-snug">
                  {t('promoteLabel')}
                </Label>
                <p className="text-xs text-muted-foreground">{t('promoteHint')}</p>
              </div>
            </div>
          ) : null}

          {asksTreeEdit ? (
            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Checkbox id="allowTreeEdit" name="allowTreeEdit" className="mt-0.5" aria-describedby="allowTreeEdit-hint" />
              <div className="space-y-1">
                <Label htmlFor="allowTreeEdit" className="font-medium leading-snug">
                  {t('treeEditLabel')}
                </Label>
                <p id="allowTreeEdit-hint" className="text-xs text-muted-foreground">{t('treeEditHint')}</p>
              </div>
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">
            {t('returnTo', { host: returnHost })} {t('revokeHint')}
          </p>
        </CardContent>
        <CardFooter className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="submit"
            variant="ghost"
            formAction={denyAuthorization}
            className="h-11 w-full sm:h-9 sm:w-auto"
          >
            {t('deny')}
          </Button>
          <Button type="submit" className="h-11 w-full sm:h-9 sm:w-auto">
            {t('approve')}
          </Button>
        </CardFooter>
      </form>
    </Shell>
  );
}

// Session and query are request-time data: keep them inside Suspense so the
// route can stream under cacheComponents.
export default function AuthorizePage(props: AuthorizePageProps) {
  return (
    <Suspense fallback={<Shell><div className="h-72" aria-busy="true" /></Shell>}>
      <AuthorizeContent {...props} />
    </Suspense>
  );
}
