/**
 * State shared by the whole server process. Next bundles pages and route
 * handlers apart, each with its own copy of a module, so a plain module
 * variable would exist several times.
 */
export function processWide<T extends object>(name: string, create: () => T): T {
  const holder = globalThis as unknown as Record<symbol, T | undefined>;
  return (holder[Symbol.for(`ancstra.${name}`)] ??= create());
}
