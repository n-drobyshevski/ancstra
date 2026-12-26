'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { SendIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useActiveThread } from '@/lib/research/active-thread';
import { ChatMessage } from './chat-message';
import { CostBadge } from './cost-badge';

const STARTERS = ['gaps', 'records', 'next'] as const;

export interface ChatPanelProps {
  focusPersonId?: string;
  initialPrompt?: string | null;
  onPromptConsumed?: () => void;
  /** What is typed into the search page next to the chat. */
  searchQuery?: string;
}

export function ChatPanel({ focusPersonId, initialPrompt, onPromptConsumed, searchQuery }: ChatPanelProps) {
  const t = useTranslations('research.chat');
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');
  const { thread } = useActiveThread();
  const threadId = thread?.id ?? null;
  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport: new DefaultChatTransport({ api: '/api/ai/chat' }),
  });
  const busy = status === 'streaming' || status === 'submitted';

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  const ask = useCallback((text: string) => {
    sendMessage({ text }, {
      body: { focusPersonId, threadId, ...(searchQuery && { searchContext: `User was searching for: "${searchQuery}".` }) },
    });
  }, [sendMessage, focusPersonId, threadId, searchQuery]);

  // A question brought along by the button that opened the chat.
  useEffect(() => {
    if (!initialPrompt) return;
    ask(initialPrompt);
    onPromptConsumed?.();
  }, [initialPrompt]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => {
    if (busy || !input.trim()) return;
    ask(input);
    setInput('');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-10 items-center justify-between gap-2 px-4">
        <CostBadge />
        {messages.length > 0 && <Button variant="ghost" onClick={() => setMessages([])}>{t('restart')}</Button>}
      </div>
      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        {messages.length === 0 && (
          <div className="space-y-3 pt-2">
            <p className="text-sm text-muted-foreground">{t('intro')}</p>
            <ul className="space-y-1.5">
              {STARTERS.map((s) => (
                <li key={s}>
                  <Button variant="outline" className="h-auto min-h-8 w-full justify-start py-1.5 text-left whitespace-normal" onClick={() => ask(t(`starter.${s}`))}>
                    {t(`starter.${s}`)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((message) => <ChatMessage key={message.id} message={message} />)}
        {busy && <p role="status" className="text-sm text-muted-foreground">{t('thinking')}</p>}
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/50 px-3 py-2 text-sm text-destructive">
            {t(error.message.includes('budget') ? 'overBudget' : 'failed')}
          </p>
        )}
      </div>
      <form className="flex items-end gap-2 border-t border-border p-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
          aria-label={t('question')}
          placeholder={t('placeholder')}
          className="max-h-32 min-h-10 resize-none"
          rows={1}
        />
        <Button type="submit" size="icon" className="h-10 w-10" disabled={busy || !input.trim()} aria-label={t('send')}>
          <SendIcon aria-hidden />
        </Button>
      </form>
    </div>
  );
}
