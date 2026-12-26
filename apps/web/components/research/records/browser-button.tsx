'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/** Runs on the page being read: opens Ancstra and hands over the page once it listens. */
function bookmarkletCode(origin: string): string {
  const run = `(function(){
    var d={type:"ancstra-bookmarklet",html:document.documentElement.outerHTML,url:location.href,title:document.title};
    var w=window.open("${origin}/research/bookmarklet-receiver","_blank");
    if(!w)return;
    var n=0,t=setInterval(function(){w.postMessage(d,"${origin}");if(++n>13)clearInterval(t)},1000);
  })()`;
  return `javascript:void ${run.replace(/\n\s*/g, '')}`;
}

/** A link to drag to the bookmarks bar, for sites the server cannot read, such as those behind a login. */
export function BrowserButton() {
  const t = useTranslations('research.records.button');
  // React refuses `javascript:` links in markup, so the address is set on the element.
  const link = useCallback((el: HTMLAnchorElement | null) => { el?.setAttribute('href', bookmarkletCode(window.location.origin)); }, []);
  return (
    <details className="hidden max-w-prose text-sm md:block">
      <summary className="w-fit cursor-pointer rounded-sm py-1 underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {t('title')}
      </summary>
      <p className="mt-2 text-muted-foreground">{t('how')}</p>
      <Button variant="outline" asChild className="mt-3">
        <a ref={link} onClick={(e) => { e.preventDefault(); toast(t('drag')); }}>{t('label')}</a>
      </Button>
    </details>
  );
}
