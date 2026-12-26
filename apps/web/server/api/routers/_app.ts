import { createTRPCRouter } from '../trpc';
import { authRouter } from './auth';
import { familyRouter } from './family';
import { accountRouter } from './account';
import { experimentalRouter } from './experimental';
import { gedcomRouter } from './gedcom';
import { mapRouter } from './map';
import { mcpTokensRouter } from './mcp-tokens';
import { personRouter } from './person';
import { photosRouter } from './photos';
import { platformAdminRouter } from './platform-admin';
import { treeGroupsRouter } from './tree-groups';
import { userPreferencesRouter } from './user-preferences';

export const appRouter = createTRPCRouter({
  auth: authRouter,
  family: familyRouter,
  account: accountRouter,
  experimental: experimentalRouter,
  gedcom: gedcomRouter,
  map: mapRouter,
  mcpTokens: mcpTokensRouter,
  person: personRouter,
  photos: photosRouter,
  platformAdmin: platformAdminRouter,
  treeGroups: treeGroupsRouter,
  userPreferences: userPreferencesRouter,
});

export type AppRouter = typeof appRouter;
