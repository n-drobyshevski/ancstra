import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import Apple from 'next-auth/providers/apple';
import type { Provider } from 'next-auth/providers';
import { centralSchema } from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { FamilyMembership } from '@/types/next-auth';
import bcrypt from 'bcryptjs';
import { AncstraAdapter } from '@ancstra/auth';
import { getCentralDbSync } from './lib/db-singleton';
import { GOOGLE_LOGIN_ENABLED, APPLE_LOGIN_ENABLED } from './lib/auth/oauth-flags';

// Build providers list dynamically — skip OAuth providers if env vars missing
const providers: Provider[] = [
  Credentials({
    credentials: {
      email: { label: 'Email', type: 'email' },
      password: { label: 'Password', type: 'password' },
    },
    authorize: async (credentials) => {
      try {
        const email = credentials?.email as string;
        const password = credentials?.password as string;

        if (!email || !password) return null;

        const db = getCentralDbSync();
        const users = await db
          .select()
          .from(centralSchema.users)
          .where(eq(centralSchema.users.email, email))
          .all();

        const user = users[0];
        if (!user || !user.passwordHash) return null;
        // Soft-deleted users (platform-admin delete) cannot authenticate.
        if (user.deletedAt) return null;

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) return null;
        return { id: user.id, email: user.email, name: user.name };
      } catch (error) {
        console.error('[AUTH] Error in authorize:', error);
        return null;
      }
    },
  }),
];

if (GOOGLE_LOGIN_ENABLED && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(Google({
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  }));
}

if (APPLE_LOGIN_ENABLED && process.env.APPLE_CLIENT_ID && process.env.APPLE_CLIENT_SECRET) {
  providers.push(Apple({
    clientId: process.env.APPLE_CLIENT_ID,
    clientSecret: process.env.APPLE_CLIENT_SECRET,
  }));
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Only use adapter at runtime (not during build — no DB available on Vercel build)
  ...(process.env.CENTRAL_DATABASE_URL ? { adapter: AncstraAdapter(getCentralDbSync()) } : {}),
  providers,
  // Honour AUTH_TRUST_HOST on its own. Auth.js derives trust from
  // `AUTH_URL ?? AUTH_TRUST_HOST`, so an AUTH_URL that is present but empty
  // (Railway cannot drop a variable without the dashboard) silently disables
  // it. AUTH_URL must stay unset when self-hosting: next-auth rewrites the
  // request origin to it, which turns next-intl rewrites into external ones.
  ...(process.env.AUTH_TRUST_HOST === 'true' ? { trustHost: true } : {}),
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.userId = user.id;
      }
      // Populate memberships on initial sign-in or when explicitly refreshed
      // (e.g. after creating/joining a family). Embedding membership info in
      // the JWT lets the proxy forward role + dbFilename as headers, so
      // getAuthContext() in server components is a pure header read.
      //
      // Three triggers refresh the cached memberships:
      //   1. Initial sign-in / sign-up (`user` is set).
      //   2. Explicit `useSession().update()` from the client.
      //   3. The token holds a userId but no membership data yet — covers
      //      the empty-array case which the original `!token.memberships`
      //      check missed (`![]` is false), and the "first family created
      //      since signup" path where the cached array became non-empty
      //      in the DB but stayed `[]` in the cookie.
      //
      // Staleness check (when none of the above triggers): one extra DB
      // roundtrip to compare `users.memberships_version` against the
      // value stored in the JWT. The proxy already does this same check
      // per request to set the JWT_REFRESH_COOKIE, but next-auth v5
      // beta-30's update() doesn't reliably re-encode the cookie via
      // trigger='update', so we have to detect staleness here too. When
      // it fires we re-fetch memberships and the JWT cookie gets
      // re-issued naturally on the response.
      const hasNoMemberships = Array.isArray(token.memberships)
        ? token.memberships.length === 0
        : !token.memberships;

      let shouldRefresh =
        Boolean(user) ||
        trigger === 'update' ||
        (token.userId && hasNoMemberships);

      if (!shouldRefresh && token.userId) {
        try {
          const db = getCentralDbSync();
          const versionRow = await db
            .select({ v: centralSchema.users.membershipsVersion })
            .from(centralSchema.users)
            .where(eq(centralSchema.users.id, token.userId as string))
            .get();
          const dbVersion = versionRow?.v ?? 0;
          const jwtVersion = (token.membershipsVersion as number | undefined) ?? 0;
          if (dbVersion !== jwtVersion) {
            shouldRefresh = true;
          }
        } catch (error) {
          // If the staleness probe fails we fall through with the cached
          // token — proxy.ts has its own staleness fallback that runs
          // server-side, so role-gated server rendering stays correct.
          console.warn('[AUTH] memberships_version probe failed', error);
        }
      }

      if (shouldRefresh && token.userId) {
        try {
          const db = getCentralDbSync();

          // Sub-spec A: fetch users.memberships_version for staleness detection
          // Platform-admin v1: fetch is_platform_admin so /admin guard can read claim
          // Soft-delete (2026-05-10): also fetch deleted_at — if the user has been
          // soft-deleted, scrub the token so subsequent requests are unauthenticated.
          const userRow = await db
            .select({
              v: centralSchema.users.membershipsVersion,
              isPlatformAdmin: centralSchema.users.isPlatformAdmin,
              deletedAt: centralSchema.users.deletedAt,
            })
            .from(centralSchema.users)
            .where(eq(centralSchema.users.id, token.userId as string))
            .get();

          if (!userRow || userRow.deletedAt) {
            token.memberships = [];
            token.membershipsVersion = 0;
            token.isPlatformAdmin = false;
            return token;
          }

          const memberships = await db
            .select({
              familyId: centralSchema.familyMembers.familyId,
              role: centralSchema.familyMembers.role,
              dbFilename: centralSchema.familyRegistry.dbFilename,
            })
            .from(centralSchema.familyMembers)
            .innerJoin(
              centralSchema.familyRegistry,
              eq(centralSchema.familyMembers.familyId, centralSchema.familyRegistry.id),
            )
            .where(
              and(
                eq(centralSchema.familyMembers.userId, token.userId as string),
                eq(centralSchema.familyMembers.isActive, 1),
                isNull(centralSchema.familyRegistry.deletedAt),
              ),
            )
            .all();
          token.memberships = memberships as FamilyMembership[];
          token.membershipsVersion = userRow.v ?? 0;
          token.isPlatformAdmin = userRow.isPlatformAdmin === 1;
        } catch (error) {
          console.error('[AUTH] Error loading memberships into JWT:', error);
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (token.userId) {
        session.user.id = token.userId as string;
      }
      if (token.memberships) {
        session.user.memberships = token.memberships;
      }
      if (typeof token.membershipsVersion === 'number') {
        session.user.membershipsVersion = token.membershipsVersion;
      }
      if (typeof token.isPlatformAdmin === 'boolean') {
        session.user.isPlatformAdmin = token.isPlatformAdmin;
      }
      return session;
    },
  },
});
