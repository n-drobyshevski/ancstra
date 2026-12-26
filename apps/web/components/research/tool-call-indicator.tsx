'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Search,
  Globe,
  GitBranch,
  AlertTriangle,
  FileText,
  Link,
  Lightbulb,
  BookOpen,
  Loader2,
  Check,
  X,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

const TOOL_ICONS: Record<string, typeof Search> = {
  searchLocalTree: Search,
  searchFamilySearch: Globe,
  computeRelationship: GitBranch,
  analyzeTreeGaps: AlertTriangle,
  explainRecord: BookOpen,
  proposeRelationship: GitBranch,
  searchWeb: Globe,
  scrapeUrl: Link,
  getResearchItems: FileText,
  extractFacts: FileText,
  detectConflicts: AlertTriangle,
  suggestSearches: Lightbulb,
};

interface ToolCallIndicatorProps {
  toolName: string;
  status: 'calling' | 'complete' | 'error';
  args?: Record<string, unknown>;
  result?: unknown;
}

export function ToolCallIndicator({
  toolName,
  status,
  args,
  result,
}: ToolCallIndicatorProps) {
  const [expanded, setExpanded] = useState(false);

  const t = useTranslations('research.chat');
  const Icon = TOOL_ICONS[toolName] ?? FileText;
  const label = t.has(`tool.${toolName as 'searchWeb'}`) ? t(`tool.${toolName as 'searchWeb'}`) : toolName;

  return (
    <div className="my-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted"
      >
        {status === 'calling' ? (
          <Loader2 className="size-3 animate-spin" />
        ) : status === 'complete' ? (
          <Check className="size-3 text-status-success-text" />
        ) : (
          <X className="size-3 text-destructive" />
        )}
        <Icon className="size-3" />
        <span>{label}</span>
        {!!(args || result) && (
          expanded ? (
            <ChevronDown className="size-3" />
          ) : (
            <ChevronRight className="size-3" />
          )
        )}
      </button>
      {expanded && (
        <div className="mt-1 ml-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
          {args && Object.keys(args).length > 0 && (
            <div className="mb-2">
              <p className="mb-1 font-medium text-muted-foreground">{t('toolArguments')}</p>
              <pre className="overflow-x-auto whitespace-pre-wrap text-foreground">
                {JSON.stringify(args, null, 2)}
              </pre>
            </div>
          )}
          {result !== undefined && (
            <div>
              <p className="mb-1 font-medium text-muted-foreground">{t('toolResult')}</p>
              <pre className="overflow-x-auto whitespace-pre-wrap text-foreground max-h-48 overflow-y-auto">
                {typeof result === 'string'
                  ? result
                  : JSON.stringify(result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
