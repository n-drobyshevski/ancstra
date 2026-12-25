import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test';

// The route under test streams with whatever getModel() returns; a mock model
// records the prompt it receives and answers with a fixed text.
const captured: { prompt?: unknown } = {};
const mockModel = new MockLanguageModelV4({
  doStream: async (options) => {
    captured.prompt = options.prompt;
    return {
      stream: convertArrayToReadableStream([
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'Hello from the model' },
        { type: 'text-end', id: 't1' },
        {
          type: 'finish',
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 4, text: 4, reasoning: 0 },
          },
        },
      ]),
    };
  },
});

const recordUsage = vi.fn(async () => undefined);

vi.mock('@/lib/auth/api-guard', () => ({
  withAuthAndExperimental: vi.fn(async () => ({
    ctx: { userId: 'user-1', familyId: 'fam-1' },
    familyDb: {},
  })),
  handleAuthError: (err: unknown) => { throw err; },
}));

vi.mock('@ancstra/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ancstra/db')>()),
  createCentralDb: () => { throw new Error('no central db in tests'); },
}));

vi.mock('@ancstra/ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ancstra/ai')>()),
  getModel: () => mockModel,
  checkBudget: vi.fn(async () => ({ overBudget: false, spent: 0 })),
  recordUsage: (...args: unknown[]) => recordUsage(...(args as [])),
  buildTreeContext: vi.fn(async () => 'TREE'),
  buildSystemPrompt: vi.fn(() => 'SYSTEM PROMPT'),
}));

import { POST } from '@/app/api/ai/chat/route';

function chatRequest(messages: unknown) {
  return new Request('http://localhost/api/ai/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages }),
  });
}

describe('POST /api/ai/chat', () => {
  beforeEach(() => {
    captured.prompt = undefined;
    recordUsage.mockClear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('converts useChat UI messages into a model prompt and streams the reply', async () => {
    const res = await POST(
      chatRequest([
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Who was my great-grandfather?' }] },
      ]),
    );

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Hello from the model');

    expect(captured.prompt).toEqual([
      { role: 'system', content: 'SYSTEM PROMPT' },
      {
        role: 'user',
        content: [{ type: 'text', text: 'Who was my great-grandfather?' }],
        providerOptions: undefined,
      },
    ]);
    expect(recordUsage).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ userId: 'user-1', inputTokens: 10, outputTokens: 4, taskType: 'chat' }),
    );
  });

  it('rejects a body without a messages array', async () => {
    const res = await POST(chatRequest(undefined));
    expect(res.status).toBe(400);
  });
});
