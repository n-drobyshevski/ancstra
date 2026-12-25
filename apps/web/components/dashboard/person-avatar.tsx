import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { PortraitOverInitials } from '@/components/photos/person-portrait';
import { cn } from '@/lib/utils';

const sexColors = {
  M: { bg: 'var(--sex-male-bg)', text: 'var(--sex-male)' },
  F: { bg: 'var(--sex-female-bg)', text: 'var(--sex-female)' },
  U: { bg: 'var(--sex-unknown-bg)', text: 'var(--sex-unknown)' },
} as const;

interface PersonAvatarProps {
  personId: string;
  givenName: string;
  surname: string;
  sex: 'M' | 'F' | 'U';
  className?: string;
}

export function PersonAvatar({ personId, givenName, surname, sex, className }: PersonAvatarProps) {
  const colors = sexColors[sex] ?? sexColors.U;
  const initials = `${givenName[0] ?? ''}${surname[0] ?? ''}`.toUpperCase();

  return (
    <Avatar className={cn('after:rounded-[inherit]', className)}>
      <AvatarFallback className="rounded-[inherit]" style={{ backgroundColor: colors.bg, color: colors.text }}>
        {initials}
      </AvatarFallback>
      <PortraitOverInitials personId={personId} />
    </Avatar>
  );
}
