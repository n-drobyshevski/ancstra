import { createTRPCRouter } from '../trpc';
import { authRouter } from './auth';
import { familyRouter } from './family';
import { accountRouter } from './account';
import { experimentalRouter } from './experimental';
import { gedcomRouter } from './gedcom';
import { mcpTokensRouter } from './mcp-tokens';
import { personRouter } from './person';
import { platformAdminRouter } from './platform-admin';
import { treeGroupsRouter } from './tree-groups';
import { userPreferencesRouter } from './user-preferences';

export const appRouter = createTRPCRouter({
  auth: authRouter,
  family: familyRouter,
  account: accountRouter,
  experimental: experimentalRouter,
  gedcom: gedcomRouter,
  mcpTokens: mcpTokensRouter,
  person: personRouter,
  platformAdmin: platformAdminRouter,
  treeGroups: treeGroupsRouter,
  userPreferences: userPreferencesRouter,
});

export type AppRouter = typeof appRouter;
