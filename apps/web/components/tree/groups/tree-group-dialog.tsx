'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, MapPin, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import type { PersonListItem } from '@ancstra/shared';
import { normalizeName } from '@ancstra/shared/name-normalize';
import type { TreeGroupColor, TreeGroupKind } from '@ancstra/db';
import { trpc } from '@/lib/trpc/client';
import { searchPersons } from '@/lib/tree/person-search';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { GroupColorPicker } from './group-color-picker';
import { GROUP_COLORS } from './group-colors';
import type { TreeGroup, TreeGroupsApi } from './use-tree-groups';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: TreeGroupsApi;
  persons: readonly PersonListItem[];
  /** Edit this group; null/undefined creates one. */
  editing?: TreeGroup | null;
  /** People to start a new group with (from the context menu). */
  initialPersonIds?: readonly string[];
}

const NAME_MAX = 80;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function TreeGroupDialog(props: Props) {
  // Remount the form whenever the dialog opens so its state starts from the right group.
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <DialogBody key={props.editing?.id ?? 'new'} {...props} />}
    </Dialog>
  );
}

function DialogBody({ onOpenChange, api, persons, editing, initialPersonIds }: Props) {
  const t = useTranslations('tree.groups.dialog');
  const tg = useTranslations('tree.groups');
  const ids = { name: useId(), colour: useId(), kind: useId(), place: useId(), people: useId() };

  const [name, setName] = useState(editing?.name ?? '');
  const [color, setColor] = useState<TreeGroupColor>(editing?.color ?? GROUP_COLORS[api.groups.length % GROUP_COLORS.length]);
  const [kind, setKind] = useState<TreeGroupKind>(editing?.kind ?? (initialPersonIds?.length ? 'manual' : 'place'));
  const [placeQuery, setPlaceQuery] = useState(editing?.placeQuery ?? '');
  const [picked, setPicked] = useState<string[]>(() => (editing?.kind === 'manual' ? editing.memberIds : [...(initialPersonIds ?? [])]));
  const [peopleQuery, setPeopleQuery] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const isEdit = !!editing;
  const debouncedPlace = useDebounced(placeQuery.trim(), 250);
  const preview = trpc.treeGroups.previewPlace.useQuery(
    { placeQuery: debouncedPlace },
    { enabled: kind === 'place' && debouncedPlace.length > 0, staleTime: 15_000 },
  );
  const placeOptions = trpc.treeGroups.placeOptions.useQuery(undefined, { enabled: kind === 'place', staleTime: 60_000 });
  const suggestions = useMemo(() => {
    const q = normalizeName(placeQuery);
    const all = placeOptions.data ?? [];
    const list = q ? all.filter((o) => normalizeName(o.place).includes(q) && normalizeName(o.place) !== q) : all;
    return list.slice(0, 6);
  }, [placeOptions.data, placeQuery]);

  const byId = useMemo(() => new Map(persons.map((p) => [p.id, p])), [persons]);
  const results = useMemo(() => searchPersons(persons, peopleQuery, 12), [persons, peopleQuery]);

  const nameError = !name.trim() ? t('nameRequired') : name.trim().length > NAME_MAX ? t('nameTooLong') : null;
  const placeError = kind === 'place' && !placeQuery.trim() ? t('placeRequired') : null;
  const invalid = !!nameError || !!placeError;

  const togglePerson = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (invalid || busy) return;
    setBusy(true);
    try {
      if (editing) {
        await api.updateGroup(editing.id, {
          name: name.trim(),
          color,
          ...(editing.kind === 'place' ? { placeQuery: placeQuery.trim() } : {}),
        });
        if (editing.kind === 'manual') {
          const before = new Set(editing.memberIds);
          const now = new Set(picked);
          const add = picked.filter((id) => !before.has(id));
          const remove = editing.memberIds.filter((id) => !now.has(id));
          if (add.length) await api.addMembers(editing.id, add);
          if (remove.length) await api.removeMembers(editing.id, remove);
        }
      } else {
        const g = await api.createGroup({
          name: name.trim(),
          color,
          kind,
          ...(kind === 'place' ? { placeQuery: placeQuery.trim() } : { personIds: picked }),
        });
        // Marking people has its own message, with Undo; a second one would cover it.
        if (g.marked.length === 0) toast.success(tg('toasts.created', { name: g.name }));
      }
      onOpenChange(false);
    } catch {
      // The mutation's onError already toasted the server's message.
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <DialogHeader>
          <DialogTitle>{isEdit ? t('editTitle') : t('createTitle')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ids.name}>{t('name')}</Label>
          <Input
            id={ids.name}
            value={name}
            maxLength={NAME_MAX + 20}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('namePlaceholder')}
            aria-invalid={submitted && !!nameError}
            aria-describedby={submitted && nameError ? `${ids.name}-err` : undefined}
            autoFocus
          />
          {submitted && nameError && <p id={`${ids.name}-err`} className="text-xs text-destructive">{nameError}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <span id={ids.colour} className="text-sm font-medium leading-none">{t('colour')}</span>
          <GroupColorPicker value={color} onChange={setColor} labelledBy={ids.colour} />
        </div>

        {!isEdit && (
          <div className="flex flex-col gap-1.5">
            <span id={ids.kind} className="text-sm font-medium leading-none">{t('kind')}</span>
            <RadioGroup value={kind} onValueChange={(v) => setKind(v as TreeGroupKind)} aria-labelledby={ids.kind} className="gap-2">
              {(['place', 'manual'] as const).map((k) => (
                <label key={k} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm', kind === k && 'border-primary bg-primary/5')}>
                  <RadioGroupItem value={k} className="mt-0.5" />
                  <span className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 font-medium">
                      {k === 'place' ? <MapPin className="size-3.5" aria-hidden /> : <Users className="size-3.5" aria-hidden />}
                      {k === 'place' ? t('kindPlace') : t('kindManual')}
                    </span>
                    <span className="text-xs text-muted-foreground">{k === 'place' ? t('kindPlaceHint') : t('kindManualHint')}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </div>
        )}

        {kind === 'place' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.place}>{t('place')}</Label>
            <Input
              id={ids.place}
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder={t('placePlaceholder')}
              aria-invalid={submitted && !!placeError}
              aria-describedby={`${ids.place}-count`}
              autoComplete="off"
            />
            {submitted && placeError && <p className="text-xs text-destructive">{placeError}</p>}
            <p id={`${ids.place}-count`} className="min-h-4 text-xs text-muted-foreground" aria-live="polite">
              {debouncedPlace
                ? preview.data
                  ? t('matches', { count: preview.data.count })
                  : t('matchesLoading')
                : ''}
            </p>
            {suggestions.length > 0 && (
              <div role="group" aria-label={t('placeSuggestions')} className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s.place}
                    type="button"
                    onClick={() => setPlaceQuery(s.place)}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <MapPin className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{s.place}</span>
                    <span className="tabular-nums text-muted-foreground">{s.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.people}>{t('people')}</Label>
            <Input
              id={ids.people}
              type="search"
              value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)}
              placeholder={t('peopleSearch')}
              autoComplete="off"
            />
            {peopleQuery.trim() !== '' && (
              <ul className="max-h-40 overflow-y-auto rounded-md border" role="listbox" aria-multiselectable="true" aria-label={t('people')}>
                {results.length === 0 && <li className="px-2 py-1.5 text-xs text-muted-foreground">{t('peopleNone')}</li>}
                {results.map((p) => {
                  const on = picked.includes(p.id);
                  return (
                    <li key={p.id} role="option" aria-selected={on}>
                      <button
                        type="button"
                        onClick={() => togglePerson(p.id)}
                        className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                      >
                        <Check className={cn('size-3.5 shrink-0', on ? 'opacity-100' : 'opacity-0')} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{p.givenName} {p.surname}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-muted-foreground" aria-live="polite">{t('selected', { count: picked.length })}</p>
            {picked.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {picked.map((id) => {
                  const p = byId.get(id);
                  const label = p ? `${p.givenName} ${p.surname}`.trim() : id;
                  return (
                    <li key={id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">
                      <span className="max-w-40 truncate">{label}</span>
                      <button type="button" aria-label={t('remove', { name: label })} onClick={() => togglePerson(id)} className="rounded-full hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                        <X className="size-3" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{tg('cancel')}</Button>
          <Button type="submit" disabled={busy}>
            {busy ? t('saving') : isEdit ? t('save') : t('create')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
