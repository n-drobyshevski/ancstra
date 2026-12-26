'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { usePathname, useRouter } from '@/i18n/navigation';

/** Search box whose text lives in the URL as `q`; the server does the search. */
export function UrlSearch({ label }: { label: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Input
      type="search"
      value={text}
      aria-label={label}
      placeholder={label}
      className="w-full sm:max-w-xs"
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          const q = new URLSearchParams(window.location.search);
          if (next.trim()) q.set('q', next.trim());
          else q.delete('q');
          router.replace(q.size > 0 ? `${pathname}?${q}` : pathname, { scroll: false });
        }, 250);
      }}
    />
  );
}
