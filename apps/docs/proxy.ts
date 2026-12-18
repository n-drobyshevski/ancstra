// Next.js 16 discovers proxy.ts (middleware.ts is deprecated).
export { proxy } from 'nextra/locales';

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest|_pagefind|sitemap.xml|robots.txt).*)',
  ],
};
