import type { Confidence } from '@ancstra/db';
import type { RelationshipProposal } from '../factsheets/relationship-proposals';

/**
 * Everything in the inbox is one decision for the user to make. Items carry
 * data, not sentences: the page writes the text in the reader's language.
 */
export type InboxItemType = 'ai_proposal' | 'conflict' | 'hint' | 'factsheet_draft';

export interface InboxItemBase {
  /** `${type}:${entityId}` */
  id: string;
  type: InboxItemType;
  entityId: string;
  threadId: string | null;
  threadTitle: string | null;
  createdAt: string;
  updatedAt: string;
}

/** "Is A a parent of B?" Accepting adds the relationship to the tree. */
export interface AIProposalItem extends InboxItemBase {
  type: 'ai_proposal';
  proposal: RelationshipProposal;
}

export interface ConflictFact {
  id: string;
  value: string;
  confidence: Confidence;
  /** The value that was accepted earlier, if any. */
  accepted: boolean;
  quote: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
}

/** Saved facts about one person of the tree disagree on one point. */
export interface ConflictItem extends InboxItemBase {
  type: 'conflict';
  personId: string;
  personName: string | null;
  factType: string;
  facts: ConflictFact[];
}

/** An outside record that may be about a person of the tree. */
export interface HintItem extends InboxItemBase {
  type: 'hint';
  personId: string;
  personName: string | null;
  sourceSystem: string;
  /** 0 to 1. */
  matchScore: number;
  recordTitle: string;
  recordUrl: string | null;
  birthDate: string | null;
  deathDate: string | null;
  place: string | null;
}

/** A factsheet that is not in the tree yet. */
export interface FactsheetDraftItem extends InboxItemBase {
  type: 'factsheet_draft';
  title: string;
  factsheetStatus: 'draft' | 'ready';
  entityType: 'person' | 'couple' | 'family_unit';
  factCount: number;
  /** Conflicts inside the factsheet that still need a decision. */
  conflictCount: number;
}

export type InboxItem = AIProposalItem | ConflictItem | HintItem | FactsheetDraftItem;

export interface InboxFilters {
  type?: InboxItemType | InboxItemType[];
  threadId?: string | 'untriaged' | null;
  personId?: string;
  limit?: number;
  offset?: number;
}

export interface InboxCounts {
  total: number;
  byType: Record<InboxItemType, number>;
}
