import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAiConversationScope } from '@/hooks/useAiConversationScope';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bot, Eraser, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import LeoLogo from '@/components/ui/LeoLogo';
import { cn } from '@/lib/utils';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import ChatCharts from './ChatCharts';
import ChatRichText from './ChatRichText';
import AnswerActions from './AnswerActions';
import { isLabelsAction } from './chatActions';
import JumpToLatest from './JumpToLatest';
import TypedAnswer from './TypedAnswer';
import WorkingStatus from './WorkingStatus';
import { useChatFollow } from './useChatFollow';
import { sanitizeChatCharts } from '@/lib/ai/chatCharts';

// O motor do Copilot (intenções, consultas, ações) só é baixado quando o chat
// é aberto ou usado, para não pesar na abertura de todas as telas.
const loadAssistantEngine = () => import('@/lib/assistant/leoAssistant');
const loadActionExecutor = () => import('@/lib/ai/aiActionExecutor');
const preloadAssistant = () => { loadAssistantEngine().catch(() => {}); loadActionExecutor().catch(() => {}); };

// Desenho e 3D da peça abertos sobre a tela atual, sem navegar.
const PieceDetailDialog = lazy(() => import('@/components/consultation/PieceDetailDialog'));
const ChatLabelsDialog = lazy(() => import('./ChatLabelsDialog'));

const WELCOME = {
  id: 'welcome',
  role: 'assistant',
  content: 'Olá! Sou o Copilot Industrial. Posso consultar lotes, analisar a produção real, preparar relatórios e ajudar você a navegar pelo sistema.',
  suggestions: ['Localizar um lote', 'Insights dos últimos 7 dias', 'Como registrar produção?'],
};

const QUICK_PROMPTS = ['Localizar um lote', 'Insights produtivos', 'Ajuda para navegar'];
const CHAT_STORAGE_VERSION = 'v3';
const emptyContext = () => ({ lastReport: null, lastFilters: null, pendingAction: null });

function safeErrorMessage(error, fallback) {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  return message && message.length <= 500 && !/bearer\s|access_token|apikey|password|postgres|\n\s*at\s|https?:\/\//i.test(message) ? message : fallback;
}

function storedMessage(message) {
  return {
    id: message.id, role: message.role, content: message.content,
    ...(message.error ? { error: true } : {}),
    ...(sanitizeChatCharts(message.charts) ? { charts: sanitizeChatCharts(message.charts) } : {}),
    ...(message.suggestions ? { suggestions: message.suggestions.filter((value) => typeof value === 'string') } : {}),
    ...(message.actions ? { actions: message.actions.filter((action) => action.path && !action.action).map(({ label, path }) => ({ label, path })) } : {}),
  };
}

function storageKey(scopeKey) {
  return `leo-assistant-chat:${CHAT_STORAGE_VERSION}:${scopeKey}`;
}

function loadMessages(scopeKey) {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(scopeKey)) || '[]');
    return Array.isArray(parsed) && parsed.length ? parsed.filter((message) => ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string').slice(-24).map(storedMessage) : [WELCOME];
  } catch {
    return [WELCOME];
  }
}

export default function LeoAssistantChat({ user }) {
  const scopeKey = useAiConversationScope(user);
  return <ScopedLeoAssistantChat key={scopeKey} user={user} scopeKey={scopeKey} />;
}

function ScopedLeoAssistantChat({ user, scopeKey }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [pieceDetail, setPieceDetail] = useState(null);
  const [labels, setLabels] = useState(null);
  const pieceDetailRef = useRef(null);
  pieceDetailRef.current = pieceDetail;
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState(() => loadMessages(scopeKey));
  const [lastLotCode, setLastLotCode] = useState('');
  const [conversationContext, setConversationContext] = useState(emptyContext);
  const follow = useChatFollow({ messages, loading, enabled: open });
  const typed = (id) => setMessages((current) => current.map((message) => (message.id === id ? { ...message, typing: false } : message)));
  const active = useRef(null);
  const revision = useRef(0);
  const busy = useRef(false);
  const [unread, setUnread] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => () => { revision.current += 1; active.current?.abort(); }, []);
  // A bolinha verde indica só resposta nova ainda não vista.
  useEffect(() => { if (open) setUnread(false); }, [open]);

  const isCurrent = (request) => revision.current === request.revision && !request.controller.signal.aborted && getWorkspaceContext() === request.workspace;
  const beginRequest = () => {
    const request = { revision: ++revision.current, controller: new AbortController(), workspace: getWorkspaceContext() };
    active.current = request.controller; busy.current = true; setLoading(true);
    return request;
  };
  const finishRequest = (request) => {
    if (revision.current === request.revision) { active.current = null; busy.current = false; setLoading(false); }
  };

  const persistedMessages = useMemo(() => messages.slice(-24).map(storedMessage), [messages]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(scopeKey), JSON.stringify(persistedMessages));
    } catch {
      // A conversa continua na sessão mesmo se o armazenamento estiver indisponível.
    }
  }, [persistedMessages, scopeKey]);

  // Ao abrir, mostra a última mensagem.
  const { jump } = follow;
  useEffect(() => { if (open) jump(); }, [open, jump]);

  useEffect(() => {
    const closeOnEscape = (event) => {
      // Com o desenho aberto, o Esc fecha só o modal e a conversa continua.
      if (event.key === 'Escape' && !pieceDetailRef.current && !document.querySelector('[role="dialog"]')) setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, []);

  const clearConversation = () => {
    revision.current += 1; active.current?.abort(); active.current = null; busy.current = false; setLoading(false); setInput('');
    setMessages([WELCOME]);
    setUnread(false);
    setLastLotCode('');
    setConversationContext(emptyContext());
  };

  const appendAssistantAnswer = (answer) => {
    if (!answer.contextPatch?.lastConsultationSearch) setConversationContext((current) => ({ ...current, lastConsultationSearch: null }));
    if (answer.context?.lastLotCode) setLastLotCode(answer.context.lastLotCode);
    if (answer.contextPatch) {
      setConversationContext((current) => ({ ...current, ...answer.contextPatch }));
    }
    if (answer.pendingAction) {
      setConversationContext((current) => ({ ...current, pendingAction: answer.pendingAction }));
    }
    const { openPieceId, ...message } = answer;
    if (!openRef.current) setUnread(true);
    setMessages((current) => [
      ...current,
      { id: `assistant-${Date.now()}`, role: 'assistant', ...message, typing: true },
    ]);
    if (openPieceId) setPieceDetail(openPieceId);
  };

  const sendQuestion = async (value = input) => {
    const question = String(value || '').trim();
    if (!question || busy.current) return;

    const userMessage = { id: `user-${Date.now()}`, role: 'user', content: question };
    setMessages((current) => [...current, userMessage]);
    setInput('');
    const request = beginRequest();
    const history = messages.filter((message) => message.id !== 'welcome' && !message.error).map(({ role, content }) => ({ role, content }));

    try {
      const { askLeoAssistant } = await loadAssistantEngine();
      const answer = await askLeoAssistant(question, {
        user,
        lastLotCode,
        currentPath: location.pathname,
        conversationContext, history, queryClient, signal: request.controller.signal,
      });
      if (!isCurrent(request)) return;
      appendAssistantAnswer(answer);
    } catch (error) {
      if (!isCurrent(request)) return;
      setMessages((current) => [
        ...current,
        {
          id: `assistant-error-${Date.now()}`,
          role: 'assistant',
          error: true,
          content: safeErrorMessage(error, 'Não consegui consultar os dados agora. Verifique sua conexão e sua permissão de acesso, depois tente novamente.'),
        },
      ]);
    } finally {
      finishRequest(request);
    }
  };

  const goTo = (path) => {
    if (!path) return;
    if (!/^\/(?!\/)/.test(path)) return; // só páginas do próprio sistema
    navigate(path);
    setOpen(false);
  };

  const handleAssistantAction = async (action) => {
    if (busy.current) return;
    if (!action?.action) {
      goTo(action?.path);
      return;
    }
    if (action.action === 'open_labels') {
      if (isLabelsAction(action)) setLabels(action);
      return;
    }
    if (action.action === 'open_piece_detail') {
      if (action.pieceId) setPieceDetail(action.pieceId);
      return;
    }

    if (action.action === 'cancel_pending_action') {
      setConversationContext((current) => ({ ...current, pendingAction: null }));
      setMessages((current) => [
        ...current,
        { id: `assistant-cancel-${Date.now()}`, role: 'assistant', content: 'Ação cancelada.' },
      ]);
      return;
    }

    if (action.action !== 'confirm_pending_action') return;

    const pending = conversationContext.pendingAction;
    if (!pending) {
      setMessages((current) => [
        ...current,
        {
          id: `assistant-missing-action-${Date.now()}`,
          role: 'assistant',
          content: 'Não encontrei a ação pendente para confirmar. Peça o envio novamente, por favor.',
        },
      ]);
      return;
    }

    const payload = {
      ...pending.payload,
      ...(action.payloadOverride || {}),
      confirmedExternal: pending.payload.confirmedExternal || action.payloadOverride?.confirmedExternal,
      confirmedVolume: pending.payload.confirmedVolume || action.payloadOverride?.confirmedVolume,
      confirmedCancel: pending.payload.confirmedCancel || action.payloadOverride?.confirmedCancel,
    };

    const request = beginRequest();
    try {
      const { executeAiAction } = await loadActionExecutor();
      const answer = await executeAiAction(payload, { user, conversationContext });
      if (!isCurrent(request)) return;
      setConversationContext((current) => ({ ...current, pendingAction: null }));
      appendAssistantAnswer(answer);
    } catch (error) {
      if (!isCurrent(request)) return;
      setMessages((current) => [
        ...current,
        {
          id: `assistant-action-error-${Date.now()}`,
          role: 'assistant',
          error: true,
          content: safeErrorMessage(error, 'Não foi possível executar a ação confirmada.'),
        },
      ]);
    } finally {
      finishRequest(request);
    }
  };

  return (
    <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] right-[calc(0.75rem+env(safe-area-inset-right,0px))] sm:right-[calc(1.25rem+env(safe-area-inset-right,0px))] z-40 pointer-events-none">
      {open && (
        <section
          className="pointer-events-auto mb-3 w-[calc(100vw-24px)] sm:w-[400px] h-[min(620px,calc(100dvh-100px-env(safe-area-inset-bottom,0px)-env(safe-area-inset-top,0px)))] sm:h-[min(620px,calc(100dvh-92px-env(safe-area-inset-bottom,0px)-env(safe-area-inset-top,0px)))] bg-card border border-border shadow-2xl rounded-lg overflow-hidden flex flex-col"
          aria-label="Assistente Leo"
        >
          <header className="h-16 px-3.5 flex items-center gap-3 border-b border-border bg-card shrink-0">
            <LeoLogo size="sm" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-foreground">Copilot Industrial</h2>
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Online
              </p>
            </div>
            <button
              type="button"
              onClick={clearConversation}
              className="w-9 h-9 inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary rounded-md transition-colors"
              title="Limpar conversa"
              aria-label="Limpar conversa"
            >
              <Eraser className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-9 h-9 inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary rounded-md transition-colors"
              title="Fechar assistente"
              aria-label="Fechar assistente"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={follow.logRef} onScroll={follow.onScroll} className="flex-1 overflow-y-auto px-3.5 py-4 space-y-4 bg-background/45">
            {messages.map((message) => (
              <div key={message.id} className={cn('flex gap-2.5', message.role === 'user' && 'justify-end')}>
                {message.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-md bg-[#76FB91] text-black flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4" />
                  </div>
                )}
                <div className={cn('max-w-[84%] space-y-2', message.role === 'user' && 'items-end')}>
                  <div className={cn(
                    'px-3.5 py-2.5 rounded-lg text-sm leading-relaxed whitespace-pre-line border',
                    message.role === 'user'
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-card text-foreground border-border/80',
                  )}>
                    {message.role === 'assistant' ? <TypedAnswer text={message.content} active={Boolean(message.typing)} onGrow={follow.grow} onDone={() => typed(message.id)}>{(shown) => <ChatRichText text={shown} />}</TypedAnswer> : message.content}
                  </div>
                  {!message.typing && message.role === 'assistant' && <ChatCharts charts={message.charts} />}
                  {!message.typing && message.role === 'assistant' && !message.error && message.id !== 'welcome' && <AnswerActions message={message} />}
                  {!!message.actions?.length && (
                    <div className="flex flex-wrap gap-1.5">
                      {message.actions.map((action) => (
                        <button
                          key={`${message.id}-${action.path || action.action || action.label}`}
                          type="button"
                          onClick={() => handleAssistantAction(action, message)}
                          disabled={loading}
                          className="text-xs px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/20 hover:bg-emerald-100 dark:hover:bg-emerald-950/40 transition-colors"
                        >
                          {action.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {!!message.suggestions?.length && (
                    <div className="flex flex-wrap gap-1.5">
                      {message.suggestions.map((suggestion) => (
                        <button
                          key={`${message.id}-${suggestion}`}
                          type="button"
                          onClick={() => sendQuestion(suggestion)}
                          className="text-xs px-2.5 py-1.5 rounded-md border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                        >
                          {suggestion}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex gap-2.5 items-center">
                <div className="w-7 h-7 rounded-md bg-[#76FB91] text-black flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
                <div className="h-9 px-3 rounded-lg border border-border bg-card flex items-center text-xs text-muted-foreground" aria-label="Consultando dados">
                  <WorkingStatus text="Consultando…" />
                </div>
              </div>
            )}
            <div ref={follow.endRef} className="h-px" />
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
            <JumpToLatest away={follow.away} unseen={follow.unseen} loading={loading} onClick={follow.jump} />
          </div>
          </div>

          <footer className="border-t border-border bg-card p-3 shrink-0">
            <div className="flex gap-1.5 overflow-x-auto pb-2 scrollbar-none">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuestion(prompt)}
                  disabled={loading}
                  className="shrink-0 text-[11px] px-2.5 py-1 rounded-md bg-secondary text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    sendQuestion();
                  }
                }}
                rows={1}
                placeholder="Pergunte sobre um lote ou indicador..."
                className="min-h-10 max-h-24 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                aria-label="Mensagem para o Assistente Leo"
              />
              <button
                type="button"
                onClick={() => sendQuestion()}
                disabled={!input.trim() || loading}
                className="w-10 h-10 inline-flex items-center justify-center rounded-md bg-foreground text-background hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
                title="Enviar mensagem"
                aria-label="Enviar mensagem"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </footer>
        </section>
      )}

      <div className="relative ml-auto w-14">
        {!open && loading && (
          <div role="status" aria-label="Copilot pensando" className="absolute -top-9 right-0 flex h-7 items-center gap-1 rounded-full rounded-br-sm border border-border bg-card px-3 shadow-lg">
            {[0, 150, 300].map((delay) => <span key={delay} className="h-1.5 w-1.5 rounded-full bg-emerald-600 motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />)}
          </div>
        )}
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          onPointerEnter={preloadAssistant}
          onFocus={preloadAssistant}
          className="pointer-events-auto w-14 h-14 rounded-full bg-[#00522d] text-[#fff200] border-2 border-white shadow-xl flex items-center justify-center hover:scale-105 active:scale-95 transition-transform relative"
          aria-label={open ? 'Fechar Copilot Industrial' : 'Abrir Copilot Industrial'}
          title={open ? 'Fechar Copilot Industrial' : unread ? 'Copilot respondeu' : 'Abrir Copilot Industrial'}
        >
          {open ? <MessageCircle className="w-6 h-6" /> : <Sparkles className="w-6 h-6" />}
          {!open && !loading && unread && <span data-testid="copilot-unread" className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#76FB91] border-2 border-[#00522d]" />}
        </button>
        <span role="status" className="sr-only">{!open && !loading && unread ? 'O Copilot respondeu.' : ''}</span>
      </div>
      {labels && <Suspense fallback={null}><ChatLabelsDialog request={labels} onClose={() => setLabels(null)} /></Suspense>}
      {pieceDetail && <Suspense fallback={null}><PieceDetailDialog pieceId={pieceDetail} onClose={() => setPieceDetail(null)} /></Suspense>}
    </div>
  );
}

