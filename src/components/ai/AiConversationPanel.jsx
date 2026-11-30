import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAiConversationScope } from '@/hooks/useAiConversationScope';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import ReactMarkdown from 'react-markdown';
import ChatTable, { splitTables } from '@/components/assistant/ChatTable';
import { Link } from 'react-router-dom';
import { isConsultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';
import { Send, Square, RefreshCw, Lock, MessageSquare, Wrench, Sparkles, Layers, Package, ScanLine, Gauge, ShieldCheck, Repeat, Truck, Search, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import AnswerActions from '@/components/assistant/AnswerActions';
import { isLabelsAction, isPieceAction, isVacationPlanHref } from '@/components/assistant/chatActions';
import JumpToLatest from '@/components/assistant/JumpToLatest';
import TypedAnswer from '@/components/assistant/TypedAnswer';
import WorkingStatus from '@/components/assistant/WorkingStatus';
import { useChatFollow } from '@/components/assistant/useChatFollow';
import { supabase } from '@/lib/supabaseClient';
import { askConversation, getConversationStatus } from '@/lib/ai/aiConversationService';
import AiAssistantPanel from './AiAssistantPanel';
import ChatCharts from '@/components/assistant/ChatCharts';

const welcome = { role: 'assistant', content: 'Pergunte qualquer coisa sobre a fábrica: lotes, pedidos, clientes, peças (medidas, cor e material), coletas, metas, paradas, qualidade, reposições e expedição. Eu consulto e cruzo os dados do setor aberto e posso montar tabelas e gráficos. Também posso debater melhorias e explicar indicadores.' };
// Tarefas prontas: perguntas escritas como a fábrica fala.
const prompts = [
  [ScanLine, 'Última coleta', 'Qual foi a última coleta no sistema?'],
  [Layers, 'Lotes em andamento', 'Quais lotes estão mais atrasados e o que falta em cada um?'],
  [Gauge, 'Desempenho', 'Como foi o desempenho das células nos últimos 7 dias?'],
  [Repeat, 'Reposições', 'Quantas reposições estão pendentes e quais são os principais motivos?'],
  [ShieldCheck, 'Qualidade', 'Quais defeitos mais apareceram nesta semana e o que você recomenda?'],
  [Sparkles, 'Melhorias', 'Que melhorias práticas você sugere para aumentar a produtividade sem comprometer a qualidade?'],
];
const capabilities = [[Layers, 'Lotes e pedidos'], [Package, 'Peças e materiais'], [ScanLine, 'Coletas'], [Gauge, 'Metas e desempenho'], [ShieldCheck, 'Qualidade e paradas'], [Repeat, 'Reposições'], [Truck, 'Expedição']];
const PieceDetailDialog = lazy(() => import('@/components/consultation/PieceDetailDialog'));
const ChatLabelsDialog = lazy(() => import('@/components/assistant/ChatLabelsDialog'));
const STEP_LABELS = { planejar_ferias: 'férias e períodos aquisitivos', preparar_etiquetas: 'etiquetas e reposição', cruzar_lote_pedido_carga: 'lote, pedido e carga', abrir_peca: 'desenho da peça', consultar_dados: 'registros do sistema', consultar_producao: 'produção e metas', buscar_pecas: 'peças', ultimas_movimentacoes: 'últimas coletas', listar_lotes_em_andamento: 'lotes em andamento', descobrir_sistema: 'busca no sistema', consultar_funcao: 'cálculos das telas', agrupar_dados: 'totais e rankings' };
function Orb({ busy = false, size = 'h-9 w-9' }) {
  return <span aria-hidden="true" className={`relative flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#00522d] to-emerald-500 text-[#fff200] shadow-md ${size}`}>
    {busy && <span className="absolute inset-0 rounded-2xl bg-emerald-400/40 motion-safe:animate-ping" />}
    <Sparkles className="relative h-1/2 w-1/2" />
  </span>;
}
const selectClass = 'h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground min-w-0';
function SafeLink({ href, children }) {
  if (!/^https:\/\//i.test(href || '')) return <span>{children}</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="underline text-emerald-700 dark:text-emerald-300 break-all">{children}</a>;
}

export default function AiConversationPanel({ user }) {
  const scopeKey = useAiConversationScope(user);
  return <ScopedAiConversationPanel key={scopeKey} user={user} />;
}

function ScopedAiConversationPanel({ user }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState('chat');
  const [pieceId, setPieceId] = useState(null);
  const [labels, setLabels] = useState(null);
  const [messages, setMessages] = useState([welcome]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [sectors, setSectors] = useState([]);
  const [sectorId, setSectorId] = useState('');
  const [cell, setCell] = useState('');
  const [days, setDays] = useState(7);
  const busy = useRef(false);
  const active = useRef(null);
  const connection = useRef(null);
  const revision = useRef(0);
  const follow = useChatFollow({ messages, loading, enabled: mode === 'chat' && messages.length > 1 });
  const typed = useCallback((target) => setMessages((current) => current.map((message) => (message === target ? { ...message, typing: false } : message))), []);
  const refreshStatus = useCallback(async (signal) => {
    connection.current?.abort();
    const controller = new AbortController(); connection.current = controller;
    const abort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const result = await getConversationStatus(controller.signal);
      if (!controller.signal.aborted) { setStatus(result); setStatusError(''); }
    } catch (error) {
      if (!controller.signal.aborted) { setStatus(null); setStatusError(error.message); }
    } finally { signal?.removeEventListener('abort', abort); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    revision.current += 1; active.current?.abort(); busy.current = false; setLoading(false);
    setMessages([welcome]); setSectors([]); setStatus(null); setStatusError(''); setSectorId(''); setCell('');
    if (user?.id) {
      void refreshStatus(controller.signal);
      supabase.from('sectors').select('id,name').eq('active', true).order('name').then(({ data, error }) => {
        if (controller.signal.aborted) return;
        setSectors(error ? [] : data || []);
        // Começa no setor já escolhido no topo da tela (ou no único disponível).
        const current = getWorkspaceContext()?.id;
        if (!error && current && data?.some((sector) => sector.id === current)) setSectorId(current);
        else if (!error && data?.length === 1) setSectorId(data[0].id);
      });
    }
    return () => { controller.abort(); active.current?.abort(); connection.current?.abort(); revision.current += 1; };
  }, [user?.id, refreshStatus]);

  const resetConversation = () => {
    revision.current += 1; active.current?.abort(); busy.current = false;
    setLoading(false); setMessages([welcome]); setInput('');
  };
  const ask = async (value = input) => {
    const question = String(value || '').trim();
    if (!question || busy.current) return;
    // O agente sempre responde com os dados do sistema: sem setor, pede a escolha.
    if (!sectorId && !getWorkspaceContext() && sectors.length) { setStatusError('Selecione o setor para consultar os dados da operação.'); return; }
    busy.current = true; setLoading(true); setStatusError('');
    const currentRevision = revision.current;
    const workspace = getWorkspaceContext();
    const controller = new AbortController(); active.current = controller;
    const history = messages.slice(1).filter((message) => !message.error).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: 'user', content: question }]); setInput('');
    try {
      const answer = await askConversation(question, { user, history, includeData: true, sectorId, cell, days, queryClient, signal: controller.signal });
      if (currentRevision === revision.current && !controller.signal.aborted && getWorkspaceContext() === workspace) setMessages((current) => [...current, { ...answer, role: 'assistant', typing: true }]);
    } catch (error) {
      if (currentRevision === revision.current && !controller.signal.aborted && getWorkspaceContext() === workspace) setMessages((current) => [...current, { role: 'assistant', error: true, content: error.message || 'Não foi possível concluir a consulta.' }]);
    } finally {
      if (currentRevision === revision.current) { busy.current = false; setLoading(false); active.current = null; }
    }
  };
  const stop = () => { revision.current += 1; active.current?.abort(); busy.current = false; setLoading(false);
    setMessages((current) => [...current, { role: 'assistant', error: true, content: 'Espera cancelada. Nenhuma ação operacional foi executada. O provedor pode concluir o processamento já iniciado.' }]); };
  const changeScope = (change) => { resetConversation(); change(); };
  const fresh = messages.length === 1;
  // Com setor aberto no topo da tela, é ele que vale para as perguntas.
  const workspaceId = getWorkspaceContext()?.id || '';
  const engine = loading ? 'Pensando…' : status?.conversational ? 'Motor conversacional configurado' : statusError ? 'Conexão não confirmada' : 'Verificando conexão…';

  return <div className="space-y-3">
    <div className="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1" role="group" aria-label="Modo da IA">
      <Button size="sm" variant={mode === 'chat' ? 'default' : 'ghost'} onClick={() => setMode('chat')} className="gap-2"><MessageSquare className="h-4 w-4" />Conversar e analisar</Button>
      <Button size="sm" variant={mode === 'commands' ? 'default' : 'ghost'} onClick={() => setMode('commands')} disabled={loading} className="gap-2"><Wrench className="h-4 w-4" />Comandos e relatórios</Button>
    </div>
    {mode === 'commands' ? <AiAssistantPanel user={user} /> : <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label="Agente Copilot" className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <header className="flex flex-wrap items-center gap-3 border-b border-border bg-gradient-to-r from-emerald-500/10 to-transparent px-4 py-3">
          <Orb busy={loading} size="h-11 w-11" />
          <div className="min-w-0 flex-1 basis-44">
            <h2 className="text-sm font-bold text-foreground">Copilot · Agente industrial</h2>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${statusError ? 'bg-amber-500' : loading ? 'bg-sky-500 motion-safe:animate-pulse' : status?.conversational ? 'bg-emerald-500' : 'bg-muted-foreground'}`} />{engine}</p>
          </div>
          <span className="order-last inline-flex w-full items-center justify-center gap-1.5 sm:order-none sm:w-auto rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-foreground"><Lock aria-hidden="true" className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />Somente dados do sistema</span>
          <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => refreshStatus()} disabled={loading} aria-label="Verificar conexão"><RefreshCw className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={resetConversation}>Nova conversa</Button></div>
        </header>
        <div role="group" aria-label="Contexto do agente" className="grid grid-cols-2 gap-2 border-b border-border px-4 py-3 sm:grid-cols-3">
          <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">Setor<select aria-label="Setor da análise" value={workspaceId || sectorId} disabled={loading || Boolean(workspaceId)} onChange={(event) => changeScope(() => { setSectorId(event.target.value); setCell(''); })} className={selectClass}><option value="">Selecione o setor</option>{workspaceId && !sectors.some((sector) => sector.id === workspaceId) && <option value={workspaceId}>Setor aberto no topo</option>}{sectors.map((sector) => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select></label>
          <label className="grid gap-1 text-[11px] font-semibold text-muted-foreground">Período<select aria-label="Período da análise" value={days} disabled={loading} onChange={(event) => changeScope(() => setDays(Number(event.target.value)))} className={selectClass}><option value={1}>Hoje</option><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option></select></label>
          <label className="col-span-2 grid gap-1 text-[11px] font-semibold text-muted-foreground sm:col-span-1">Célula (opcional)<input aria-label="Célula da análise" value={cell} disabled={loading} onChange={(event) => changeScope(() => setCell(event.target.value))} className={selectClass} placeholder="Todas as células" /></label>
        </div>
        {statusError && <p role="alert" className="mx-4 mt-3 rounded-md border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-foreground">{statusError}</p>}
        <div className="relative">
        <div ref={follow.logRef} onScroll={follow.onScroll} role="log" aria-label="Conversa com a IA" aria-live="polite" aria-busy={loading} className="h-[min(620px,60vh)] min-h-72 space-y-5 overflow-y-auto px-4 py-4">
          {fresh && <div className="mx-auto flex max-w-2xl flex-col items-center gap-4 py-4 text-center">
            <Orb size="h-16 w-16" />
            <h3 className="font-display text-xl font-extrabold text-foreground">O que você quer saber da fábrica?</h3>
            <p className="text-sm text-muted-foreground">{welcome.content}</p>
            <div className="grid w-full gap-2 text-left sm:grid-cols-2">{prompts.map(([Icon, label, prompt]) => <button key={label} type="button" disabled={loading} onClick={() => ask(prompt)} className="group flex items-start gap-3 rounded-xl border border-border bg-background p-3 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="min-w-0 flex-1 text-left"><span className="block text-sm font-semibold text-foreground">{label}</span><span className="block text-xs text-muted-foreground">{prompt}</span></span>
            </button>)}</div>
          </div>}
          {messages.slice(1).map((message, index) => <article key={index} className={`flex gap-3 text-sm ${message.role === 'user' ? 'justify-end' : ''}`}>
            {message.role === 'assistant' && <Orb />}
            <div className={`min-w-0 rounded-2xl border px-4 py-3 ${message.role === 'user' ? 'max-w-[85%] rounded-br-sm border-primary/20 bg-primary/10' : `flex-1 rounded-tl-sm bg-background ${message.error ? 'border-amber-400/50' : 'border-border'}`}`}>
              <div className="mb-1 text-xs font-semibold text-muted-foreground">{message.role === 'user' ? 'Você' : 'Copilot'}</div>
              {message.steps?.length > 0 && <p className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground"><Search aria-hidden="true" className="h-3 w-3" />Consultou:{message.steps.filter((step) => STEP_LABELS[step]).map((step) => <span key={step} className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-foreground"><CheckCircle2 aria-hidden="true" className="h-3 w-3 text-emerald-600" />{STEP_LABELS[step]}</span>)}</p>}
              <TypedAnswer text={message.content} active={Boolean(message.typing)} onGrow={follow.grow} onDone={() => typed(message)}>{(shown) => <div className="space-y-2 break-words [&_p]:my-2 [&_p]:whitespace-pre-line [&_li]:whitespace-pre-line [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_h2]:font-bold [&_h3]:font-semibold [&_pre]:overflow-x-auto [&_pre]:bg-muted [&_pre]:p-3">
                {splitTables(shown).map((segment, segmentIndex) => segment.type === 'table'
                  ? <ChatTable key={segmentIndex} header={segment.header} rows={segment.rows} />
                  : <ReactMarkdown key={segmentIndex} skipHtml components={{ a: SafeLink, img: () => null }}>{segment.text}</ReactMarkdown>)}
              </div>}</TypedAnswer>
              {!message.typing && message.role === 'assistant' && message.charts && <div className="mt-3"><ChatCharts charts={message.charts} /></div>}
              {message.actions?.some(action => isConsultationSearchHref(action.path) || isVacationPlanHref(action.path)) && <div className="mt-3 flex flex-wrap gap-2">{message.actions.filter(action => isConsultationSearchHref(action.path) || isVacationPlanHref(action.path)).map(action => <Button key={action.path} asChild size="sm" variant="outline"><Link to={action.path}>{action.label}</Link></Button>)}</div>}
              {message.actions?.some(isPieceAction) && <div className="mt-2 flex flex-wrap gap-2">{message.actions.filter(isPieceAction).map((action) => <Button key={action.pieceId} type="button" size="sm" onClick={() => setPieceId(action.pieceId)}>{action.label}</Button>)}</div>}
              {message.actions?.some(isLabelsAction) && <div className="mt-2 flex flex-wrap gap-2">{message.actions.filter(isLabelsAction).map((action) => <Button key={`${action.kind}:${action.id}`} type="button" size="sm" onClick={() => setLabels(action)}>{action.label}</Button>)}</div>}
              {message.generatedAt && <p className="text-[11px] text-muted-foreground mt-3">Dados do sistema · {new Date(message.generatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>}
              {message.warning && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{message.warning}</p>}
              {message.snapshot && <details className="mt-3 rounded-md border border-border p-2 text-xs"><summary className="cursor-pointer font-medium">Fontes, período e cobertura {message.snapshot.status === 'unavailable' ? '— consulta indisponível' : `— ${message.snapshot.sector}`}</summary>
                {message.snapshot.range && <p className="mt-2">{message.snapshot.range.startDate} a {message.snapshot.range.endDate} · {message.snapshot.cells?.join(', ')}</p>}
                {message.snapshot.warning && <p className="mt-2">{message.snapshot.warning}</p>}
                {Object.entries(message.snapshot.coverage || {}).map(([table, item]) => <p key={table} className="mt-1">{table}: {item.rowsRead} de {item.total ?? 'total desconhecido'} registros · {item.complete ? 'consulta completa' : 'parcial/indisponível'}</p>)}
                {[...(message.snapshot.warnings || []), message.snapshot.scopeNotice].filter(Boolean).map((warning, warningIndex) => <p key={warningIndex} className="mt-2 text-muted-foreground">{warning}</p>)}
              </details>}
              {message.auditWarning && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{message.auditWarning}</p>}
              {!message.typing && message.role === 'assistant' && !message.error && <AnswerActions message={message} />}
            </div>
          </article>)}
          {loading && <div className="flex items-center gap-3">
            <Orb busy />
            <div className="rounded-2xl rounded-tl-sm border border-border bg-background px-4 py-3 text-sm text-muted-foreground"><WorkingStatus text="Consultando o sistema e preparando a resposta…" /></div>
          </div>}
          <div ref={follow.endRef} className="h-px" />
        </div>
        {/* Fixo na janela quando o fim sai de vista pela rolagem da página. */}
        {messages.length > 1 && <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] z-30 flex justify-center px-20">
          <JumpToLatest away={follow.away} unseen={follow.unseen} loading={loading} onClick={follow.jump} />
        </div>}
        </div>
        <div className="border-t border-border p-3">
          <div className="flex items-end gap-2 rounded-2xl border border-input bg-background p-2 focus-within:ring-2 focus-within:ring-ring"><Textarea aria-label="Pergunta para a IA" value={input} maxLength={4000} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(); } }} placeholder="Pergunte do seu jeito: lote, pedido, peça, produção…" className="min-h-12 resize-none border-0 bg-transparent shadow-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0" />
            {loading ? <Button size="icon" variant="outline" onClick={stop} aria-label="Cancelar espera"><Square className="h-4 w-4" /></Button> : <Button size="icon" disabled={!input.trim()} onClick={() => ask()} aria-label="Enviar pergunta"><Send className="h-4 w-4" /></Button>}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">Enter envia · Shift+Enter quebra a linha. O contexto da conversa é mantido nesta tela; perguntas e resumos podem ser registrados na auditoria do sistema. Avalie as sugestões antes de aplicá-las.</p>
        </div>
      </section>
      <aside aria-label="Capacidades do agente" className="space-y-3">
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">O que o agente consulta</h3>
          <ul className="flex flex-wrap gap-1.5">{capabilities.map(([Icon, label]) => <li key={label} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs text-foreground"><Icon aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />{label}</li>)}</ul>
          <p className="text-xs text-muted-foreground">Somente leitura, no setor escolhido e com as suas permissões: ele não grava produção nem altera cadastros. A pesquisa na internet fica desativada para proteger o sistema e os dados.</p>
        </div>
      </aside>
    </div>}
    {labels && <Suspense fallback={null}><ChatLabelsDialog request={labels} onClose={() => setLabels(null)} /></Suspense>}
    {pieceId && <Suspense fallback={null}><PieceDetailDialog pieceId={pieceId} onClose={() => setPieceId(null)} /></Suspense>}
  </div>;
}
