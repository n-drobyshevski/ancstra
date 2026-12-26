'use client';

import { createContext, useContext } from 'react';
import type { FanHub } from './fan-layout';

/** Hub of the fan when the canvas is arranged as one, otherwise null. */
export const FanHubContext = createContext<FanHub | null>(null);

/** `flat`: this line belongs to people who stay in rows below the fan. */
export function useFanHub(flat = false): FanHub | null {
  const hub = useContext(FanHubContext);
  return flat ? null : hub;
}
