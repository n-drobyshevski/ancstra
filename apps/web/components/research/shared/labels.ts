import { useTranslations } from 'next-intl';

type FactTypeKey = 'name';
type SexKey = 'U';

/** Readable names of fact types; an unknown type is shown as it is stored. */
export function useFactTypeLabel(): (type: string) => string {
  const t = useTranslations('research.factType');
  return (type) => (t.has(type as FactTypeKey) ? t(type as FactTypeKey) : type.replace(/_/g, ' '));
}

/** The value of a fact as text: only `sex` is stored as a code. */
export function useFactValue(): (type: string, value: string) => string {
  const t = useTranslations('research.sexValue');
  return (type, value) => (type === 'sex' && t.has(value as SexKey) ? t(value as SexKey) : value);
}

/** "1850–1910", "b. 1850", "d. 1910" or nothing. */
export function useLifespan(): (p: { birthYear: number | null; deathYear: number | null }) => string {
  const t = useTranslations('research.person');
  return ({ birthYear, deathYear }) => {
    if (birthYear && deathYear) return `${birthYear}–${deathYear}`;
    if (birthYear) return t('born', { year: String(birthYear) });
    return deathYear ? t('died', { year: String(deathYear) }) : '';
  };
}
