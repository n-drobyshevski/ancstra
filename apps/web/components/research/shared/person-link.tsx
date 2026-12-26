import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { useLifespan } from './labels';

interface PersonLinkProps {
  person: { id: string; name: string | null; birthYear?: number | null; deathYear?: number | null; inTree?: boolean };
  className?: string;
}

/** A person's name and years, linked to their page while they are in the tree. */
export function PersonLink({ person, className }: PersonLinkProps) {
  const t = useTranslations('research.person');
  const lifespan = useLifespan();
  const years = lifespan({ birthYear: person.birthYear ?? null, deathYear: person.deathYear ?? null });
  const name = person.name ?? t('unnamed');
  const note = person.inTree === false ? t('removed') : years;
  return (
    <span className={className}>
      {person.inTree === false
        ? name
        : (
          <Link href={`/persons/${person.id}`} className={cn(textLink, 'text-foreground')}>{name}</Link>
        )}
      {note && <span className="font-normal text-muted-foreground"> <span className="whitespace-nowrap">({note})</span></span>}
    </span>
  );
}

/** Links inside text: underlined, so they do not rely on colour. */
export const textLink =
  'rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring';
