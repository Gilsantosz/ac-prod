import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Box, Check, Clock3, FileText, Grid2X2, Info, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getConfirmedOperatorContext, getOperatorSession } from '@/lib/operatorSessionService';
import { getOperatorAllowedCells } from '@/lib/operatorCellRules';
import { canonicalProductionStage } from '@/lib/productionStagePolicyService';
import { canUserViewRoute, hasUserPermission } from '@/config/appRoutes';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { flushPendingMesInvalidation, MES_QUERY_KEYS } from '@/config/queryKeys';
import { PRODUCTION_TABLE_QUERY_KEYS } from '@/lib/productionRealtimePolicy';
import { fetchAvailableGeneralLots, fetchManualStageProgress, listManualEntries, registerManualQuantitativeEntry } from '@/lib/manualProductionService';
import './manualProductionReference.css';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const STAGES = [['cut', 'Corte'], ['edge', 'Bordo'], ['drill', 'Furação'], ['cnc', 'Usinagem'], ['joinery', 'Marcenaria'], ['separation', 'Separação'], ['packaging', 'Embalagem']];
const HISTORY_LIMIT = 30;
// Reuse the table-to-query contract already consumed by production realtime.
// A manual volume changes entries and the batch aggregate, never piece readings.
const MANUAL_RESULT_QUERY_KEYS = [...new Map([
  ...PRODUCTION_TABLE_QUERY_KEYS.production_entries,
  ...PRODUCTION_TABLE_QUERY_KEYS.promob_import_batches,
  ['active-general-lots-manual-volume'], ['productionDailyGoals'],
  ['people-dashboard-sources', 'production'],
].map(key => [JSON.stringify(key), key])).values()].filter(key =>
  !Object.values(MES_QUERY_KEYS).some(existing => existing[0] === key[0]));
const number = value => Number(value).toLocaleString('pt-BR');
const todayInBrazil = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const emptyForm = (scope, operator = '') => ({ scope, batchId: '', cell: '', shift: SHIFTS[0], operator, quantity: '', notes: '' });
const entryLot = row => String(row.general_lot_code || row.production_lots?.general_lot_code || row.production_lots?.lot_code || '');
const normalizeName = value => String(value || '').trim().toLocaleLowerCase('pt-BR');

export default function ManualProductionEntryPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { session: operatorSession } = useOperatorSession();
  const workspace = useSectorWorkspace();
  const context = workspace?.context;
  const canView = hasUserPermission(user, 'view_manual_production', 'register_manual_production');
  const canEdit = canView && hasUserPermission(user, 'register_manual_production');
  const confirmedOperator = getConfirmedOperatorContext(operatorSession);
  const scope = JSON.stringify([user?.id, user?.permission_version, user?.active, canView, canEdit, context?.id, context?.generation,
    operatorSession?.session_id, operatorSession?.context_session_id, operatorSession?.selected_cell_id, operatorSession?.selected_machine_id,
    operatorSession?.context_pending, operatorSession?.shift, operatorSession?.name, operatorSession?.purpose, operatorSession?.cells]);
  const scopeRef = useRef(scope); scopeRef.current = scope;
  const mounted = useRef(false), submitLock = useRef(false);
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState({ scope: null, status: 'idle', cells: [], lots: [] });
  const [history, setHistory] = useState({ key: null, status: 'idle', rows: [] });
  const [progress, setProgress] = useState({ key: null, stages: {} });
  const [form, setForm] = useState(() => emptyForm(scope, operatorSession?.name || user?.name || ''));
  const [filter, setFilter] = useState({ scope, date: todayInBrazil(), shift: '', headerCell: '', lot: '', cell: '', operator: '' });
  const [submission, setSubmission] = useState({ scope: null, busy: false, error: '', success: '' });
  const operatorListId = useId();
  const enabled = Boolean(canView && user?.id && user.active !== false && context?.id && context.accountId === user.id && !workspace?.switching);
  const currentCatalog = catalog.scope === scope ? catalog : { status: 'idle', cells: [], lots: [] };
  const currentForm = form.scope === scope ? form : emptyForm(scope, operatorSession?.name || user?.name || '');
  const currentFilter = filter.scope === scope ? filter : { scope, date: todayInBrazil(), shift: '', headerCell: '', lot: '', cell: '', operator: '' };
  const currentSubmission = submission.scope === scope ? submission : { busy: false, error: '', success: '' };
  const current = captured => {
    const runtime = sectorRuntime.snapshot();
    return mounted.current && scopeRef.current === captured && !runtime.frozen && runtime.context?.id === context?.id && runtime.context?.generation === context?.generation;
  };
  const currentRef = useRef(current); currentRef.current = current;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    setForm(emptyForm(scope, operatorSession?.name || user?.name || ''));
    setFilter({ scope, date: todayInBrazil(), shift: '', headerCell: '', lot: '', cell: '', operator: '' });
    setSubmission({ scope, busy: false, error: '', success: '' });
  }, [scope]); // identity changes discard the entire previous draft synchronously via the render barrier above

  useEffect(() => {
    const controller = new AbortController();
    setCatalog({ scope, status: 'loading', cells: [], lots: [] });
    if (!enabled) return () => controller.abort();
    Promise.all([
      supabase.from('cells').select('id,name,active').eq('active', true).order('name').abortSignal(controller.signal),
      supabase.from('production_stage_policies').select('*').order('display_order', { ascending: true }).abortSignal(controller.signal),
      fetchAvailableGeneralLots(50, { signal: controller.signal }),
    ]).then(([cellResult, policyResult, lots]) => {
      if (cellResult.error) throw cellResult.error;
      if (policyResult.error) throw policyResult.error;
      if (!Array.isArray(cellResult.data) || !Array.isArray(policyResult.data) || !Array.isArray(lots)) throw new Error('O servidor não confirmou as células e os lotes ativos.');
      if (controller.signal.aborted || !currentRef.current(scope)) return;
      const active = cellResult.data.filter(cell => cell.active === true);
      const permitted = getOperatorAllowedCells({ user, opSession: operatorSession, allCells: active });
      const cells = active.filter(cell => permitted.some(allowed => allowed.id === cell.id || normalizeName(allowed.name) === normalizeName(cell.name)));
      const manual = new Set(policyResult.data.filter(policy => policy.manual_quantity_allowed === true).map(policy => canonicalProductionStage(policy.stage_code)));
      setCatalog({ scope, status: 'ready', cells, lots, manual });
    }).catch(error => { if (!controller.signal.aborted && currentRef.current(scope)) setCatalog({ scope, status: 'error', cells: [], lots: [], error: error.message || 'Não foi possível carregar os lotes e células.' }); });
    return () => controller.abort();
  }, [scope, revision, enabled]);

  const manualCells = currentCatalog.cells.filter(cell => currentCatalog.manual?.has(canonicalProductionStage(cell.name)));
  const operatorCell = operatorSession ? manualCells.find(cell => confirmedOperator && normalizeName(cell.name) === normalizeName(confirmedOperator.cellName)) : null;
  const selectedCell = operatorSession ? operatorCell?.name || '' : manualCells.find(cell => cell.name === currentForm.cell)?.name || manualCells[0]?.name || '';
  const shift = operatorSession ? operatorSession.shift || '' : currentForm.shift;
  const operatorName = operatorSession ? operatorSession.name || '' : currentForm.operator;
  const selectedLot = currentCatalog.lots.find(lot => lot.batchId === currentForm.batchId) || null;
  const stageCode = canonicalProductionStage(selectedCell);
  const progressKey = JSON.stringify([scope, selectedLot?.batchId, revision]);
  const stageStates = progress.key === progressKey ? progress.stages : {};
  const stageState = stageStates[stageCode];
  const stage = stageState?.status === 'ready' ? stageState.data : null;
  const remaining = stage?.remaining_pieces;
  const required = stage?.required_pieces;
  const completed = stage ? required - remaining : null;
  const operatorReady = !operatorSession || Boolean(confirmedOperator && operatorSession.token && operatorSession.device_id && !operatorSession.context_pending && operatorCell && shift && operatorName);
  const canRegister = enabled && canEdit && currentCatalog.status === 'ready' && selectedLot && selectedCell && operatorReady
    && stageState?.status === 'ready' && stage && required > 0 && remaining > 0 && !currentSubmission.busy;
  const quantity = Number(currentForm.quantity);
  const validQuantity = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= remaining;
  const updateForm = patch => { setForm(previous => ({ ...(previous.scope === scope ? previous : emptyForm(scope, operatorName)), ...patch })); setSubmission({ scope, busy: false, error: '', success: '' }); };
  const updateFilter = patch => setFilter(previous => ({ ...(previous.scope === scope ? previous : currentFilter), ...patch }));

  useEffect(() => {
    const controller = new AbortController();
    setProgress({ key: progressKey, stages: {} });
    if (!enabled || currentCatalog.status !== 'ready' || !selectedLot) return () => controller.abort();
    const byStage = new Map();
    for (const cell of currentCatalog.cells) {
      const code = canonicalProductionStage(cell.name);
      if (STAGES.some(([stage]) => stage === code) && !byStage.has(code)) byStage.set(code, cell.name);
    }
    const tasks = [...byStage].sort(([a], [b]) => Number(b === stageCode) - Number(a === stageCode));
    let index = 0;
    const worker = async () => {
      while (!controller.signal.aborted && index < tasks.length) {
        const [code, cell] = tasks[index++];
        let result;
        try { result = { status: 'ready', data: await fetchManualStageProgress(selectedLot.batchId, cell, { signal: controller.signal }) }; }
        catch (error) { if (controller.signal.aborted) return; result = { status: 'error', error: error.message || 'Saldo indisponível.' }; }
        if (!controller.signal.aborted && currentRef.current(scope)) setProgress(previous => previous.key === progressKey ? { ...previous, stages: { ...previous.stages, [code]: result } } : previous);
      }
    };
    void Promise.all(Array.from({ length: Math.min(3, tasks.length) }, worker));
    return () => controller.abort();
  }, [scope, progressKey, enabled, currentCatalog.status, selectedLot?.batchId]);

  const historyKey = JSON.stringify([scope, currentFilter.date, revision]);
  useEffect(() => {
    const controller = new AbortController();
    setHistory({ key: historyKey, status: 'loading', rows: [] });
    if (!enabled) return () => controller.abort();
    listManualEntries({ date: currentFilter.date, limit: HISTORY_LIMIT, signal: controller.signal, strict: true }).then(rows => {
      if (!controller.signal.aborted && currentRef.current(scope)) setHistory({ key: historyKey, status: 'ready', rows });
    }, error => { if (!controller.signal.aborted && currentRef.current(scope)) setHistory({ key: historyKey, status: 'error', rows: [], error: error.message || 'Histórico indisponível.' }); });
    return () => controller.abort();
  }, [scope, historyKey, enabled]);
  const currentHistory = history.key === historyKey ? history : { status: 'loading', rows: [] };
  const options = useMemo(() => ({
    lots: [...new Set(currentHistory.rows.map(entryLot).filter(Boolean))],
    cells: [...new Set(currentHistory.rows.map(row => row.cell_name).filter(Boolean))],
    operators: [...new Set(currentHistory.rows.map(row => row.operator).filter(Boolean))],
  }), [currentHistory.rows]);
  const filteredEntries = currentHistory.rows.filter(row => (!currentFilter.shift || row.shift === currentFilter.shift)
    && (!currentFilter.headerCell || row.cell_name === currentFilter.headerCell) && (!currentFilter.lot || entryLot(row) === currentFilter.lot)
    && (!currentFilter.cell || row.cell_name === currentFilter.cell) && (!currentFilter.operator || row.operator === currentFilter.operator));

  const submit = async event => {
    event.preventDefault();
    if (submitLock.current || !canRegister || !validQuantity || !operatorName.trim() || !currentRef.current(scope)) return;
    const captured = scope;
    submitLock.current = true;
    setSubmission({ scope, busy: true, error: '', success: '' });
    let ticket;
    try {
      const liveOperator = getOperatorSession();
      if ((liveOperator?.session_id || null) !== (operatorSession?.session_id || null)) throw new Error('A sessão operacional mudou ou expirou. Confirme o contexto antes de registrar.');
      if (liveOperator) {
        const liveContext = getConfirmedOperatorContext(liveOperator);
        if (!liveContext || liveOperator.context_pending || !liveOperator.token || !liveOperator.device_id
          || liveContext.cellId !== confirmedOperator?.cellId || liveContext.machineId !== confirmedOperator?.machineId
          || normalizeName(liveContext.cellName) !== normalizeName(selectedCell) || liveOperator.shift !== shift || liveOperator.name !== operatorName) {
          throw new Error('O posto, turno ou operador mudou. Confirme o contexto antes de registrar.');
        }
      }
      ticket = sectorRuntime.beginLocalWrite();
      if (ticket.context?.id !== context.id || ticket.context?.generation !== context.generation) throw new Error('O setor mudou. Consulte novamente antes de registrar.');
      const result = await registerManualQuantitativeEntry({ pcp_import_batch_id: selectedLot.batchId, general_lot_code: selectedLot.code,
        cell_name: selectedCell, shift, operator: operatorName.trim(), quantity, unit_of_measure: 'pecas', notes: currentForm.notes,
        date: currentFilter.date });
      if (!result?.success) throw new Error('O servidor não confirmou o lançamento. Mantenha os dados e tente novamente.');
      if (!currentRef.current(captured)) return;
      flushPendingMesInvalidation(queryClient);
      MANUAL_RESULT_QUERY_KEYS.forEach(queryKey => queryClient.invalidateQueries({ queryKey }));
      const message = `Baixa de ${number(quantity)} peças registrada no lote ${selectedLot.code}.`;
      setForm(previous => previous.scope === captured ? { ...previous, quantity: '', notes: '' } : previous);
      setSubmission({ scope, busy: false, error: '', success: message });
      toast.success(message);
      setRevision(value => value + 1);
    } catch (error) {
      if (currentRef.current(captured)) setSubmission({ scope, busy: false, error: error.message || 'Falha ao registrar a baixa. Tente novamente com os mesmos dados.', success: '' });
    } finally { ticket?.finish(); submitLock.current = false; }
  };
  const reset = () => { if (!currentSubmission.busy) { setForm(emptyForm(scope, operatorSession?.name || user?.name || '')); setSubmission({ scope, busy: false, error: '', success: '' }); } };
  const refresh = () => { if (!currentSubmission.busy) setRevision(value => value + 1); };
  const stageIssue = stageState?.status === 'error' ? stageState.error : selectedLot && stageState?.status === 'ready' && !stage ? 'Este lote não tem saldo confirmado para esta etapa.' : '';
  const allowedStages = new Set(currentCatalog.cells.map(cell => canonicalProductionStage(cell.name)));
  const percent = stage && required > 0 ? completed / required * 100 : 0;

  return <div className="manual-reference-page" data-testid="manual-production-page">
    <header className="manual-reference-header"><div className="manual-reference-heading"><span className="manual-reference-app-icon"><Grid2X2 aria-hidden="true" /></span><div><span>Produção, apontamentos e baixas</span><h1>Baixas Manuais de Produção</h1></div></div><div className="manual-reference-header-filters"><select aria-label="Período do histórico"><option>Dia</option></select><span className="manual-reference-date"><Input aria-label="Data da baixa e do histórico" type="date" max={todayInBrazil()} value={currentFilter.date} disabled={currentSubmission.busy} onChange={event => { if (event.target.value) updateFilter({ date: event.target.value }); }} /><span aria-hidden="true">{currentFilter.date.split('-').reverse().join('/')}</span></span><select aria-label="Filtrar dia por turno" value={currentFilter.shift} onChange={event => updateFilter({ shift: event.target.value })}><option value="">Todos os turnos</option>{SHIFTS.map(value => <option key={value}>{value}</option>)}</select><select aria-label="Filtrar dia por célula" value={currentFilter.headerCell} onChange={event => updateFilter({ headerCell: event.target.value })}><option value="">Todas as células</option>{currentCatalog.cells.map(cell => <option key={cell.id}>{cell.name}</option>)}</select></div><p>Registre manualmente a produção concluída por célula. A baixa atualiza os indicadores da célula sem criar leituras individuais.</p></header>
    {!enabled ? <p role="alert" className="manual-reference-message">{!canView ? 'Seu perfil não tem acesso às baixas manuais.' : 'Selecione e confirme o setor para consultar e registrar baixas.'}</p> : <>
      {currentCatalog.status === 'loading' && <p role="status" className="manual-reference-message">Carregando lotes e células autorizadas…</p>}
      {currentCatalog.status === 'ready' && currentCatalog.lots.length === 0 && <p role="status" className="manual-reference-message">Nenhum lote ativo disponível no setor {context.name || 'selecionado'}. Confira o setor escolhido e os lotes cadastrados no PCP.</p>}
      {currentCatalog.status === 'error' && <div role="alert" className="manual-reference-message"><p>{currentCatalog.error}</p><Button variant="outline" onClick={refresh}>Tentar carregar novamente</Button></div>}
      {!canEdit && <p role="status" className="manual-reference-message">Seu perfil possui acesso de consulta. O registro de baixas não está autorizado.</p>}
      {operatorSession && !operatorReady && currentCatalog.status === 'ready' && <p role="alert" className="manual-reference-message">Confirme a célula e o posto da sessão operacional antes de registrar a baixa.</p>}
      <div className="manual-reference-main-grid">
        <section className="manual-reference-panel manual-reference-form" aria-label="Registrar baixa manual"><h2><span><FileText aria-hidden="true" /></span>Registrar baixa manual</h2>
          <form onSubmit={submit}>
            <div className="manual-reference-form-top"><label><span>Lote geral ativo <em>*</em></span><select aria-label="Lote geral da baixa manual" value={selectedLot?.batchId || ''} disabled={currentSubmission.busy || currentCatalog.status !== 'ready'} onChange={event => updateForm({ batchId: event.target.value, quantity: '' })}><option value="">Selecione um lote ativo</option>{currentCatalog.lots.map(lot => <option key={lot.batchId} value={lot.batchId}>{lot.code}{lot.customerName ? ` — ${lot.customerName}` : ''}</option>)}</select></label><aside className="manual-reference-balance" aria-label="Saldo da etapa"><span className="manual-reference-balance-icon"><Box aria-hidden="true" /></span><div><span>Saldo da etapa{selectedCell ? ` (${selectedCell})` : ''}</span><strong>{stage ? `${number(remaining)} peças` : '—'}</strong><div className="manual-reference-progress"><span style={{ width: `${percent}%` }} /></div><small>{stage ? `De ${number(required)} peças previstas` : selectedLot ? 'Aguardando saldo confirmado' : 'Selecione um lote ativo'}</small></div></aside></div>
            <div className="manual-reference-fields"><label><span>Célula <em>*</em></span><select aria-label="Célula produtiva da baixa manual" value={selectedCell} disabled={Boolean(operatorSession) || currentSubmission.busy || currentCatalog.status !== 'ready'} onChange={event => updateForm({ cell: event.target.value, quantity: '' })}>{!selectedCell && <option value="">Selecione a célula</option>}{manualCells.map(cell => <option key={cell.id}>{cell.name}</option>)}</select></label><label><span>Turno <em>*</em></span><select aria-label="Turno da baixa manual" value={shift} disabled={Boolean(operatorSession) || currentSubmission.busy} onChange={event => updateForm({ shift: event.target.value })}>{!shift && <option value="">Confirme o turno</option>}{SHIFTS.map(value => <option key={value}>{value}</option>)}</select></label><label><span>Quantidade a baixar <em>*</em></span><span className="manual-reference-quantity"><Input aria-label="Volume produzido em peças" type="number" min="1" max={stage ? remaining : undefined} step="1" value={currentForm.quantity} disabled={!canRegister} onChange={event => updateForm({ quantity: event.target.value })} placeholder={stage ? `Máximo ${number(remaining)}` : 'Selecione o lote'} required /><span>peças</span></span><small className="manual-reference-limit"><Info aria-hidden="true" />{stage ? `Máximo permitido: ${number(remaining)} peças (saldo da etapa).` : 'O saldo precisa ser confirmado antes do registro.'}</small></label><label><span>Operador <em>*</em></span><Input aria-label="Operador responsável pela baixa" list={operatorListId} value={operatorName} disabled={Boolean(operatorSession) || currentSubmission.busy || !canEdit} onChange={event => updateForm({ operator: event.target.value })} required /><datalist id={operatorListId}>{[...new Set([user?.name, operatorSession?.name, ...options.operators].filter(Boolean))].map(name => <option key={name} value={name} />)}</datalist></label></div>
            <label className="manual-reference-notes">Observações <span>(opcional)</span><textarea aria-label="Observações da baixa manual" value={currentForm.notes} maxLength={300} disabled={currentSubmission.busy || !canEdit} onChange={event => updateForm({ notes: event.target.value })} placeholder="Motivo ou nota do lançamento manual" /><small>{currentForm.notes.length}/300</small></label>
            {stageIssue && <div role="alert" className="manual-reference-inline-error"><p>{stageIssue}</p><button type="button" onClick={refresh}>Consultar saldo novamente</button></div>}
            {currentSubmission.error && <p role="alert" className="manual-reference-inline-error">{currentSubmission.error} Os dados foram mantidos para conferir ou reenviar o mesmo lançamento.</p>}
            {currentSubmission.success && <p role="status" className="manual-reference-inline-success">{currentSubmission.success}</p>}
            <div className="manual-reference-actions"><Button type="submit" disabled={!canRegister || !validQuantity || !operatorName.trim()}><Check aria-hidden="true" />{currentSubmission.busy ? 'Registrando baixa…' : 'Registrar baixa'}</Button><Button type="button" variant="outline" disabled={currentSubmission.busy} onClick={reset}><Trash2 aria-hidden="true" />Limpar campos</Button></div>
            <details className="manual-reference-rules"><summary>Registro somente nesta etapa, sem criar peças ou leituras individuais</summary><p>A lista oferece até 50 lotes recentes ainda ativos. A baixa quantitativa é vinculada ao lote e à célula escolhidos, respeita o saldo confirmado no servidor e atualiza os indicadores sem aplicar baixas em cascata. A coleta individual continua com suas regras próprias.</p></details>
          </form>
        </section>
        <section className="manual-reference-panel manual-reference-summary" aria-label="Resumo do lote"><div className="manual-reference-panel-heading"><h2><span><Box aria-hidden="true" /></span>Resumo do lote</h2>{selectedLot && canUserViewRoute(user, '/consulta-pedidos') ? <Button asChild variant="outline"><Link to={`/consulta-pedidos?kind=general_lot&id=${encodeURIComponent(selectedLot.batchId)}`}>Ver detalhes</Link></Button> : <Button variant="outline" disabled>Ver detalhes</Button>}</div><div className="manual-reference-lot-summary"><div><span>Lote geral</span><strong>{selectedLot?.code || '—'}</strong><small>{selectedLot?.customerName || 'Selecione um lote ativo'}</small></div><div><span>Peças produzidas{selectedCell ? ` · ${selectedCell}` : ''}</span><strong>{stage ? `${number(completed)} / ${number(required)}` : '— / —'}</strong><div className="manual-reference-summary-progress"><div className="manual-reference-progress"><span style={{ width: `${percent}%` }} /></div><b>{stage ? `${percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—'}</b></div></div></div><div className="manual-reference-stage-grid">{STAGES.map(([code, label], index) => {
          const state = stageStates[code], data = state?.status === 'ready' ? state.data : null;
          const isComplete = data && data.required_pieces > 0 && data.remaining_pieces === 0;
          return <div key={code} className={`${index < 3 ? 'stage-wide' : ''} ${code === stageCode && selectedLot ? 'stage-current' : ''}`}><span>{label}</span><strong>{data ? `${number(data.required_pieces - data.remaining_pieces)} / ${number(data.required_pieces)}` : '— / —'}</strong><small>{!selectedLot ? 'Selecione um lote' : !allowedStages.has(code) ? 'Sem acesso nesta célula' : state?.status === 'error' ? 'Saldo indisponível' : state?.status === 'ready' && !data ? 'Sem roteiro confirmado' : !state ? 'Consultando…' : ''}</small><span className={`manual-reference-stage-status ${isComplete ? 'is-complete' : code === stageCode && data ? 'is-current' : ''}`} aria-label={isComplete ? 'Etapa concluída' : code === stageCode && data ? 'Etapa selecionada' : 'Conclusão não confirmada'}>{isComplete ? <Check /> : code === stageCode && data ? <Clock3 /> : <Check />}</span></div>;
        })}</div><p className="manual-reference-summary-note">Produzidas = previsto menos saldo confirmado da etapa. Etapas sem acesso ou confirmação permanecem sem quantidade.</p></section>
      </div>
      <section className="manual-reference-panel manual-reference-history" aria-label="Histórico de baixas"><div className="manual-reference-panel-heading"><h2><span><Clock3 aria-hidden="true" /></span>Histórico de baixas</h2><div className="manual-reference-history-filters"><select aria-label="Filtrar histórico por lote" value={currentFilter.lot} onChange={event => updateFilter({ lot: event.target.value })}><option value="">Todos os lotes</option>{options.lots.map(value => <option key={value}>{value}</option>)}</select><select aria-label="Filtrar histórico por célula" value={currentFilter.cell} onChange={event => updateFilter({ cell: event.target.value })}><option value="">Todas as células</option>{options.cells.map(value => <option key={value}>{value}</option>)}</select><select aria-label="Filtrar histórico por operador" value={currentFilter.operator} onChange={event => updateFilter({ operator: event.target.value })}><option value="">Todos os operadores</option>{options.operators.map(value => <option key={value}>{value}</option>)}</select><Button variant="ghost" aria-label="Atualizar baixas manuais" disabled={currentSubmission.busy} onClick={refresh}><RefreshCw aria-hidden="true" /></Button></div></div>
        {currentHistory.status === 'error' ? <div role="alert" className="manual-reference-message"><p>{currentHistory.error}</p><Button variant="outline" onClick={refresh}>Tentar consultar histórico novamente</Button></div> : currentHistory.status === 'loading' ? <p role="status" className="manual-reference-message">Consultando o histórico confirmado…</p> : <><div className="manual-reference-history-scroll"><table><thead><tr>{['Data e hora', 'Lote geral', 'Célula', 'Turno', 'Quantidade', 'Operador', 'Observações'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{filteredEntries.map(entry => <tr key={entry.id}><td>{entry.created_at ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(entry.created_at)) : 'Não informada'}</td><td>{entryLot(entry) || 'Não informado'}</td><td>{entry.cell_name || 'Não informada'}</td><td>{entry.shift || 'Não informado'}</td><td>{entry.quantity !== null && String(entry.quantity ?? '').trim() && Number.isFinite(Number(entry.quantity)) ? `${number(entry.quantity)} peças` : 'Não informada'}</td><td>{entry.operator || 'Não informado'}</td><td>{entry.notes || entry.observation || '—'}</td></tr>)}</tbody></table></div>{!filteredEntries.length && <p role="status" className="manual-reference-message">{currentHistory.rows.length ? 'Nenhum lançamento corresponde aos filtros informados.' : 'Nenhuma baixa manual registrada nesta data.'}</p>}<p className="manual-reference-history-limit">Até {HISTORY_LIMIT} registros mais recentes da data selecionada. Os filtros atuam sobre os {currentHistory.rows.length} registros carregados.</p></>}
      </section>
    </>}
  </div>;
}
