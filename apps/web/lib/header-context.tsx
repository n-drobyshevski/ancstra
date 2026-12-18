'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

interface HeaderContextValue {
  /** Name of the object open on the page, shown as the last crumb. */
  leaf: string | null;
  setLeaf: (leaf: string | null) => void;
}

const HeaderContext = createContext<HeaderContextValue>({
  leaf: null,
  setLeaf: () => {},
});

export function HeaderProvider({ children }: { children: ReactNode }) {
  const [leaf, setLeaf] = useState<string | null>(null);
  const value = useMemo(() => ({ leaf, setLeaf }), [leaf]);
  return <HeaderContext.Provider value={value}>{children}</HeaderContext.Provider>;
}

/** The current page's object name, for the header trail. */
export function useHeaderLeaf(): string | null {
  return useContext(HeaderContext).leaf;
}

/**
 * Names the object a page shows ("Pavel Novikov", a record's title) so the
 * header reads Family / Section / Name. The header builds the rest of the
 * trail from the URL; the name is cleared when the page unmounts.
 */
export function useSetHeaderLeaf(label: string | null | undefined): void {
  const { setLeaf } = useContext(HeaderContext);
  useEffect(() => {
    if (!label) return;
    setLeaf(label);
    return () => setLeaf(null);
  }, [label, setLeaf]);
}
