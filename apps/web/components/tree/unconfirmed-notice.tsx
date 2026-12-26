'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { RoleGate } from '@/components/auth/role-gate';
import { cn } from '@/lib/utils';
import { RuleOutDialog, type RuleOutSubject } from './rule-out-dialog';
import { UnconfirmedBadge } from './unconfirmed-badge';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

interface UnconfirmedNoticeProps {
  personId: string;
  name: string;
  ruledOut?: { reason: string | null } | null;
  className?: string;
}

/** Says that someone is unconfirmed or not ours, with what can be decided about it. */
export function UnconfirmedNotice({ personId, name, ruledOut, className }: UnconfirmedNoticeProps) {
  const t = useTranslations('tree.unconfirmed');
  const { mark, bringBack, busy } = useUnconfirmedActions();
  const [asking, setAsking] = useState<RuleOutSubject | null>(null);
  const waiting = busy.has(personId);
  const action = (label: string, onClick: () => void) => (
    <button
      type="button"
      disabled={waiting}
      onClick={onClick}
      // The tap area reaches past the text to 44px on phones.
      className="relative rounded-sm text-[13px] font-medium text-primary underline-offset-2 outline-none after:absolute after:-inset-x-1.5 after:-inset-y-3 hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:after:hidden"
    >
      {label}
    </button>
  );
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      <UnconfirmedBadge ruledOut={Boolean(ruledOut)} />
      <RoleGate permission="person:edit">
        {ruledOut ? (
          action(t('notOurs.bringBack'), () => void bringBack([personId]))
        ) : (
          <>
            {action(t('confirm'), () => void mark([personId], false))}
            {action(t('notOurs.action'), () => setAsking({ ids: [personId], name }))}
          </>
        )}
      </RoleGate>
      {ruledOut?.reason && <p className="w-full text-sm wrap-break-word whitespace-pre-line">{ruledOut.reason}</p>}
      {ruledOut && <p className="w-full text-[13px] text-muted-foreground">{t('notOurs.personHint')}</p>}
      <RuleOutDialog subject={asking} onClose={() => setAsking(null)} />
    </div>
  );
}
