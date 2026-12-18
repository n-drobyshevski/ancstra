import { stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { centralSchema, searchProviders, type FamilyDatabase } from '@ancstra/db';
import { checkBudget, getUsageStats } from '@ancstra/ai';
import type { Role } from '@ancstra/auth';
import type { getCentralDb } from '@/lib/db-singleton';

/**
 * Reads behind the settings pages. Each one is shared by the page, which
 * renders the first result on the server, and by the API route the page's
 * client component calls to refresh after a change, so the two can't drift.
 */

type CentralDb = Awaited<ReturnType<typeof getCentralDb>>;

export interface FamilyMemberRow {
  id: string;
  userId: string;
  role: Role;
  joinedAt: string;
  lastSeenAt: string | null;
  name: string | null;
  email: string;
}

export async function listFamilyMembers(db: CentralDb, familyId: string): Promise<FamilyMemberRow[]> {
  const rows = await db
    .select({
      id: centralSchema.familyMembers.id,
      userId: centralSchema.familyMembers.userId,
      role: centralSchema.familyMembers.role,
      joinedAt: centralSchema.familyMembers.joinedAt,
      lastSeenAt: centralSchema.familyMembers.lastSeenAt,
      name: centralSchema.users.name,
      email: centralSchema.users.email,
    })
    .from(centralSchema.familyMembers)
    .innerJoin(centralSchema.users, eq(centralSchema.familyMembers.userId, centralSchema.users.id))
    .where(and(eq(centralSchema.familyMembers.familyId, familyId), eq(centralSchema.familyMembers.isActive, 1)))
    .all();
  return rows as FamilyMemberRow[];
}

export type PendingInvitationRow = typeof centralSchema.invitations.$inferSelect;

export async function listPendingInvitations(db: CentralDb, familyId: string): Promise<PendingInvitationRow[]> {
  const now = new Date().toISOString();
  return db
    .select()
    .from(centralSchema.invitations)
    .where(
      and(
        eq(centralSchema.invitations.familyId, familyId),
        isNull(centralSchema.invitations.acceptedAt),
        isNull(centralSchema.invitations.revokedAt),
        gt(centralSchema.invitations.expiresAt, now),
      ),
    )
    .all();
}

export interface AiBudgetData {
  limit: number;
  spent: number;
  remaining: number;
  overBudget: boolean;
  stats: Awaited<ReturnType<typeof getUsageStats>>;
}

export async function getAiBudget(
  centralDb: CentralDb,
  familyDb: FamilyDatabase,
  familyId: string,
): Promise<AiBudgetData> {
  const family = await centralDb
    .select({ monthlyAiBudgetUsd: centralSchema.familyRegistry.monthlyAiBudgetUsd })
    .from(centralSchema.familyRegistry)
    .where(eq(centralSchema.familyRegistry.id, familyId))
    .get();
  const limit = family?.monthlyAiBudgetUsd ?? 10;
  const [budget, stats] = await Promise.all([checkBudget(familyDb, limit), getUsageStats(familyDb)]);
  return { limit, ...budget, stats };
}

const DEFAULT_PROVIDERS = [
  { id: 'familysearch', name: 'FamilySearch', providerType: 'api', baseUrl: 'https://www.familysearch.org', rateLimitRpm: 30 },
  { id: 'nara', name: 'NARA', providerType: 'api', baseUrl: 'https://catalog.archives.gov', rateLimitRpm: 30 },
  { id: 'wikitree', name: 'WikiTree', providerType: 'api', baseUrl: 'https://api.wikitree.com', rateLimitRpm: 30 },
  { id: 'openarchives', name: 'OpenArchives', providerType: 'api', baseUrl: 'https://www.openarch.nl', rateLimitRpm: 30 },
  { id: 'chronicling_america', name: 'Chronicling America', providerType: 'api', baseUrl: 'https://chroniclingamerica.loc.gov', rateLimitRpm: 30 },
  { id: 'findagrave', name: 'Find A Grave', providerType: 'scraper', baseUrl: 'https://www.findagrave.com', rateLimitRpm: 10 },
  { id: 'web_search', name: 'Web Search', providerType: 'web_search', baseUrl: null, rateLimitRpm: 30 },
  { id: 'geneanet', name: 'Geneanet', providerType: 'scraper', baseUrl: 'https://www.geneanet.org', rateLimitRpm: 10 },
] as const;

/** The family's search providers, seeding the defaults the first time. */
export async function listSearchProviders(familyDb: FamilyDatabase) {
  const [{ count }] = await familyDb.select({ count: sql<number>`count(*)` }).from(searchProviders).all();
  if (count === 0) {
    for (const provider of DEFAULT_PROVIDERS) {
      await familyDb
        .insert(searchProviders)
        .values({ ...provider, isEnabled: true, healthStatus: 'unknown' })
        .onConflictDoNothing()
        .run();
    }
  }
  return familyDb.select().from(searchProviders).all();
}

export interface StorageUsageData {
  total: number;
  database: number;
  archives: number;
  screenshots: number;
}

async function fileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch {
    return 0;
  }
}

async function dirSize(dirPath: string): Promise<number> {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const sizes = await Promise.all(
      entries.map((entry) => {
        const full = join(dirPath, entry.name);
        if (entry.isFile()) return fileSize(full);
        if (entry.isDirectory()) return dirSize(full);
        return 0;
      }),
    );
    return sizes.reduce((a, b) => a + b, 0);
  } catch {
    return 0;
  }
}

export async function getStorageUsage(dbFilename: string): Promise<StorageUsageData> {
  const dbPath = process.env.DATABASE_URL || join(process.cwd(), '..', '..', 'packages', 'db', 'data', dbFilename);
  const archivePath = process.env.ARCHIVE_PATH || join(process.cwd(), 'data', 'archives');
  const screenshotPath = process.env.SCREENSHOT_PATH || join(process.cwd(), 'data', 'screenshots');
  const [database, archives, screenshots] = await Promise.all([
    fileSize(dbPath),
    dirSize(archivePath),
    dirSize(screenshotPath),
  ]);
  return { database, archives, screenshots, total: database + archives + screenshots };
}
