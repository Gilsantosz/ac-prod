import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAiConversationScope } from '@/hooks/useAiConversationScope';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import ReactMarkdown from 'react-markdown';
import ChatTable, { splitTables } from '@/components/assistant/ChatTable';
import { Link } from 'react-router-dom';
import { isConsultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';
import { Bot, Loader2, Send, Square, RefreshCw, Globe, Database, MessageSquare, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { IndustrialSectionCard } from '@/components/industrial';
import { supabase } from '@/lib/supabaseClient';
import { askConversation, getConversationStatus } from '@/lib/ai/aiConversationService';
import AiAssistantPanel from './AiAssistantPanel';
import ChatCharts from '@/components/assistant/ChatCharts';

const welcome = { role: 'assistant', content: 'Pergunte qualquer coisa sobre a fábrica: lotes, pedidos, clientes, peças (medidas, cor e material), coletas, metas, paradas, qualidade, reposições e expedição. Eu consulto e cruzo os dados do setor aberto e posso montar tabelas e gráficos. Também posso debater melhorias e explicar indicadores.' };
const prompts = [
  ['Produção', 'Que melhorias práticas você sugere para aumentar a produtividade sem comprometer a qualidade?'],
  ['Gargalos', 'Como identificar o verdadeiro gargalo e testar se ele está limitando o fluxo?'],
  ['Qualidade', 'Monte um plano de investigação e ação para reduzir avarias na embalagem.'],
  ['Debater', 'Vamos debater: produzir mais é sempre melhor? Compare os argumentos e os riscos.'],
  ['Aprender', 'Explique um tema passo a passo, com exemplos. Primeiro, me pergunte qual tema quero aprender.'],
];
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
  const [messages, setMessages] = useState([welcome]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [sectors, setSectors] = useState([]);
  const [sectorId, setSectorId] = useState('');
  const [cell, setCell] = useState('');
  const [days, setDays] = useState(7);
  const [includeData, setIncludeData] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const busy = useRef(false);
  const active = useRef(null);
  const connection = useRef(null);
  const revision = useRef(0);
  const bottom = useRef(null);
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
    setMessages([welcome]); setSectors([]); setStatus(null); setStatusError(''); setSectorId(''); setCell(''); setIncludeData(false); setWebSearch(false);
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
  useEffect(() => { bottom.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); }, [messages, loading]);

  const resetConversation = () => {
    revision.current += 1; active.current?.abort(); busy.current = false;
    setLoading(false); setMessages([welcome]); setInput('');
  };
  const ask = async (value = input) => {
    const question = String(value || '').trim();
    if (!question || busy.current) return;
    if (includeData && !sectorId) { setStatusError('Selecione o setor para consultar os dados da operação.'); return; }
    busy.current = true; setLoading(true); setStatusError('');
    const currentRevision = revision.current;
    const workspace = getWorkspaceContext();
    const controller = new AbortController(); active.current = controller;
    const history = messages.slice(1).filter((message) => !message.error).map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: 'user', content: question }]); setInput('');
    try {
      const answer = await askConversation(question, { user, history, includeData, sectorId, cell, days, webSearch, queryClient, signal: controller.signal });
      if (currentRevision === revision.current && !controller.signal.aborted && getWorkspaceContext() === workspace) setMessages((current) => [...current, { ...answer, role: 'assistant' }]);
    } catch (error) {
      if (currentRevision === revision.current && !controller.signal.aborted && getWorkspaceContext() === workspace) setMessages((current) => [...current, { role: 'assistant', error: true, content: error.message || 'Não foi possível concluir a consulta.' }]);
    } finally {
      if (currentRevision === revision.current) { busy.current = false; setLoading(false); active.current = null; }
    }
  };
  const stop = () => { revision.current += 1; active.current?.abort(); busy.current = false; setLoading(false);
    setMessages((current) => [...current, { role: 'assistant', error: true, content: 'Espera cancelada. Nenhuma ação operacional foi executada. O provedor pode concluir o processamento já iniciado.' }]); };
  const changeScope = (change) => { resetConversation(); change(); };
  const researchLabel = !status ? 'Pesquisa web: conexão não confirmada'
    : status.webSearch ? (status.webSearchProvider === 'parallel-free' ? 'Pesquisa web disponível · acesso gratuito limitado' : 'Pesquisa web configurada')
      : (status.webSearchNotice || 'Sem pesquisa web configurada');

  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2" role="group" aria-label="Modo da IA">
      <Button variant={mode === 'chat' ? 'default' : 'outline'} onClick={() => setMode('chat')} className="gap-2"><MessageSquare className="h-4 w-4" />Conversar e analisar</Button>
      <Button variant={mode === 'commands' ? 'default' : 'outline'} onClick={() => setMode('commands')} disabled={loading} className="gap-2"><Wrench className="h-4 w-4" />Comandos e relatórios</Button>
    </div>
    {mode === 'commands' ? <AiAssistantPanel user={user} /> : <IndustrialSectionCard title="Copilot · Conversa inteligente" subtitle="Ideias, análise crítica, qualidade, produção e aprendizado — com contexto e limites claros." icon={Bot}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-muted-foreground">
        <span>{status?.conversational ? 'Motor conversacional configurado' : statusError ? 'Conexão não confirmada' : 'Verificando conexão…'} · {researchLabel}</span>
        <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => refreshStatus()} disabled={loading} aria-label="Verificar conexão"><RefreshCw className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={resetConversation}>Nova conversa</Button></div>
      </div>
      <div className="rounded-lg border border-border bg-muted/30 p-3 mb-3 space-y-2">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={includeData} disabled={loading || webSearch} onChange={(event) => changeScope(() => setIncludeData(event.target.checked))} /><Database className="h-4 w-4" />Consultar dados da operação</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={webSearch} disabled={loading || !status?.webSearch} onChange={(event) => changeScope(() => { setWebSearch(event.target.checked); setIncludeData(false); })} /><Globe className="h-4 w-4" />Pesquisar web</label>
        </div>
        {includeData && <div className="grid gap-2 sm:grid-cols-3">
          <select aria-label="Setor da análise" value={sectorId} disabled={loading} onChange={(event) => changeScope(() => { setSectorId(event.target.value); setCell(''); })} className={selectClass}><option value="">Selecione o setor</option>{sectors.map((sector) => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select>
          <input aria-label="Célula da análise" value={cell} disabled={loading} onChange={(event) => changeScope(() => setCell(event.target.value))} className={selectClass} placeholder="Célula exata (opcional)" />
          <select aria-label="Período da análise" value={days} disabled={loading} onChange={(event) => changeScope(() => setDays(Number(event.target.value)))} className={selectClass}><option value={1}>Hoje</option><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option></select>
        </div>}
        <p className="text-xs text-muted-foreground">{webSearch ? 'Somente o texto da pergunta será enviado ao provedor de pesquisa externa. Não inclua informações privadas. Ativar a pesquisa desmarca os dados internos e inicia nova conversa; o histórico e os registros da fábrica não são enviados.' : includeData ? 'Os dados são consultados no setor selecionado, reaproveitando buscas recentes equivalentes. O período do seletor será usado, salvo quando a pergunta informar hoje, ontem ou últimos N dias. Trocar o escopo inicia nova conversa.' : 'A IA consulta os dados do setor selecionado quando a pergunta precisar (só leitura, com suas permissões). Marque a opção acima para usar também o período e a célula escolhidos. Pesquisa externa desativada para preservar o sigilo.'}</p>
        {webSearch && status?.webSearchNotice && <p className="text-xs text-muted-foreground">{status.webSearchNotice}</p>}
      </div>
      {statusError && <p role="alert" className="text-sm p-3 mb-3 rounded-md border border-amber-400/40 bg-amber-500/10 text-foreground">{statusError}</p>}
      <div role="log" aria-label="Conversa com a IA" aria-live="polite" aria-busy={loading} className="h-[min(540px,58vh)] min-h-64 overflow-y-auto space-y-4 pr-1">
        {messages.map((message, index) => <article key={index} className={`rounded-xl border p-4 text-sm max-w-[96%] ${message.role === 'user' ? 'ml-auto bg-primary/10 border-primary/20' : 'mr-auto bg-card border-border'}`}>
          <div className="font-semibold text-xs mb-2 text-muted-foreground">{message.role === 'user' ? 'Você' : 'Copilot'}</div>
          <div className="space-y-2 break-words [&_p]:my-2 [&_p]:whitespace-pre-line [&_li]:whitespace-pre-line [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_h2]:font-bold [&_h3]:font-semibold [&_pre]:overflow-x-auto [&_pre]:bg-muted [&_pre]:p-3">
            {splitTables(message.content).map((segment, segmentIndex) => segment.type === 'table'
              ? <ChatTable key={segmentIndex} header={segment.header} rows={segment.rows} />
              : <ReactMarkdown key={segmentIndex} skipHtml components={{ a: SafeLink, img: () => null }}>{segment.text}</ReactMarkdown>)}
          </div>
          {message.role === 'assistant' && message.charts && <div className="mt-3"><ChatCharts charts={message.charts} /></div>}
          {message.actions?.filter(action => isConsultationSearchHref(action.path)).length > 0 && <div className="mt-3 flex flex-wrap gap-2">{message.actions.filter(action => isConsultationSearchHref(action.path)).map(action => <Button key={action.path} asChild size="sm" variant="outline"><Link to={action.path}>{action.label}</Link></Button>)}</div>}
          {message.generatedAt && <p className="text-[11px] text-muted-foreground mt-3">{message.webUsed ? 'Internet consultada · fontes abaixo' : 'Internet não consultada'} · {new Date(message.generatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>}
          {message.sources?.length > 0 && <div className="mt-2 space-y-1">{message.sources.map((source, sourceIndex) => <p key={source.url}><SafeLink href={source.url}>[{source.number || sourceIndex + 1}] {source.title}</SafeLink>{source.publishedAt && <span className="text-xs text-muted-foreground"> · Publicação: {source.publishedAt}</span>}</p>)}</div>}
          {message.researchNotice && <p className="mt-2 text-xs text-muted-foreground">{message.researchNotice}</p>}
          {message.warning && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{message.warning}</p>}
          {message.snapshot && <details className="mt-3 rounded-md border border-border p-2 text-xs"><summary className="cursor-pointer font-medium">Fontes, período e cobertura {message.snapshot.status === 'unavailable' ? '— consulta indisponível' : `— ${message.snapshot.sector}`}</summary>
            {message.snapshot.range && <p className="mt-2">{message.snapshot.range.startDate} a {message.snapshot.range.endDate} · {message.snapshot.cells?.join(', ')}</p>}
            {message.snapshot.warning && <p className="mt-2">{message.snapshot.warning}</p>}
            {Object.entries(message.snapshot.coverage || {}).map(([table, item]) => <p key={table} className="mt-1">{table}: {item.rowsRead} de {item.total ?? 'total desconhecido'} registros · {item.complete ? 'consulta completa' : 'parcial/indisponível'}</p>)}
            {[...(message.snapshot.warnings || []), message.snapshot.scopeNotice].filter(Boolean).map((warning, warningIndex) => <p key={warningIndex} className="mt-2 text-muted-foreground">{warning}</p>)}
          </details>}
          {message.auditWarning && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{message.auditWarning}</p>}
        </article>)}
        {loading && <p className="flex gap-2 items-center text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{webSearch ? 'Pesquisando fontes externas…' : includeData ? 'Consultando dados e preparando a análise…' : 'Preparando a resposta…'}</p>}
        <div ref={bottom} />
      </div>
      <div className="border-t border-border pt-3 mt-3 space-y-3">
        <div className="flex flex-wrap gap-2">{prompts.map(([label, prompt]) => <Button key={label} variant="outline" size="sm" disabled={loading} onClick={() => ask(prompt)}>{label}</Button>)}</div>
        <div className="flex items-end gap-2"><Textarea aria-label="Pergunta para a IA" value={input} maxLength={4000} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(); } }} placeholder="Pergunte, peça uma ideia ou continue o debate…" className="min-h-20" />
          {loading ? <Button size="icon" variant="outline" onClick={stop} aria-label="Cancelar espera"><Square className="h-4 w-4" /></Button> : <Button size="icon" disabled={!input.trim()} onClick={() => ask()} aria-label="Enviar pergunta"><Send className="h-4 w-4" /></Button>}
        </div>
        <p className="text-[11px] text-muted-foreground">Enter envia · Shift+Enter quebra a linha. O contexto da conversa é mantido nesta tela; perguntas e resumos podem ser registrados na auditoria do sistema. Avalie as sugestões antes de aplicá-las.</p>
      </div>
    </IndustrialSectionCard>}
  </div>;
}

