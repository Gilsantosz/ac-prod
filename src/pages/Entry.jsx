import '@/components/entry/mesEntryRevision.css';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { base44 } from '@/lib/localDb';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Grid2X2, PlusCircle, LogOut, History, Pencil, Copy, ChevronRight, RefreshCw } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useCells } from '@/hooks/useCells';
import { getOperatorAllowedCells } from '@/lib/operatorCellRules';
import { isCritical } from '@/lib/productionMetrics';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { useAutomationRunner } from '@/hooks/useAutomationRunner';

// Componentes Industriais MES
import ManualProductionTabs from '@/components/entry/ManualProductionTabs';
import ManualQuickEntryForm from '@/components/entry/ManualQuickEntryForm';
import ManualCompleteEntryForm from '@/components/entry/ManualCompleteEntryForm';
import HourSummaryCard, { calculateHourEfficiency } from '@/components/entry/HourSummaryCard';
import ProductionContextCard from '@/components/entry/ProductionContextCard';
import EntryCorrectionDialog from '@/components/entry/EntryCorrectionDialog';
import EntryDuplicateDialog from '@/components/entry/EntryDuplicateDialog';
import OccurrenceQuickDialog from '@/components/entry/OccurrenceQuickDialog';
import RecentEntries from '@/components/entry/RecentEntries';
import CriticalIssueDialog from '@/components/entry/CriticalIssueDialog';
import SyncStatus from '@/components/entry/SyncStatus';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import RecordDateInput from '@/components/records/RecordDateInput';
import TraceabilityCollection from '@/pages/TraceabilityCollection';
import OperationalLoginGate from '@/components/entry/OperationalLoginGate';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { endOperatorSessionOf } from '@/lib/operatorSessionService';
import { Button } from '@/components/ui/button';

// Servicos
import { processManualProductionEntry } from '@/lib/productionEntryService';
import { format, subDays, parseISO } from 'date-fns';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { currentShiftName } from '@/lib/shiftClock';

function getCurrentHour() {
  return `${String(new Date().getHours()).padStart(2, '0')}:00`;
}

function getTodayStr() {
  return format(new Date(), 'yyyy-MM-dd');
}

function RecentEntryPreview({ entries, onShowAll, onCorrect, onDuplicate }) {
  const auditLabels = { valid: 'Registrado', corrected: 'Corrigido', cancelled: 'Cancelado', reversed: 'Estornado', pending_review: 'Sob revisão' };
  const quantity = value => value == null ? '—' : Number(value).toLocaleString('pt-BR');
  return <div className="mes-entry-side-column"><section className="mes-entry-recent-preview" aria-label="Histórico recente do apontamento">
    <header><div><h2><History className="size-4" aria-hidden="true" />Histórico recente</h2></div><Button size="sm" variant="ghost" onClick={onShowAll}>Ver todos</Button></header>
    {entries.length ? <div className="mes-entry-preview-table"><table><thead><tr>{['Hora', 'Produzido', 'Refugos', 'Parada', 'Situação'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{entries.slice(0, 5).map(entry => <tr key={entry.id}><td><strong>{entry.hour || '—'}</strong><small>{entry.date || 'Data não informada'}</small></td><td>{quantity(entry.produced)}</td><td>{quantity(entry.scrap)}</td><td>{quantity(entry.downtime)}{entry.downtime != null ? ' min' : ''}</td><td><span data-status={entry.approval_status || 'unknown'}>{auditLabels[entry.approval_status] || 'Registro'}</span></td></tr>)}</tbody></table></div> : <p className="mes-entry-preview-empty">Nenhum apontamento carregado. Os registros aparecem aqui após a confirmação.</p>}
    </section><section className="mes-entry-history-help" aria-label="Ações e tratamento"><h3>Ações e tratamento</h3><button type="button" disabled={!entries.length} onClick={() => onCorrect(entries[0])}><span className="mes-entry-action-icon" data-tone="amber"><Pencil /></span><span><strong>Corrigir apontamento</strong><small>Revise o lançamento e registre o motivo.</small></span><ChevronRight /></button><button type="button" disabled={!entries.length} onClick={() => onDuplicate(entries[0])}><span className="mes-entry-action-icon" data-tone="blue"><Copy /></span><span><strong>Duplicar apontamento</strong><small>Preencha um novo lançamento para conferir.</small></span><ChevronRight /></button></section></div>;
}

export default function Entry() {
  // O prazo de saída é só da Coleta: o Apontamento pede identificação a cada entrada.
  const { session } = useOperatorSession();
  const identified = useRef(null);
  useEffect(() => { if (session?.token) identified.current = session.token; }, [session]);
  useEffect(() => () => { void endOperatorSessionOf(identified.current); }, []);
  const directCollection = window.location.pathname.endsWith('/coleta');
  return <OperationalLoginGate {...(!directCollection ? {
    pageTitle: 'Apontamento MES', eyebrow: 'Produção', icon: Grid2X2, requireConfirmedPurpose: true,
    pageSubtitle: 'Identifique o operador para abrir o painel de apontamento.',
    accessTitle: 'Acesso ao Apontamento MES', pageDescription: 'O registro de produção exige a identificação do operador da estação.',
  } : {})}><EntryWorkspace directCollection={directCollection}/></OperationalLoginGate>;
}

function EntryWorkspace({ directCollection }) {
  const { user } = useAuth();
  const { isLoggedIn, logout, session: operatorSession } = useOperatorSession();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const { getShiftHours, activeCells } = useCells();
  const sessionCells = getOperatorAllowedCells({ user, opSession: operatorSession, allCells: activeCells });
  const allowedCells = activeCells.filter(cell => sessionCells.some(allowed => cell.id===allowed.id || cell.name===allowed.name));
  const allowedNames = new Set(allowedCells.map(cell=>cell.name));
  const [historyFilter,setHistoryFilter] = useState(()=>({period:'day',date:getTodayStr(),shift:'current',cell:''}));
  const changeHistory = patch=>setHistoryFilter(previous=>({...previous,...patch}));

  // Estados dos diálogos
  const [criticalEntry, setCriticalEntry] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const [pendingPayload, setPendingPayload] = useState(null);
  const [duplicateEntry, setDuplicateEntry] = useState(null);
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);

  const [correctionEntry, setCorrectionEntry] = useState(null);
  const [correctionDialogOpen, setCorrectionDialogOpen] = useState(false);
  const [correctionLoading, setCorrectionLoading] = useState(false);

  const [occurrenceSuggestion, setOccurrenceSuggestion] = useState(null);
  const [occurrenceDialogOpen, setOccurrenceDialogOpen] = useState(false);
  const [occurrenceLoading, setOccurrenceLoading] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);
  const [entryDraft, setEntryDraft] = useState(null);

  // Modo ativo das Abas MES
  const modeParam = searchParams.get('modo');
  const activeMode = (modeParam === 'coleta' || modeParam === 'collection')
    ? 'collection'
    : (['quick', 'complete', 'history'].includes(modeParam) ? modeParam : 'quick');

  const handleModeChange = (mode) => {
    const nextParams = new URLSearchParams(searchParams);
    if (mode === 'collection') {
      nextParams.set('modo', 'coleta');
    } else {
      nextParams.set('modo', mode);
    }
    setSearchParams(nextParams, { replace: true });
  };

  // Contexto ativo (selecionado no form) para o Resumo
  const [activeContext, setActiveContext] = useState({
    cell: user?.cell || '',
    shift: currentShiftName(),
    date: getTodayStr(),
    hour: getCurrentHour()
  });

  // Fechamento de hora em LocalStorage
  const [closedHours, setClosedHours] = useState(() => {
    try {
      const stored = localStorage.getItem(`closed_hours_ac_prod:${getWorkspaceContext()?.id || 'legacy'}`);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const handleCloseHour = () => {
    const key = `${activeContext.date}_${activeContext.shift}_${activeContext.cell}_${activeContext.hour}`;
    if (!closedHours.includes(key)) {
      const updated = [...closedHours, key];
      setClosedHours(updated);
      localStorage.setItem(`closed_hours_ac_prod:${getWorkspaceContext()?.id || 'legacy'}`, JSON.stringify(updated));
      toast.success(`Hora ${activeContext.hour} fechada com sucesso!`);
    }
  };

  const isHourClosed = closedHours.includes(
    `${activeContext.date}_${activeContext.shift}_${activeContext.cell}_${activeContext.hour}`
  );

  // Lista de lançamentos
  const { data: sectorEntries = [], isError: entriesError, isPending: entriesLoading, refetch: refreshEntries } = useQuery({
    queryKey: ['production', getWorkspaceContext()?.id, user?.id, operatorSession?.session_id],
    queryFn: () => base44.entities.ProductionEntry.list('-created_date'),
  });
  const entries = sectorEntries.filter(entry=>allowedNames.has(entry.cell));

  const { run: runAutomations } = useAutomationRunner();
  const createEntry = (data) =>
    base44.entities.ProductionEntry.create(data).then(async (saved) => {
      queryClient.invalidateQueries({ queryKey: ['production'] });
      // The same callback handles immediate saves and the offline queue replay.
      // An alert failure must never make the queue create the production twice.
      try { await runAutomations(saved); } catch { toast.error('Produção salva; não foi possível registrar seus alertas.'); }
    });

  const { online, pending, syncing, save } = useOfflineSync(
    createEntry,
    (n) => toast.success(`${n} registro(s) sincronizado(s)`)
  );

  // Processa e salva lançamentos normais
  const handleSubmit = async (data) => {
    if (savingEntry) return false;
    if (!operatorSession || !allowedNames.has(data.cell)) { toast.error('Célula não autorizada para este operador. Identifique a estação novamente.'); return false; }
    // 1. Processar e validar
    const result = processManualProductionEntry(data, {
      user,
      existingEntries: entries,
      online,
      currentDateTime: new Date()
    });

    if (!result.success) {
      if (result.status === 'duplicate') {
        setPendingPayload(data);
        setDuplicateEntry(result.duplicateEntry);
        setDuplicateDialogOpen(true);
      } else {
        toast.error(result.message || 'Erro de validação');
      }
      return false;
    }

    // 2. Salvar
    return saveEntry(result.payload, result.suggestedOccurrences);
  };

  const saveEntry = async (normalizedPayload, suggestedOccurrences = []) => {
    setSavingEntry(true);
    try {
      await save(normalizedPayload);
      if (online) {
        toast.success('Produção registrada');
        if (isCritical(normalizedPayload)) {
          setCriticalEntry(normalizedPayload);
          setDialogOpen(true);
        }
        if (suggestedOccurrences && suggestedOccurrences.length > 0) {
          setOccurrenceSuggestion(suggestedOccurrences[0]);
          setOccurrenceDialogOpen(true);
        }
      } else {
        toast.info('Sem conexão — registro salvo e será sincronizado ao reconectar');
      }
      return true;
    } catch (err) {
      toast.error('Erro ao salvar apontamento: ' + err.message);
      return false;
    } finally {
      setSavingEntry(false);
    }
  };

  // Resolvendo duplicidade detectada
  const handleResolveDuplicate = async (action) => {
    if (action === 'cancel') {
      setDuplicateDialogOpen(false);
      setPendingPayload(null);
      setDuplicateEntry(null);
      return;
    }

    try {
      if (action === 'sum') {
        const updated = {
          ...duplicateEntry,
          produced: (Number(duplicateEntry.produced) || 0) + (Number(pendingPayload.produced) || 0),
          scrap: (Number(duplicateEntry.scrap) || 0) + (Number(pendingPayload.scrap) || 0),
          downtime: (Number(duplicateEntry.downtime) || 0) + (Number(pendingPayload.downtime) || 0),
          notes: (duplicateEntry.notes ? duplicateEntry.notes + '\n' : '') + (pendingPayload.notes || '')
        };
        await base44.entities.ProductionEntry.update(duplicateEntry.id, updated);
        toast.success('Valores somados ao lançamento existente.');
      } else if (action === 'replace') {
        const updated = {
          ...duplicateEntry,
          produced: Number(pendingPayload.produced) || 0,
          scrap: Number(pendingPayload.scrap) || 0,
          downtime: Number(pendingPayload.downtime) || 0,
          notes: pendingPayload.notes || '',
          operator: pendingPayload.operator
        };
        await base44.entities.ProductionEntry.update(duplicateEntry.id, updated);
        toast.success('Lançamento anterior substituído.');
      } else if (action === 'new') {
        const newPayload = { ...pendingPayload, _skipDuplicateCheck: true };
        const result = processManualProductionEntry(newPayload, {
          user,
          existingEntries: entries,
          online,
          currentDateTime: new Date()
        });
        if (result.success) {
          await saveEntry(result.payload, result.suggestedOccurrences);
        }
      }
      queryClient.invalidateQueries({ queryKey: ['production'] });
    } catch (err) {
      toast.error('Erro ao resolver duplicidade: ' + err.message);
    } finally {
      setDuplicateDialogOpen(false);
      setPendingPayload(null);
      setDuplicateEntry(null);
    }
  };

  // Correção / Auditoria
  const handleCorrectEntrySubmit = async (correctionData) => {
    try {
      setCorrectionLoading(true);
      const targetEntry = entries.find(e => e.id === correctionData.entryId);
      if (!targetEntry) throw new Error('Lançamento não localizado.');

      let status = 'valid';
      if (correctionData.actionType === 'reverse') status = 'reversed';
      else if (correctionData.actionType === 'cancel') status = 'cancelled';
      else if (correctionData.actionType === 'correct') status = 'corrected';
      else if (correctionData.actionType === 'request_review') status = 'pending_review';

      const updated = {
        ...targetEntry,
        approval_status: status,
        correction_reason: correctionData.reason,
        corrected_by: correctionData.correctedBy,
        corrected_at: correctionData.currentDateTime
      };

      await base44.entities.ProductionEntry.update(correctionData.entryId, updated);

      await base44.entities.SystemAuditLog.create({
        action: correctionData.actionType + '_entry',
        entity: 'production_entry',
        details: { entryId: correctionData.entryId, reason: correctionData.reason }
      });

      toast.success('Registro de auditoria atualizado!');
      queryClient.invalidateQueries({ queryKey: ['production'] });
    } catch (err) {
      toast.error('Erro na auditoria: ' + err.message);
    } finally {
      setCorrectionLoading(false);
      setCorrectionDialogOpen(false);
      setCorrectionEntry(null);
    }
  };

  // Ocorrência
  const handleCreateOccurrenceSubmit = async (occurrenceData) => {
    try {
      setOccurrenceLoading(true);
      await base44.entities.Occurrence.create({
        date: occurrenceData.date,
        shift: occurrenceData.shift,
        cell: occurrenceData.cell,
        operator: occurrenceData.operator,
        reason: occurrenceData.reason,
        downtime: occurrenceData.downtime || 0,
        notes: occurrenceData.notes,
        reason_category: occurrenceData.type || 'others',
        affects_traceability: occurrenceData.type === 'quality'
      });
      toast.success('Ocorrência registrada com sucesso.');
      setOccurrenceDialogOpen(false);
      setOccurrenceSuggestion(null);
    } catch (err) {
      toast.error('Erro ao registrar ocorrência: ' + err.message);
    } finally {
      setOccurrenceLoading(false);
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.ProductionEntry.delete(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['production'] }),
  });

  const createIssue = async ({ owner, repo, entry }) => {
    try {
      const body = `**Falha crítica de produção**\n\n` +
        `- Data: ${entry.date}\n- Turno: ${entry.shift}\n- Célula: ${entry.cell}\n- Hora: ${entry.hour}\n` +
        `- Produzido: ${entry.produced} / Meta: ${entry.target || '—'}\n- Refugos: ${entry.scrap || 0}\n` +
        `- Parada: ${entry.downtime || 0} min\n- Operador: ${entry.operator || '—'}\n\n${entry.notes || ''}`;
      const res = await base44.functions.invoke('createCriticalIssue', {
        owner, repo,
        title: `🚨 Falha crítica — ${entry.cell} (${entry.date} ${entry.hour})`,
        body,
      });
      if (res.data?.success) toast.success('Issue criada no GitHub');
      return res.data;
    } catch (err) {
      return { error: err?.response?.data?.error || err.message };
    }
  };

  // Calcula valores agregados para a hora ativa no Resumo
  const matchingActiveEntries = entries.filter(e =>
    e.date === activeContext.date &&
    e.shift === activeContext.shift &&
    e.cell === activeContext.cell &&
    e.hour === activeContext.hour
  );

  const validMatchingActiveEntries = matchingActiveEntries.filter(e => e.approval_status === 'valid' || !e.approval_status);
  const startDate = historyFilter.period==='week' ? format(subDays(parseISO(historyFilter.date),6),'yyyy-MM-dd') : historyFilter.date;
  const filteredShift = historyFilter.shift === 'current' ? currentShiftName() : historyFilter.shift;
  const contextRecentEntries = entries.filter(entry => entry.date>=startDate && entry.date<=historyFilter.date
    && (!historyFilter.cell || entry.cell===historyFilter.cell) && (!filteredShift || entry.shift===filteredShift));
  const contextCell = operatorSession?.selected_cell_name || user?.cell;
  const operationalUser = { ...user, name:operatorSession?.name || user?.name,
    cell:allowedNames.has(contextCell)?contextCell:allowedCells.length===1?allowedCells[0].name:'' };

  const totalProduced = validMatchingActiveEntries.reduce((sum, e) => sum + (Number(e.produced) || 0), 0);
  const totalScrap = validMatchingActiveEntries.reduce((sum, e) => sum + (Number(e.scrap) || 0), 0);
  const totalDowntime = validMatchingActiveEntries.reduce((sum, e) => sum + (Number(e.downtime) || 0), 0);

  const firstWithTarget = validMatchingActiveEntries.find(e => Number(e.target) > 0);
  const [suggestedTarget, setSuggestedTarget] = useState(0);
  const activeShiftHours = getShiftHours(activeContext.cell, activeContext.shift) || 8;

  useEffect(() => {
    let cancelled = false;
    async function fetchGoal() {
      setSuggestedTarget(0);
      if (!activeContext.cell || !activeContext.date) return;
      try {
        const goals = await base44.entities.DailyGoal.filter({ date: activeContext.date, shift: activeContext.shift, cell: activeContext.cell });
        if (cancelled) return;
        const goal = goals?.[0];
        setSuggestedTarget(goal && Number(goal.target) > 0 && activeShiftHours > 0 ? Math.round(Number(goal.target) / activeShiftHours) : 0);
      } catch {
        if (!cancelled) setSuggestedTarget(0);
      }
    }
    fetchGoal();
    return () => { cancelled = true; };
  }, [activeContext.cell, activeContext.date, activeContext.shift, activeShiftHours]);

  const activeTarget = firstWithTarget ? Number(firstWithTarget.target) : suggestedTarget;
  const activeEfficiency = calculateHourEfficiency(totalProduced, activeTarget, validMatchingActiveEntries.length);

  // Handler de correção na lista/resumo
  const triggerCorrection = (entry) => {
    if (!entry) return;
    setCorrectionEntry(entry);
    setCorrectionDialogOpen(true);
  };

  const prepareDuplicate = (entry) => {
    if (!entry) return;
    setEntryDraft({ ...entry, draftKey: Date.now() });
    handleModeChange('quick');
    toast.info('Dados copiados para o formulário. Confira a hora e registre quando estiver pronto.');
  };

  // Handler de ocorrência na lista/resumo
  const triggerOccurrence = (entry) => {
    setOccurrenceSuggestion({
      type: Number(entry.scrap) > 0 ? 'quality' : (Number(entry.downtime) > 0 ? 'downtime' : 'low_efficiency'),
      cell: entry.cell,
      shift: entry.shift,
      date: entry.date,
      hour: entry.hour,
      operator: entry.operator,
      quantity: Number(entry.scrap) || 0,
      downtime: Number(entry.downtime) || 0,
      notes: entry.notes || '',
      reason: Number(entry.scrap) > 0 ? 'Qualidade / Refugo' : (Number(entry.downtime) > 0 ? 'Outros' : 'Baixa Produtividade')
    });
    setOccurrenceDialogOpen(true);
  };

  if (directCollection) {
    return (
        <div className="p-3 sm:p-5 max-w-7xl mx-auto space-y-5">
          <PageHeader
            title="Coleta / Bipagem MES"
            description="Registro de peças via coletores ópticos, leitores QR Code ou leituras físicas de RFID."
            icon={PlusCircle}
            actions={
              <div className="flex items-center gap-3">
                <SyncStatus online={online} pending={pending} syncing={syncing} />
                {isLoggedIn && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={logout}
                    className="rounded-xl border-emerald-500/30 hover:bg-emerald-500/10 text-foreground gap-2 h-9"
                  >
                    <LogOut className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Trocar Operador</span>
                  </Button>
                )}
              </div>
            }
          />
          <div className="bg-card border border-border/60 rounded-2xl p-4 sm:p-6 shadow-sm">
            <TraceabilityCollection />
          </div>
        </div>
    );
  }

  return (
      <div className="mes-entry-workspace lf-reference-page">
        <PageHeader
          title="Apontamento MES"
          eyebrow="Produção"
          description="Registre a produção da célula em tempo real."
          icon={Grid2X2}
          actions={<div className="mes-header-filters" role="group" aria-label="Filtros do histórico de apontamentos">
            <select aria-label="Período do histórico MES" value={historyFilter.period} onChange={event=>changeHistory({period:event.target.value})}><option value="day">Dia</option><option value="week">Últimos 7 dias</option></select>
            <RecordDateInput className="mes-filter-date" label="Data do histórico MES" max={getTodayStr()} value={historyFilter.date} onChange={date=>{if(date && date<=getTodayStr())changeHistory({date});}}/>
            <select aria-label="Turno do histórico MES" value={historyFilter.shift} onChange={event=>changeHistory({shift:event.target.value})}><option value="current">Turno atual</option><option value="">Todos os turnos</option>{['1º Turno','2º Turno','3º Turno'].map(value=><option key={value}>{value}</option>)}</select>
            <select aria-label="Célula do histórico MES" value={historyFilter.cell} onChange={event=>changeHistory({cell:event.target.value})}><option value="">Todas as células</option>{allowedCells.map(cell=><option key={cell.id||cell.name}>{cell.name}</option>)}</select>
          </div>}
        />

        {/* Card de Contexto Ativo */}
        <ProductionContextCard
          user={operationalUser}
          cellName={activeContext.cell}
          shift={activeContext.shift}
          date={activeContext.date}
          online={online}
          pendingCount={pending}
          hour={activeContext.hour}
          onChangeOperator={logout}
        />

        {entriesError && <p className="mes-entry-data-error" role="alert">Não foi possível consultar os apontamentos. <button type="button" onClick={()=>refreshEntries()}>Tentar novamente</button></p>}
        <Tabs value={activeMode} onValueChange={handleModeChange} className="space-y-5">
          <ManualProductionTabs />


          {/* Tab: Manual Rápido */}
          <TabsContent value="quick" className="space-y-5">
            <div className="mes-entry-columns">
              <div className="mes-entry-form-column">
                <ManualQuickEntryForm
                user={operationalUser}
                permittedCells={allowedCells}
                onSubmit={handleSubmit}
                saving={savingEntry}
                draft={entryDraft}
                onContextChange={setActiveContext}
              />
            </div>
            <div className="mes-entry-hour-column">
              <HourSummaryCard
                date={activeContext.date}
                shift={activeContext.shift}
                cell={activeContext.cell}
                hour={activeContext.hour}
                produced={totalProduced}
                target={activeTarget}
                efficiency={activeEfficiency}
                scrap={totalScrap}
                downtime={totalDowntime}
                entriesCount={validMatchingActiveEntries.length}
                available={!entriesLoading && !entriesError}
                latestEntry={validMatchingActiveEntries[0]}
                onDuplicate={() => prepareDuplicate(validMatchingActiveEntries[0])}
                isClosed={isHourClosed}
                onCloseHour={handleCloseHour}
                onCorrect={() => validMatchingActiveEntries[0] && triggerCorrection(validMatchingActiveEntries[0])}
                onAddOccurrence={() => validMatchingActiveEntries[0] && triggerOccurrence(validMatchingActiveEntries[0])}
              />
            </div>
            <RecentEntryPreview entries={contextRecentEntries} onShowAll={() => handleModeChange('history')} onCorrect={triggerCorrection} onDuplicate={prepareDuplicate} />
          </div>
        </TabsContent>

        {/* Tab: Manual Completo */}
        <TabsContent value="complete" className="space-y-5">
          <div className="mes-entry-columns">
            <div className="mes-entry-form-column">
              <ManualCompleteEntryForm
                user={operationalUser}
                permittedCells={allowedCells}
                onSubmit={handleSubmit}
                saving={savingEntry}
                onContextChange={setActiveContext}
              />
            </div>
            <div className="mes-entry-hour-column">
              <HourSummaryCard
                date={activeContext.date}
                shift={activeContext.shift}
                cell={activeContext.cell}
                hour={activeContext.hour}
                produced={totalProduced}
                target={activeTarget}
                efficiency={activeEfficiency}
                scrap={totalScrap}
                downtime={totalDowntime}
                entriesCount={validMatchingActiveEntries.length}
                available={!entriesLoading && !entriesError}
                latestEntry={validMatchingActiveEntries[0]}
                onDuplicate={() => prepareDuplicate(validMatchingActiveEntries[0])}
                isClosed={isHourClosed}
                onCloseHour={handleCloseHour}
                onCorrect={() => validMatchingActiveEntries[0] && triggerCorrection(validMatchingActiveEntries[0])}
                onAddOccurrence={() => validMatchingActiveEntries[0] && triggerOccurrence(validMatchingActiveEntries[0])}
              />
            </div>
            <RecentEntryPreview entries={contextRecentEntries} onShowAll={() => handleModeChange('history')} onCorrect={triggerCorrection} onDuplicate={prepareDuplicate} />
          </div>
        </TabsContent>

        {/* Tab: Coleta Código / RFID */}
        <TabsContent value="collection" className="space-y-5">
          <TraceabilityCollection embedded />
        </TabsContent>

        {/* Tab: Histórico Recente */}
        <TabsContent value="history" className="space-y-5">
          <RecentEntries
            entries={contextRecentEntries}
            onDelete={deleteMutation.mutate}
            onCorrect={triggerCorrection}
            onAddOccurrence={triggerOccurrence}
          />
        </TabsContent>
      </Tabs>

      <div className="mes-entry-service-tools"><button type="button" onClick={()=>refreshEntries()}><RefreshCw/>Atualizar histórico</button><SyncStatus online={online} pending={pending} syncing={syncing}/></div>
      {/* Diálogos MES */}
      <EntryDuplicateDialog
        open={duplicateDialogOpen}
        onOpenChange={setDuplicateDialogOpen}
        duplicateEntry={duplicateEntry}
        userRole={user?.role || 'operator'}
        onResolve={handleResolveDuplicate}
      />

      <EntryCorrectionDialog
        open={correctionDialogOpen}
        onOpenChange={setCorrectionDialogOpen}
        entry={correctionEntry}
        user={user || {}}
        onSubmit={handleCorrectEntrySubmit}
        loading={correctionLoading}
      />

      <OccurrenceQuickDialog
        open={occurrenceDialogOpen}
        onOpenChange={setOccurrenceDialogOpen}
        suggestion={occurrenceSuggestion}
        onSubmit={handleCreateOccurrenceSubmit}
        loading={occurrenceLoading}
      />

        <CriticalIssueDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          entry={criticalEntry}
          onCreateIssue={createIssue}
        />
      </div>
  );
}

