import { headers } from 'next/headers';
import { userAgent } from 'next/server';
import type { FormFactorHint } from './form-factor';

/**
 * Best guess at the screen class from the user agent, for rendering only
 * the layout the device will show. Phones report `device.type === 'mobile'`;
 * tablets and desktops are wide enough for the desktop layout. The client
 * checks the real width after hydration (see `useBelowMd`), so a wrong
 * guess costs one re-render, not a broken page.
 */
export async function getFormFactorHint(): Promise<FormFactorHint> {
  const { device } = userAgent({ headers: await headers() });
  return device.type === 'mobile' ? 'phone' : 'desktop';
}
