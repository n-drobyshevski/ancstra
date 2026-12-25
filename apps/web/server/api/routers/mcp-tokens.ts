import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { centralSchema } from '@ancstra/db';
import {
  MAX_ACTIVE_MCP_TOKENS,
  MCP_TOKEN_EXPIRY_DAYS,
  generateMcpToken,
  mcpTokenExpiry,
  OPTIONAL_MCP_SCOPES,
  parseMcpScopes,
  withResearchScope,
  type McpTokenExpiryDays,
} from '@/lib/mcp/tokens';
import { activeMcpTokenCondition } from '@/lib/mcp/oauth';
import { createTRPCRouter, authenticatedProcedure } from '../trpc';

const expirySchema = z
  .number()
  .int()
  .refine((d): d is McpTokenExpiryDays => (MCP_TOKEN_EXPIRY_DAYS as readonly number[]).includes(d), {
    message: `expiresInDays must be one of ${MCP_TOKEN_EXPIRY_DAYS.join(', ')}`,
  });

/**
 * Personal access tokens for the Claude connector (`/api/mcp`). User-level,
 * not family-scoped: a token reaches the caller's families with whatever
 * role they hold at call time. See ADR-016.
 */
export const mcpTokensRouter = createTRPCRouter({
  list: authenticatedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.centralDb
      .select({
        id: centralSchema.mcpTokens.id,
        name: centralSchema.mcpTokens.name,
        tokenPrefix: centralSchema.mcpTokens.tokenPrefix,
        scopes: centralSchema.mcpTokens.scopes,
        expiresAt: centralSchema.mcpTokens.expiresAt,
        lastUsedAt: centralSchema.mcpTokens.lastUsedAt,
        createdAt: centralSchema.mcpTokens.createdAt,
        oauthClientId: centralSchema.mcpTokens.oauthClientId,
        refreshExpiresAt: centralSchema.mcpTokens.refreshExpiresAt,
      })
      .from(centralSchema.mcpTokens)
      .where(and(eq(centralSchema.mcpTokens.userId, ctx.userId), isNull(centralSchema.mcpTokens.revokedAt)))
      .orderBy(desc(centralSchema.mcpTokens.createdAt))
      .all();
    const now = Date.now();
    return rows.map(({ oauthClientId, refreshExpiresAt, ...r }) => {
      // An app connected through OAuth (ADR-020) holds a 1-hour access token
      // that it refreshes; what the user cares about is the refresh lifetime.
      // Its token prefix rotates, so don't show it.
      const connectedApp = oauthClientId !== null;
      const expiresAt = connectedApp && refreshExpiresAt ? refreshExpiresAt : r.expiresAt;
      return {
        ...r,
        tokenPrefix: connectedApp ? null : r.tokenPrefix,
        expiresAt,
        connectedApp,
        scopes: parseMcpScopes(r.scopes),
        expired: Date.parse(expiresAt) <= now,
      };
    });
  }),

  /** Returns the plaintext token once; only its hash is stored. */
  create: authenticatedProcedure
    .input(z.object({
      name: z.string().trim().min(1).max(60),
      expiresInDays: expirySchema,
      /** Legacy flag, kept for existing callers; same as `scopes: ['promote']`. */
      allowPromote: z.boolean().default(false),
      /** Optional scopes to switch on (`research` is always present). */
      scopes: z.array(z.enum(OPTIONAL_MCP_SCOPES)).max(OPTIONAL_MCP_SCOPES.length).default([]),
    }))
    .mutation(async ({ ctx, input }) => {
      const now = new Date();
      const active = await ctx.centralDb
        .select({ id: centralSchema.mcpTokens.id })
        .from(centralSchema.mcpTokens)
        .where(and(
          eq(centralSchema.mcpTokens.userId, ctx.userId),
          activeMcpTokenCondition(now.toISOString()),
        ))
        .all();
      if (active.length >= MAX_ACTIVE_MCP_TOKENS) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `You can have at most ${MAX_ACTIVE_MCP_TOKENS} active tokens. Revoke one first.`,
        });
      }

      const { token, hash, displayPrefix } = generateMcpToken();
      const scopes = withResearchScope([...input.scopes, ...(input.allowPromote ? ['promote'] : [])]);
      const id = crypto.randomUUID();
      const expiresAt = mcpTokenExpiry(input.expiresInDays, now);
      await ctx.centralDb
        .insert(centralSchema.mcpTokens)
        .values({
          id,
          userId: ctx.userId,
          name: input.name,
          tokenHash: hash,
          tokenPrefix: displayPrefix,
          scopes: JSON.stringify(scopes),
          expiresAt,
          createdAt: now.toISOString(),
        })
        .run();
      return { id, token, name: input.name, scopes, expiresAt };
    }),

  revoke: authenticatedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const result = await ctx.centralDb
        .update(centralSchema.mcpTokens)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(
          eq(centralSchema.mcpTokens.id, input.id),
          eq(centralSchema.mcpTokens.userId, ctx.userId),
          isNull(centralSchema.mcpTokens.revokedAt),
        ))
        .run();
      const changed = (result as unknown as { changes?: number; rowsAffected?: number });
      if ((changed.changes ?? changed.rowsAffected ?? 0) === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Token not found.' });
      }
      return { ok: true as const };
    }),
});
