'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { trpc } from '@/lib/trpc/client';
import { useExperimentalFeatures } from '@/hooks/use-experimental-features';
import { MCP_TOKEN_EXPIRY_DAYS, type McpTokenExpiryDays } from '@/lib/mcp/token-constants';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface CreatedToken {
  token: string;
  name: string;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const t = useTranslations('settings.labs.connector');
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">
          {value}
        </code>
        <Button type="button" variant="outline" size="icon" onClick={copy} aria-label={t('copy', { label })}>
          {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        </Button>
      </div>
    </div>
  );
}

/**
 * Personal access tokens for the MCP endpoint. Shown on the Labs page once
 * the `claudeConnector` experimental feature is on. A new token is shown in
 * full exactly once, together with the Claude Code command that uses it.
 */
export function ClaudeConnectorTokens() {
  const t = useTranslations('settings.labs.connector');
  const locale = useLocale();
  const { isEnabled, isLoading: featureLoading } = useExperimentalFeatures();
  const enabled = isEnabled('claudeConnector');
  const utils = trpc.useUtils();

  const tokens = trpc.mcpTokens.list.useQuery(undefined, { enabled });
  const [name, setName] = useState('Claude Code');
  const [expiry, setExpiry] = useState<McpTokenExpiryDays>(90);
  const [allowPromote, setAllowPromote] = useState(false);
  const [allowTreeEdit, setAllowTreeEdit] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; name: string } | null>(null);

  const create = trpc.mcpTokens.create.useMutation({
    onSuccess: (result) => {
      setCreated({ token: result.token, name: result.name });
      setAllowPromote(false);
      setAllowTreeEdit(false);
      utils.mcpTokens.list.invalidate();
    },
    onError: (err) => toast.error(err.message || t('createFailed')),
  });

  const revoke = trpc.mcpTokens.revoke.useMutation({
    onSuccess: () => {
      toast.success(t('revoked'));
      utils.mcpTokens.list.invalidate();
    },
    onError: () => toast.error(t('revokeFailed')),
    onSettled: () => setRevokeTarget(null),
  });

  if (featureLoading || !enabled) return null;

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const endpoint = typeof window === 'undefined' ? '/api/mcp' : `${window.location.origin}/api/mcp`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('heading')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-3 rounded-md border bg-muted/30 p-4" aria-labelledby="connector-app-heading">
          <div className="space-y-1">
            <h3 id="connector-app-heading" className="text-sm font-medium">{t('appHeading')}</h3>
            <p className="text-sm text-muted-foreground">{t('appSteps')}</p>
          </div>
          <CopyField label={t('appUrlLabel')} value={endpoint} />
        </section>

        <h3 className="text-sm font-medium">{t('codeHeading')}</h3>
        {created ? (
          <div className="space-y-4 rounded-md border p-4" role="status">
            <div>
              <p className="font-medium">{t('createdTitle', { name: created.name })}</p>
              <p className="text-sm text-muted-foreground">{t('createdHint')}</p>
            </div>
            <CopyField
              label={t('commandLabel')}
              value={`claude mcp add --transport http ancstra ${endpoint} --header "Authorization: Bearer ${created.token}"`}
            />
            <CopyField label={t('tokenLabel')} value={created.token} />
            <Button type="button" onClick={() => setCreated(null)}>{t('done')}</Button>
          </div>
        ) : (
          <form
            className="grid gap-4 sm:grid-cols-[1fr_10rem]"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate({
                name,
                expiresInDays: expiry,
                scopes: [...(allowPromote ? (['promote'] as const) : []), ...(allowTreeEdit ? (['tree:edit'] as const) : [])],
              });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="mcp-token-name">{t('nameLabel')}</Label>
              <Input
                id="mcp-token-name"
                value={name}
                maxLength={60}
                required
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mcp-token-expiry">{t('expiryLabel')}</Label>
              <Select value={String(expiry)} onValueChange={(v) => setExpiry(Number(v) as McpTokenExpiryDays)}>
                <SelectTrigger id="mcp-token-expiry" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MCP_TOKEN_EXPIRY_DAYS.map((d) => (
                    <SelectItem key={d} value={String(d)}>{t('expiryDays', { days: d })}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-start gap-3 sm:col-span-2">
              <Checkbox
                id="mcp-token-promote"
                checked={allowPromote}
                onCheckedChange={(v) => setAllowPromote(v === true)}
                className="mt-0.5"
              />
              <div>
                <Label htmlFor="mcp-token-promote">{t('promoteLabel')}</Label>
                <p className="text-xs text-muted-foreground mt-1">{t('promoteHint')}</p>
              </div>
            </div>
            <div className="flex items-start gap-3 sm:col-span-2">
              <Checkbox
                id="mcp-token-tree-edit"
                checked={allowTreeEdit}
                onCheckedChange={(v) => setAllowTreeEdit(v === true)}
                aria-describedby="mcp-token-tree-edit-hint"
                className="mt-0.5"
              />
              <div>
                <Label htmlFor="mcp-token-tree-edit">{t('treeEditLabel')}</Label>
                <p id="mcp-token-tree-edit-hint" className="text-xs text-muted-foreground mt-1">{t('treeEditHint')}</p>
              </div>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={create.isPending || name.trim().length === 0}>
                {create.isPending ? t('creating') : t('create')}
              </Button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-medium">{t('listHeading')}</h3>
          {tokens.isLoading ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : tokens.isError ? (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-destructive">{t('loadFailed')}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => tokens.refetch()}>
                {t('retry')}
              </Button>
            </div>
          ) : tokens.data && tokens.data.length > 0 ? (
            <ul className="divide-y rounded-md border">
              {tokens.data.map((tok) => (
                <li key={tok.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{tok.name}</span>
                      {tok.connectedApp ? (
                        <Badge variant="secondary">{t('connectedAppBadge')}</Badge>
                      ) : (
                        <code className="font-mono text-xs text-muted-foreground">{tok.tokenPrefix}…</code>
                      )}
                      {tok.scopes.includes('promote') && <Badge variant="outline">{t('promoteBadge')}</Badge>}
                      {tok.scopes.includes('tree:edit') && <Badge variant="outline">{t('treeEditBadge')}</Badge>}
                      {tok.expired && <Badge variant="secondary">{t('expiredBadge')}</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {tok.lastUsedAt
                        ? t('lastUsed', { date: dateFormat.format(new Date(tok.lastUsedAt)) })
                        : t('neverUsed')}
                      {' · '}
                      {t('expires', { date: dateFormat.format(new Date(tok.expiresAt)) })}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setRevokeTarget({ id: tok.id, name: tok.name })}
                  >
                    {t('revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('empty')}</p>
          )}
        </div>
      </CardContent>

      <AlertDialog open={revokeTarget !== null} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('revokeTitle', { name: revokeTarget?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('revokeBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={revoke.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (revokeTarget) revoke.mutate({ id: revokeTarget.id });
              }}
            >
              {t('revoke')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
