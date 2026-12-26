import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { persons } from '@ancstra/db';
import { getResearchItem, tagPersonToItem, untagPersonFromItem } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';

type Context = { params: Promise<{ id: string }> };
const Body = z.object({ personId: z.string().min(1) });

/** Say that a record is about a person (POST), or take that back (DELETE). */
async function change(request: Request, { params }: Context, method: 'POST' | 'DELETE') {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'personId is required' }, { status: 400 });
    const { personId } = parsed.data;
    if (!(await getResearchItem(familyDb, id))) return NextResponse.json({ error: 'Research item not found' }, { status: 404 });

    if (method === 'POST') {
      const person = await familyDb.select({ id: persons.id }).from(persons).where(and(eq(persons.id, personId), isNull(persons.deletedAt))).get();
      if (!person) return NextResponse.json({ error: 'person_gone' }, { status: 404 });
      await tagPersonToItem(familyDb, id, personId);
    } else {
      await untagPersonFromItem(familyDb, id, personId);
    }
    researchChanged();
    return NextResponse.json(await getResearchItem(familyDb, id), { status: method === 'POST' ? 201 : 200 });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error(`[research/items/[id]/persons ${method}]`, err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export const POST = (request: Request, ctx: Context) => change(request, ctx, 'POST');
export const DELETE = (request: Request, ctx: Context) => change(request, ctx, 'DELETE');
