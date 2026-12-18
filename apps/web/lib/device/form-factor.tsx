'use client';

import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

/** What the server guessed from the user agent; `unknown` when it didn't guess. */
export type FormFactorHint = 'phone' | 'desktop' | 'unknown';

const FormFactorContext = createContext<FormFactorHint>('unknown');

export function FormFactorProvider({ hint, children }: { hint: FormFactorHint; children: ReactNode }) {
  return <FormFactorContext.Provider value={hint}>{children}</FormFactorContext.Provider>;
}

// Below Tailwind's `md` (768px), the same line `md:hidden` draws.
const BELOW_MD = '(max-width: 767.98px)';

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(BELOW_MD);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

const noopSubscribe = () => () => {};
const unknown = () => null;

/**
 * True below `md`, false at `md` and up. During hydration it returns the
 * server's guess so the markup matches, then React re-renders with the real
 * width if the guess was wrong. Outside a `FormFactorProvider` it always
 * returns null ("unknown"), so components that haven't opted in keep
 * rendering both layouts and leaving the choice to CSS.
 */
export function useBelowMd(): boolean | null {
  const hint = useContext(FormFactorContext);
  const known = hint !== 'unknown';
  return useSyncExternalStore(
    known ? subscribe : noopSubscribe,
    known ? () => window.matchMedia(BELOW_MD).matches : unknown,
    () => (hint === 'phone' ? true : hint === 'desktop' ? false : null),
  );
}
