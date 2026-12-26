import { cn } from '@/lib/utils';

/** The color of a pin. `always-light`, because the map shows the light value in both themes. */
export function Swatch({ token, square, className }: { token: string; square?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('always-light inline-block size-2.5 shrink-0 ring-1 ring-white', square ? 'rounded-[3px]' : 'rounded-full', className)}
      style={{ backgroundColor: `var(${token})` }}
    />
  );
}
