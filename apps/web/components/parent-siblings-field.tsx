'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { PersonListItem } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';

import { Checkbox } from '@/components/ui/checkbox';

/** `hasParent`: already has a parent the others don't share. */
type Sibling = PersonListItem & { hasParent?: boolean };

interface ParentSiblings {
  /** False until the siblings are known; hold the submit until then. */
  ready: boolean;
  siblings: Sibling[];
  checkedIds: string[];
  toggle: (id: string) => void;
}

const NONE: Sibling[] = [];

/**
 * Siblings who can get the same new parent as `personId`. All are checked to
 * start with, except those who already have a parent of their own.
 * `personId: null` turns it off (the relation being added is not a parent).
 */
export function useParentSiblings(personId: string | null, familyId?: string): ParentSiblings {
  const key = personId && `${personId}:${familyId ?? ''}`;
  const [loaded, setLoaded] = useState<{ key: string; siblings: Sibling[] } | null>(null);
  const [uncheckedIds, setUncheckedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!key || !personId) return;
    let stale = false;
    const query = familyId ? `?familyId=${encodeURIComponent(familyId)}` : '';
    fetch(`/api/persons/${personId}/siblings${query}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { siblings: Sibling[] }) => data.siblings)
      // Without the list nobody can be asked about, so only this person changes.
      .catch(() => NONE)
      .then((siblings) => {
        if (stale) return;
        setLoaded({ key, siblings });
        setUncheckedIds(siblings.filter((s) => s.hasParent).map((s) => s.id));
      });
    return () => { stale = true; };
  }, [key, personId, familyId]);

  const toggle = useCallback((id: string) => {
    setUncheckedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }, []);

  const siblings = loaded?.key === key ? loaded.siblings : NONE;
  return {
    ready: !key || loaded?.key === key,
    siblings,
    checkedIds: siblings.map((s) => s.id).filter((id) => !uncheckedIds.includes(id)),
    toggle,
  };
}

interface ParentSiblingsFieldProps extends Pick<ParentSiblings, 'siblings' | 'checkedIds' | 'toggle'> {
  /** Who gets the parent in any case. */
  personName: string;
}

/** Checklist of the siblings who get the same parent. Renders nothing when the
 *  person has none. */
export function ParentSiblingsField({ siblings, checkedIds, toggle, personName }: ParentSiblingsFieldProps) {
  const t = useTranslations('persons.relatives.sameParent');
  const tDetail = useTranslations('persons.detail');
  const locale = useLocale();
  if (siblings.length === 0) return null;
  return (
    <fieldset className="space-y-1.5 rounded-lg border px-3 pt-1 pb-3">
      <legend className="px-1 text-xs font-medium">{t('legend', { name: personName })}</legend>
      <div className="max-h-40 space-y-0.5 overflow-y-auto">
        {siblings.map((s) => (
          <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-1 text-sm hover:bg-muted md:min-h-8">
            <Checkbox checked={checkedIds.includes(s.id)} onCheckedChange={() => toggle(s.id)} />
            <span className="min-w-0 truncate">{`${s.givenName} ${s.surname}`.trim() || t('unnamed')}</span>
            {(s.birthDate || s.hasParent) && (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {[
                  s.hasParent && t('hasParent'),
                  s.birthDate && tDetail('born', { date: formatGenealogicalDate(s.birthDate, locale) }),
                ].filter(Boolean).join(' · ')}
              </span>
            )}
          </label>
        ))}
      </div>
      <p className="px-1 text-xs text-muted-foreground">{t('hint')}</p>
    </fieldset>
  );
}
