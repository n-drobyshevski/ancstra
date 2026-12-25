'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { OnlinePerson } from '@/lib/live/protocol';
import { getInitials } from '@/lib/initials';
import { cn } from '@/lib/utils';
import { useOnlinePeople } from './live-updates';
import { presenceColor } from './presence-marks';

function OnlineAvatar({ person }: { person: OnlinePerson }) {
  const color = presenceColor(person.color);
  return (
    <Avatar size="sm" className="after:hidden" style={person.avatarUrl ? { boxShadow: `0 0 0 2px ${color}` } : undefined}>
      {person.avatarUrl ? <AvatarImage src={person.avatarUrl} alt="" /> : null}
      <AvatarFallback className="font-medium text-(--presence-foreground)" style={{ backgroundColor: color }}>
        {getInitials(person.name)}
      </AvatarFallback>
    </Avatar>
  );
}

/**
 * Who else has this tree open, and which person each of them is looking at.
 * Shows nothing when the user is alone here.
 */
export function PeopleOnline({ persons, onJump, variant = 'toolbar' }: {
  /** The people of the tree this view has loaded, to name who is being looked at. */
  persons: readonly { id: string; givenName: string; surname: string }[];
  /** Shows a person of the tree. */
  onJump: (personId: string) => void;
  /** `mobile`: one picture with a count, at thumb size. */
  variant?: 'toolbar' | 'mobile';
}) {
  const t = useTranslations('tree.live');
  const people = useOnlinePeople();
  const [open, setOpen] = useState(false);
  const nameOf = useMemo(() => {
    const names = new Map(persons.map((p) => [p.id, `${p.givenName} ${p.surname}`.trim()]));
    return (id: string | null) => (id ? names.get(id) : undefined);
  }, [persons]);
  if (people.length === 0) return null;

  const mobile = variant === 'mobile';
  const shown = people.slice(0, mobile ? 1 : 3);
  const more = people.length - shown.length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`${t('online', { count: people.length })}: ${people.map((p) => p.name).join(', ')}`}
        className={cn(
          'flex shrink-0 items-center gap-1.5 rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
          mobile ? 'h-10 min-w-10 justify-center px-1.5' : 'h-7 px-1.5',
        )}
      >
        {shown.map((p) => <OnlineAvatar key={p.userId} person={p} />)}
        {more > 0 && <span className="text-xs tabular-nums text-muted-foreground">+{more}</span>}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 gap-1 p-2">
        <p className="px-2 py-1 text-xs text-muted-foreground">{t('online', { count: people.length })}</p>
        <ul className="max-h-72 overflow-y-auto">
          {people.map((p) => {
            // The field being edited says more than a second tab left open.
            const at = p.at.find((a) => a.field && nameOf(a.personId)) ?? p.at.find((a) => nameOf(a.personId));
            const person = at && nameOf(at.personId);
            const row = (
              <>
                <OnlineAvatar person={p} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {person ? t(at.field ? 'editingPerson' : 'viewingPerson', { person }) : t('onTree')}
                  </span>
                </span>
              </>
            );
            const layout = 'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left';
            return (
              <li key={p.userId}>
                {person && at.personId ? (
                  <button
                    type="button"
                    className={cn(layout, 'outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}
                    onClick={() => {
                      setOpen(false);
                      onJump(at.personId!);
                    }}
                  >
                    {row}
                  </button>
                ) : <div className={layout}>{row}</div>}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
