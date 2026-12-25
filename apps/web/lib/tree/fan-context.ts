'use client';

import { createContext, useContext } from 'react';
import type { FanHub } from './fan-layout';

/** Hub of the fan when the canvas is arranged as one, otherwise null. */
export const FanHubContext = createContext<FanHub | null>(null);

export function useFanHub(): FanHub | null {
  return useContext(FanHubContext);
}
