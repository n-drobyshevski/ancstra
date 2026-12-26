import { eq } from 'drizzle-orm';
import { centralSchema, type CentralDatabase } from '@ancstra/db';

/** Whether the family's owner or an admin has turned on live editing for everyone in it. */
export async function isLiveEditingOn(centralDb: CentralDatabase, familyId: string): Promise<boolean> {
  const { familyRegistry } = centralSchema;
  const row = await centralDb.select({ on: familyRegistry.liveEditing })
    .from(familyRegistry).where(eq(familyRegistry.id, familyId)).get();
  return row?.on === 1;
}
