'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronsUpDown, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';

// Modern countries (ISO 3166-1) — common genealogy countries first, then alphabetical
const MODERN_COUNTRIES = [
  'United States', 'United Kingdom', 'Canada', 'Australia', 'Germany', 'France',
  'Ireland', 'Italy', 'Poland', 'Sweden', 'Norway', 'Denmark', 'Netherlands',
  'Russia', 'Ukraine', 'Spain', 'Portugal', 'Mexico', 'Brazil', 'Argentina',
  'South Africa', 'New Zealand', 'Austria', 'Belgium', 'Czech Republic',
  'Finland', 'Greece', 'Hungary', 'Iceland', 'Israel', 'Japan', 'Latvia',
  'Lithuania', 'Luxembourg', 'Romania', 'Slovakia', 'Slovenia', 'Switzerland',
  'Turkey', 'China', 'India', 'Philippines', 'Vietnam', 'South Korea',
  'Thailand', 'Indonesia', 'Malaysia', 'Egypt', 'Nigeria', 'Kenya', 'Ghana',
  'Ethiopia', 'Colombia', 'Peru', 'Chile', 'Cuba', 'Jamaica', 'Trinidad and Tobago',
  'Belarus', 'Moldova', 'Georgia', 'Armenia', 'Azerbaijan', 'Kazakhstan',
  'Uzbekistan', 'Croatia', 'Serbia', 'Bosnia and Herzegovina', 'Montenegro',
  'North Macedonia', 'Albania', 'Bulgaria', 'Estonia',
] as const;

// Historical countries/territories relevant to genealogy
const HISTORICAL_COUNTRIES = [
  'USSR (Soviet Union)',
  'Russian Empire',
  'Austria-Hungary',
  'Ottoman Empire',
  'Prussia',
  'Kingdom of Poland',
  'Czechoslovakia',
  'Yugoslavia',
  'East Germany (DDR)',
  'West Germany (BRD)',
  'Mandatory Palestine',
  'British India',
  'Dutch East Indies',
  'French Indochina',
  'Rhodesia',
  'Siam',
  'Persia',
  'Ceylon',
  'Burma',
  'Galicia',
  'Bessarabia',
  'Pale of Settlement',
  'Congress Poland',
  'Grand Duchy of Lithuania',
  'Kingdom of Hungary',
  'Bohemia',
  'Moravia',
  'Transylvania',
  'Silesia',
  'Courland',
  'Livonia',
] as const;

export interface PlaceValue {
  city: string;
  country: string;
}

interface PlaceInputProps {
  /** Hidden input name for form submission (e.g. "birthPlace") */
  name: string;
  /** Label text */
  label: string;
  value: PlaceValue;
  onChange: (value: PlaceValue) => void;
  disabled?: boolean;
  /** id for the place text input; the label points at it */
  id?: string;
  className?: string;
}

/** Split a stored place string ("Poltava, Russian Empire") into place and country. */
export function parsePlaceValue(value: string | null | undefined): PlaceValue {
  if (!value) return { city: '', country: '' };
  // Try to match last segment against known countries
  const parts = value.split(',').map((s) => s.trim());
  if (parts.length >= 2) {
    const lastPart = parts[parts.length - 1];
    const allCountries = [...MODERN_COUNTRIES, ...HISTORICAL_COUNTRIES];
    const match = allCountries.find((c) => c.toLowerCase() === lastPart.toLowerCase());
    if (match) return { city: parts.slice(0, -1).join(', '), country: match };
  }
  return { city: value, country: '' };
}

/** The stored string: "place, country", either part alone, or ''. */
export function formatPlaceValue({ city, country }: PlaceValue): string {
  const c = city.trim();
  return country ? (c ? `${c}, ${country}` : country) : c;
}

function CountryList({ country, onPick }: { country: string; onPick: (c: string) => void }) {
  const t = useTranslations('persons.editor');
  const item = (c: string) => (
    <CommandItem key={c} value={c} onSelect={() => onPick(c)} className="max-md:min-h-11">
      <Check className={cn('mr-2 size-4', country === c ? 'opacity-100' : 'opacity-0')} />
      {c}
    </CommandItem>
  );
  return (
    <Command>
      <CommandInput placeholder={t('countrySearch')} />
      <CommandList className="max-md:max-h-[55dvh]">
        <CommandEmpty>{t('countryEmpty')}</CommandEmpty>
        {country && (
          <CommandGroup>
            <CommandItem value="__clear__" onSelect={() => onPick('')} className="max-md:min-h-11">
              <X className="mr-2 size-4 text-muted-foreground" />
              {t('countryClear')}
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading={t('countryModern')}>{MODERN_COUNTRIES.map(item)}</CommandGroup>
        <CommandGroup heading={t('countryHistorical')}>{HISTORICAL_COUNTRIES.map(item)}</CommandGroup>
      </CommandList>
    </Command>
  );
}

export function PlaceInput({ name, label, value, onChange, disabled, id, className }: PlaceInputProps) {
  const t = useTranslations('persons.editor');
  const isMobile = useIsMobile();
  const autoId = useId();
  const inputId = id ?? autoId;
  const [open, setOpen] = useState(false);
  const { city, country } = value;

  function pick(next: string) {
    onChange({ city, country: next });
    setOpen(false);
  }

  const trigger = (
    <Button
      type="button"
      variant="outline"
      role="combobox"
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-label={country ? `${label}: ${country}` : t('countryPlaceholder')}
      disabled={disabled}
      onClick={isMobile ? () => setOpen(true) : undefined}
      className={cn('w-full justify-between font-normal', !country && 'text-muted-foreground')}
    >
      {country || t('countryPlaceholder')}
      <ChevronsUpDown className="ml-auto size-4 shrink-0 opacity-50" />
    </Button>
  );

  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={inputId}>{label}</Label>
      <input type="hidden" name={name} value={formatPlaceValue(value)} />

      <Input
        id={inputId}
        placeholder={t('placePlaceholder')}
        value={city}
        onChange={(e) => onChange({ city: e.target.value, country })}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="next"
      />

      {/* Phones get a bottom sheet: a popover under the field would sit
          behind the keyboard as soon as the search box takes focus. */}
      {isMobile ? (
        <>
          {trigger}
          <Drawer open={open} onOpenChange={setOpen}>
            <DrawerContent aria-describedby={undefined}>
              <DrawerHeader className="pb-1">
                <DrawerTitle>{t('countryPlaceholder')}</DrawerTitle>
              </DrawerHeader>
              <div className="px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <CountryList country={country} onPick={pick} />
              </div>
            </DrawerContent>
          </Drawer>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
            <CountryList country={country} onPick={pick} />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
