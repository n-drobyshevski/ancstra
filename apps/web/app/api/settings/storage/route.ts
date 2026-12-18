import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { getStorageUsage } from '@/lib/settings/server-data';

export async function GET(request: Request) {
  try {
    const { ctx } = await withAuth('settings:manage', request);

    return NextResponse.json(await getStorageUsage(ctx.dbFilename));
  } catch (error) {
    return handleAuthError(error);
  }
}
