import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { matchCandidates, searchAttempts } from '@ancstra/db';
import { eq, and, sql } from 'drizzle-orm';
import { listPersonConflicts } from '@ancstra/research';

export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);

    const { searchParams } = new URL(request.url);
    const personId = searchParams.get('personId');

    if (!personId) {
      return NextResponse.json(
        { error: 'personId query parameter is required' },
        { status: 400 },
      );
    }

    // Run all four counts in parallel
    const [conflicts, hintRows, factsheetCountRows, searchAttemptCountRows] = await Promise.all([
      listPersonConflicts(familyDb, personId),
      familyDb
        .select({ count: sql<number>`count(*)` })
        .from(matchCandidates)
        .where(
          and(
            eq(matchCandidates.personId, personId),
            eq(matchCandidates.matchStatus, 'pending'),
          ),
        )
        .all(),
      // Factsheets linked to this person via research_facts join
      familyDb.all<{ count: number }>(sql`
        SELECT COUNT(DISTINCT f.id) as count
        FROM factsheets f
        JOIN research_facts rf ON rf.factsheet_id = f.id
        WHERE rf.person_id = ${personId}
          AND f.status != 'dismissed'
      `),
      // Bundle E 2026-05-26: search attempts count for the Research log tab badge.
      familyDb
        .select({ count: sql<number>`count(*)` })
        .from(searchAttempts)
        .where(eq(searchAttempts.personId, personId))
        .all(),
    ]);

    return NextResponse.json({
      conflictCount: conflicts.length,
      hintCount: hintRows[0]?.count ?? 0,
      factsheetCount: factsheetCountRows[0]?.count ?? 0,
      searchAttemptCount: searchAttemptCountRows[0]?.count ?? 0,
    });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/badge-counts GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
