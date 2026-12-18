import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type ToolSet,
} from 'ai';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { withAuthAndExperimental, handleAuthError } from '@/lib/auth/api-guard';
import { createCentralDb, centralSchema } from '@ancstra/db';
import { withSpan } from '@ancstra/shared/perf';
import {
  ProviderRegistry,
  NARAProvider,
  ChroniclingAmericaProvider,
  createWebSearchProvider,
  getThread,
  getThreadTimeline,
} from '@ancstra/research';
import {
  buildTreeContext,
  buildSystemPrompt,
  type ActiveThreadContext,
  getModel,
  checkBudget,
  recordUsage,
  // Core tools
  createSearchLocalTreeTool,
  createComputeRelationshipTool,
  createAnalyzeTreeGapsTool,
  explainRecordTool,
  createProposeRelationshipTool,
  createSearchFamilySearchTool,
  // Research tools
  createSearchWebTool,
  createScrapeUrlTool,
  createGetResearchItemsTool,
  createExtractFactsTool,
  createDetectConflictsTool,
  createSuggestSearchesTool,
  createSummarizeThreadTool,
  createSuggestNextStepTool,
} from '@ancstra/ai';

// Minimal interface that covers the subset of AI SDK Tool we need to wrap.
// Defined at module scope so it is not recreated on every POST request.
type ToolLike = { execute?: (input: unknown, options: unknown) => unknown };

function wrapToolExecute(name: string, t: ToolLike): ToolLike {
  if (!t.execute) return t;
  const orig = t.execute;
  return {
    ...t,
    execute: (input: unknown, options: unknown) =>
      withSpan(`ai.tool.${name}`, () => orig(input, options), { tool_name: name }),
  };
}

export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuthAndExperimental('ai:research', 'researchChat', request);

    const { messages, focusPersonId, threadId } = await request.json();

    if (!messages || !Array.isArray(messages)) {
      return NextResponse.json(
        { error: 'messages array is required' },
        { status: 400 }
      );
    }

    // Read budget limit from central DB family_registry, fall back to env var
    let monthlyLimit = parseFloat(process.env.AI_MONTHLY_BUDGET_USD ?? '10');
    try {
      const centralDb = createCentralDb();
      const [family] = await centralDb
        .select({ budget: centralSchema.familyRegistry.monthlyAiBudgetUsd })
        .from(centralSchema.familyRegistry)
        .where(eq(centralSchema.familyRegistry.id, ctx.familyId))
        .all();
      if (family) {
        monthlyLimit = family.budget;
      }
    } catch (err) {
      console.warn('Failed to read budget from central DB, using env fallback:', err);
    }

    // Check budget before proceeding
    const budget = await checkBudget(familyDb, monthlyLimit);

    if (budget.overBudget) {
      return NextResponse.json(
        {
          error: 'Monthly AI budget exceeded',
          spent: budget.spent,
          limit: monthlyLimit,
        },
        { status: 429 }
      );
    }

    // Build tree context for system prompt
    const treeContext = await buildTreeContext(familyDb, focusPersonId);

    // Load active thread context (last 10 events) so the AI knows which thread
    // it is operating in. Limit to 10 events to keep token usage bounded.
    let activeThread: ActiveThreadContext | null = null;
    if (typeof threadId === 'string') {
      const t = await getThread(familyDb, threadId);
      if (t) {
        const events = await getThreadTimeline(familyDb, threadId, { limit: 10 });
        activeThread = {
          id: t.id,
          title: t.title,
          status: t.status,
          summary: t.summary ?? null,
          recentEvents: events.map(e => ({
            eventType: e.eventType,
            reason: e.reason ?? null,
            occurredAt: e.occurredAt,
          })),
        };
      }
    }

    const systemPrompt = buildSystemPrompt(treeContext, activeThread);

    // Build provider registry for web search tools
    const registry = new ProviderRegistry();
    registry.register(new NARAProvider());
    registry.register(new ChroniclingAmericaProvider());
    const webSearch = createWebSearchProvider();
    if (webSearch) registry.register(webSearch);

    // Assemble all tools; wrap each execute in a named Sentry span so
    // per-tool latency is visible in traces.
    // The AI SDK Tool type uses a complex intersection that prevents clean
    // typed spreading. We build the tools object first, then wrap each
    // execute at the ToolSet level (which is already cast via `as unknown as
    // ToolSet` below). The wrapper preserves the original shape at runtime.
    const rawTools = {
      searchLocalTree: createSearchLocalTreeTool(familyDb),
      computeRelationship: createComputeRelationshipTool(familyDb),
      analyzeTreeGaps: createAnalyzeTreeGapsTool(familyDb),
      explainRecord: explainRecordTool,
      proposeRelationship: createProposeRelationshipTool(familyDb, {
        threadId: typeof threadId === 'string' ? threadId : null,
        actorId: ctx.userId,
      }),
      searchFamilySearch: createSearchFamilySearchTool(),
      searchWeb: createSearchWebTool(registry),
      scrapeUrl: createScrapeUrlTool({
        workerBaseUrl: process.env.WORKER_URL,
      }),
      getResearchItems: createGetResearchItemsTool(familyDb),
      extractFacts: createExtractFactsTool(),
      detectConflicts: createDetectConflictsTool(familyDb),
      suggestSearches: createSuggestSearchesTool(familyDb),
      summarizeThread: createSummarizeThreadTool(familyDb),
      suggestNextStep: createSuggestNextStepTool(familyDb),
    };

    // Wrap each tool's execute with a Sentry span. Cast is necessary because
    // Tool's intersection type prevents typed spreading; the runtime shape is
    // identical to rawTools.
    const tools = Object.fromEntries(
      Object.entries(rawTools).map(([n, t]) => [n, wrapToolExecute(n, t as ToolLike)]),
    ) as typeof rawTools;

    const model = getModel('chat');
    const userId = ctx.userId;

    const result = streamText({
      model,
      instructions: systemPrompt,
      // useChat sends UI messages (parts); the model takes model messages.
      messages: await convertToModelMessages(messages, {
        tools: tools as unknown as ToolSet,
      }),
      tools: tools as unknown as ToolSet,
      stopWhen: isStepCount(5),

      onEnd: async ({ usage }) => {
        // Record usage after stream completes
        try {
          await recordUsage(familyDb, {
            userId,
            model: 'claude-sonnet-4-5',
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            taskType: 'chat',
          });
        } catch (err) {
          console.error('Failed to record AI usage:', err);
        }
      }
    });

    return createUIMessageStreamResponse({
      stream: toUIMessageStream({ stream: result.stream }),
    });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[ai/chat POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
