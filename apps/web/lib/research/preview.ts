import { isPreviewFeatureEnabled } from '@ancstra/auth/experimental';
import { getCentralDb } from '@/lib/db-singleton';

/**
 * Research (workspace, inbox, factsheets, threads) is a preview area: off
 * until the user turns it on in Settings → Labs. Pages check this and show
 * `ResearchPreviewNotice` instead of the feature. The API routes keep their
 * own permission checks; this only decides what the UI offers.
 */
export async function isResearchPreviewOn(userId: string): Promise<boolean> {
  const db = await getCentralDb();
  return isPreviewFeatureEnabled(db, userId, 'research');
}
