import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { listSearchProviders } from '@/lib/settings/server-data';

export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('tree:view', request);

    const providers = await listSearchProviders(familyDb);

    return NextResponse.json({ providers });
  } catch (error) {
    return handleAuthError(error);
  }
}
