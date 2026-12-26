import { eq } from 'drizzle-orm';
import { DEFAULT_LIVING_THRESHOLD_YEARS } from '@ancstra/auth';
import { centralSchema, type CentralDatabase } from '@ancstra/db';

/** After how many years without a death date this family stops treating a person as living. */
export async function getLivingThreshold(centralDb: CentralDatabase, familyId: string): Promise<number> {
  const family = await centralDb
    .select({ years: centralSchema.familyRegistry.livingThresholdYears })
    .from(centralSchema.familyRegistry)
    .where(eq(centralSchema.familyRegistry.id, familyId))
    .get();
  return family?.years ?? DEFAULT_LIVING_THRESHOLD_YEARS;
}
