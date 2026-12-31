import '@/components/reports/referenceReports.css';
import './reportBlock2.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Plus, Trash2, Copy, Share2, FileText, Users, ClipboardPenLine, RefreshCw, BarChart3, Package, Target, MessageSquare, ListChecks, ChevronDown, Check, ArrowLeft, MoreHorizontal, SlidersHorizontal, Download, Link2, Link2Off } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { manualReportCommand, reportRequestId } from '@/lib/manualDailyReportService';
import { prepareManualProductionImportPeople } from '@/lib/manualProductionImportService';
import { ABSENCE_TYPES, REPORT_SHIFTS, REPORT_UNITS, REPORT_MESSAGE_MODES, isRegisteredReportAbsence, lateRegisteredAbsences, presentedAbsence, ABSENCE_KINDS, editPackaging, reportLots, validateDailyReport, reportProductionRows, buildManualReportText, rowTotal, isProductionLot, toggleProductionLot, productionLots, lotProgress } from '@/lib/manualDailyReport';
import { analyzeGoalProgress, summaryFromGoalProgress } from '@/lib/goalProgress';
import { getProductionUnitForCell, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { fetchMachineGoals, machineDayGoal } from '@/lib/machineGoals';
import { useShiftWindows } from '@/hooks/useShiftClockSync';
import { isMachineField, linkReportMachines, machineForReportRow, openDailyReport, reportUnitForMachine, syncReportMachines } from '@/lib/manualReportMachines';
import { plainCellName } from '@/lib/cellNames';
import { createManualDailyReportExport } from '@/lib/manualDailyReportExport';
import { fetchManualReportLots, fetchManualReportLotStages, LOT_STATUS_LABELS } from '@/lib/manualReportLots';
import { mergeDailyReport, mergeDailyReportSnapshot } from '@/lib/manualDailyReportMerge';
import { filterManualReportPeople, manualReportPersonKey, sameManualReportPerson, manualReportCellOptions, manualReportCellOptionValue } from '@/lib/manualReportPeople';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import ManualProductionImport from './ManualProductionImport';
import { refreshRegisteredAbsences, registeredAbsenceChanges, withRegisteredDetails } from '@/lib/manualReportRegisteredAbsences';
import ManualReportDocument from './ManualReportDocument';
import { CellIcon } from './DailyTableElements';
import SupervisorPicker from './SupervisorPicker';
import { syncManualReportNotes, withNotesOccurrence } from '@/lib/manualReportOccurrence';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

// Origem do turno quando a pessoa não tem jornada no dia (private.manual_report_registered_absences).
const SHIFT_BASIS = {
  day_schedule: ['pela jornada do dia', 'O horário lançado não cai na jornada: vale o turno da jornada do dia'],
  absence_allocation: ['pelo vínculo da ausência', 'Sem jornada neste dia: célula e turno pelo vínculo ou cadastro da pessoa'],
  allocation: ['pelo vínculo', 'Sem jornada neste dia: célula e turno pelo vínculo ou cadastro da pessoa'],
  operator: ['pelo cadastro de operador', 'Sem jornada neste dia: célula e turno pelo vínculo ou cadastro da pessoa'],
  person: ['pelo cadastro da pessoa', 'Sem jornada neste dia: célula e turno pelo vínculo ou cadastro da pessoa'],
};
const control = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground sm:min-h-9 sm:text-sm';
const numericControl = 'min-h-11 text-base sm:min-h-9 sm:text-sm';
const empty = [];
function persistDraft(key, draft) { try { localStorage.setItem(key, JSON.stringify(draft)); } catch { /* Editing remains available when storage is full. */ } }
// Hora da leitura das etapas, no horário da fábrica: "30/12 às 14:32".
const readAt = value => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.day}/${parts.month} às ${parts.hour}:${parts.minute}`;
};
const quantity = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const dayLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value).split('-').reverse().join('/') : '—';
// Largura de celular (a mesma do estilo que transforma as linhas em cartões). Onde não há
// matchMedia, como nos testes, vale o layout normal.
function useCompactLayout() {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 600px)') : null;
    if (!query?.addEventListener) return undefined;
    const sync = () => setCompact(query.matches);
    sync(); query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return compact;
}
// "⋯": o que mexe na linha fica guardado, e o botão que tira do relatório só aparece depois de abrir.
// É <details>, e não botão, porque quem só consulta vê o formulário num fieldset desabilitado.
function RowOptions({ label, className = '', children }) {
  return <details className={'manual-row-options ' + className}><summary aria-label={'Opções de ' + label} title="Opções"><MoreHorizontal aria-hidden="true" /></summary><div className="manual-row-options-panel">{children}</div></details>;
}
// Quem rola a página: a área do sistema ou, fora dela, o próprio documento.
function scrollerOf(element) {
  for (let node = element?.parentElement; node && node !== document.body; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement || document.documentElement;
}
const NEW_MACHINE = 'nova';
// Tipo real da ausência: a cadastrada em Ausências traz o que aconteceu, o horário e o banco de horas.
function AbsenceKind({ absence }) {
  const shown = presentedAbsence(absence);
  const details = shown.occurrences.map(item => [item.when, item.duration].filter(Boolean).join(' · ')).filter(Boolean);
  return <><span className="manual-absence-kind" data-kind={shown.kind}>{ABSENCE_KINDS[shown.kind]}</span>{details.map(text => <small key={text} className="manual-absence-basis">{text}</small>)}</>;
}
// Áreas do LSM que aparecem nas ausências mesmo sem célula com esse nome. Nos outros setores valem só as células dele.
const absentCells = ['Seccionadora','Coladeira','Embalagem','ATR','Usinagem','Marcenaria','Movimentação'];
const fmt = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
function storedDraft(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function saveText(text, name) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Célula da máquina e célula cadastrada podem diferir só em espaços/maiúsculas.
const cellKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
const sameCell = (a, b) => Boolean(b) && cellKey(a) === cellKey(b);

export default function ManualDailyReportPanel({ date, onDateChange, goalContext, goalsReady, onSaved, active = true, standalone = false }) {
  const { user } = useAuth();
  const Heading = standalone ? 'h1' : 'h2';
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const draftKey = 'manual-daily-report-v1/' + user.id + '/' + scope.id + '/' + date;
  const [report, setReport] = useState(null);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  // Último erro ao salvar: fica visível ao lado do botão até a próxima tentativa (o aviso flutuante some sozinho).
  const [saveError, setSaveError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState('');
  // Por que a mensagem ainda não pôde ser montada (metas indisponíveis, etapas do lote sendo lidas…).
  const [previewProblem, setPreviewProblem] = useState('');
  const [view, setView] = useState('edit');
  const panelRef = useRef(null);
  const shownView = useRef('edit');
  const editPosition = useRef(null);
  const [conflictReport, setConflictReport] = useState(null);
  const [previousDraft, setPreviousDraft] = useState(null);
  const [withGoals, setWithGoals] = useState(false);
  // Com lote selecionado, metas e andamento entram sozinhos; dá para tirar só desta mensagem.
  const [lotInfo, setLotInfo] = useState(true);
  const [openLotReport, setOpenLotReport] = useState(false);
  // Só muda a mensagem gerada: os lançamentos por máquina continuam salvos como estão.
  const [cellSummary, setCellSummary] = useState(false);
  const [messageMode, setMessageMode] = useState(() => {
    const mode = storedDraft(draftKey + '/message-format')?.mode;
    return Object.hasOwn(REPORT_MESSAGE_MODES, mode) ? mode : 'day';
  });
  const [sectionFilter, setSectionFilter] = useState('all');
  // No celular as seções de máquina abrem recolhidas (só a que já tem lançamento fica aberta):
  // a lista inteira passa de 29 máquinas e empurrava o resto do relatório para muito longe.
  const compact = useCompactLayout();
  const [sectionOpen, setSectionOpen] = useState({});
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]);
  const [pickedAbsenceCell, setAbsenceCell] = useState(null);
  const [editingAbsences, setEditingAbsences] = useState(false);
  const [extraCell, setExtraCell] = useState('');
  const [extraMachine, setExtraMachine] = useState('');
  const [extraName, setExtraName] = useState('');
  const pending = useRef(null);
  const initialized = useRef(false);
  const baseReport = useRef(null);
  const latestDraft = useRef(null);
  const savingLock = useRef(false);
  const snapshot = useQuery({ queryKey: ['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, date],
    queryFn: ({ signal }) => manualReportCommand({ date, signal }), enabled: active, retry: false, staleTime: 15000, refetchOnWindowFocus: false });
  // Lotes com apontamento na data, com o andamento atual. Consulta à parte: nunca segura o relatório.
  const lotsQuery = useQuery({ queryKey: ['manual-report-lots', scope.id, scope.generation, user.id, date],
    queryFn: ({ signal }) => fetchManualReportLots({ date, signal }), enabled: active, retry: false, staleTime: 60000, refetchOnWindowFocus: false });
  const systemLots = lotsQuery.data?.lots || empty;
  const chosenLots = useMemo(() => productionLots(report), [report?.productionLots]);
  // Quem está produzindo aparece primeiro: é o lote que se costuma selecionar.
  const listedLots = useMemo(() => reportLots(systemLots).sort((a, b) => Number(b.status === 'in_progress') - Number(a.status === 'in_progress')), [systemLots]);
  const stageLots = chosenLots.map(item => item.batch_id || systemLots.find(lot => lot.code === item.code)?.batch_id).filter(Boolean).sort();
  // Etapas só quando a mensagem precisa delas: a leitura é por lote e fica pronta antes do "Copiar".
  const needsStages = chosenLots.length > 0 && (messageMode === 'lots' || (report?.lotStages === true && lotInfo));
  const stagesQuery = useQuery({ queryKey: ['manual-report-lot-stages', scope.id, scope.generation, user.id, stageLots.join(',')],
    queryFn: ({ signal }) => fetchManualReportLotStages({ batchIds: stageLots, signal }), enabled: active && needsStages && stageLots.length > 0, retry: 1, staleTime: 60000, refetchOnWindowFocus: false });
  const stagesPending = needsStages && stageLots.length > 0 && !stagesQuery.data;
  // Turno desligado na Capacidade não soma na meta do dia da máquina, a não ser que tenha produção.
  const shiftWindows = useShiftWindows();
  const cells = snapshot.data?.cells || empty;
  const machines = snapshot.data?.machines || empty;
  // Setor que usa a lista fixa de máquinas do LSM; os outros mostram só o que têm cadastrado.
  const fixedRows = snapshot.data?.fixed_rows !== false;
  const packagingCell = cells.find(cell => plainCellName(cell.name) === 'Embalagem')?.name;
  const absenceCell = pickedAbsenceCell ?? (packagingCell || (fixedRows ? 'Embalagem' : ''));
  const canWrite = snapshot.data?.can_write === true;
  // Metas por máquina vigentes até a data do relatório (meta e capacidades por turno).
  const nextDay = useMemo(() => { const day = new Date(date + 'T12:00:00Z'); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10); }, [date]);
  const machineGoals = useQuery({ queryKey: ['production-machine-goals', 'manual-report', scope.id, scope.generation, nextDay],
    queryFn: ({ signal }) => fetchMachineGoals({ endDate: nextDay, signal }), enabled: active, retry: false, staleTime: 30000, refetchOnWindowFocus: false });
  useEffect(() => {
    if (!snapshot.data || initialized.current) return;
    const data = snapshot.data;
    // Relatório ainda não salvo: as máquinas cadastradas já entram como linhas.
    let next = openDailyReport(date, data);
    baseReport.current = next;
    const draft = storedDraft(draftKey);
    if (draft?.report?.date === date && Object.hasOwn(REPORT_MESSAGE_MODES, draft.messageMode)) setMessageMode(draft.messageMode);
    const previous = storedDraft(draftKey + '/previous');
    if (previous?.report?.date === date) setPreviousDraft(previous.report);
    if (draft?.revision === data.revision && draft.report?.date === date) {
      // Ausência cadastrada depois do último salvamento também entra no rascunho recuperado.
      const known = new Set([...(draft.baseReport?.absences || []), ...(draft.report.absences || [])].map(row => row.id));
      const late = data.report ? lateRegisteredAbsences(draft.report, data).filter(row => !known.has(row.id)) : [];
      next = syncReportMachines(late.length ? { ...draft.report, absences: [...(draft.report.absences || []), ...late] } : draft.report, data);
      pending.current = late.length ? null : draft.pending || null; setDirty(true);
      toast.info('Rascunho não salvo recuperado neste aparelho.');
    } else if (draft?.report?.date === date) {
      try {
        if (!draft.baseReport) throw new Error('Este rascunho não guarda a revisão de origem.');
        next = mergeDailyReport(draft.baseReport, draft.report, next);
        pending.current = null; setDirty(true);
        toast.info('Rascunho combinado com a revisão atual. Confira os turnos antes de salvar.');
      } catch {
        persistDraft(draftKey + '/previous', draft);
        setPreviousDraft(draft.report);
        toast.info('Os dados confirmados foram carregados. Seu rascunho anterior está preservado para comparação.');
      }
    }
    setRevision(data.revision); setReport(next); initialized.current = true;
  }, [snapshot.data, date, draftKey]);
  latestDraft.current = report && dirty ? { revision, report, messageMode, pending: pending.current, baseReport: baseReport.current } : null;
  useEffect(() => { persistDraft(draftKey + '/message-format', { mode: messageMode }); }, [draftKey, messageMode]);
  useEffect(() => {
    if (!report || !dirty) return;
    const timer = setTimeout(() => { if (latestDraft.current) persistDraft(draftKey, latestDraft.current); }, 400);
    return () => clearTimeout(timer);
  }, [report, revision, dirty, draftKey, messageMode]);
  useEffect(() => {
    const flush = () => { if (latestDraft.current) persistDraft(draftKey, latestDraft.current); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [draftKey]);
  const edit = updater => { setReport(old => typeof updater === 'function' ? updater(old) : updater); setDirty(true); setPreview(''); };
  const updateRow = (key, updater) => edit(old => ({ ...old, rows: old.rows.map(row => row.key === key ? updater(row) : row) }));
  const productionRows = useMemo(() => report ? reportProductionRows({ date, rows: report.rows }, cells) : empty, [report?.rows, cells, date]);
  const summary = useMemo(() => {
    if (!goalsReady) return null;
    return summaryFromGoalProgress(analyzeGoalProgress(productionRows, goalContext || {}, {
      period: { from: date, to: date }, status: 'ready', shifts: REPORT_SHIFTS,
    }));
  }, [productionRows, goalContext, goalsReady, date]);
  const reportedGroups = useMemo(() => new Set(productionRows.map(e => e.cell + '|' + e.shift + '|' + e.metric_unit)), [productionRows]);
  const goals = (summary?.byCellShift || []).filter(g => reportedGroups.has(g.cell + '|' + g.shift + '|' + g.metric_unit));
  // Só para mostrar e enviar: o tipo e o horário das ausências vêm do cadastro atual. O que se salva é `report`.
  const lotContent = chosenLots.length > 0 && (lotInfo || messageMode === 'lots');
  const detailed = useMemo(() => withRegisteredDetails(report, snapshot.data?.registered_absences), [report, snapshot.data?.registered_absences]);
  const messageReport = useMemo(() => detailed && !lotContent && detailed.productionLots?.length ? { ...detailed, productionLots: [] } : detailed, [detailed, lotContent]);
  const messageGoals = !['custom', 'lots'].includes(messageMode) && (chosenLots.length ? lotContent && goalsReady : withGoals);
  const textOptions = { cells, flowCells: summary?.finalStageCells, sectorName: scope.name, goals, withGoals: messageGoals, messageMode, shift: report?.shift, layout: cellSummary && !['custom', 'lots'].includes(messageMode) ? 'cells' : 'machines', lots: systemLots, stages: stagesQuery.data || {}, position: messageMode === 'lots' && stagesQuery.dataUpdatedAt ? readAt(stagesQuery.dataUpdatedAt) : '' };
  const checkMessage = () => {
    validateDailyReport(report);
    if (messageGoals && !goalsReady) throw new Error('As metas estão indisponíveis. Atualize os dados ou gere sem metas.');
    if (stagesPending) throw new Error(stagesQuery.isError ? 'Não foi possível ler as etapas do lote. Tente de novo ou desmarque o detalhe por etapa.' : 'As etapas do lote ainda estão sendo lidas. Tente de novo em instantes.');
    return messageReport;
  };
  const checkedText = () => buildManualReportText(checkMessage(), textOptions);
  const show = next => { if (next === 'preview' && view === 'edit') editPosition.current = scrollerOf(panelRef.current).scrollTop; setView(next); };
  const generate = () => { try { const value = checkedText(); setPreview(value); show('preview'); return value; } catch (error) { toast.error(error.message); return null; } };
  // Gerar troca o formulário longo pela mensagem: sem isto a tela ficava parada no fim da página, longe dos
  // botões de enviar. Ao voltar, o formulário reabre no ponto em que a pessoa estava.
  useLayoutEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    if (view === 'edit' && editPosition.current != null) scrollerOf(panelRef.current).scrollTop = editPosition.current;
    else panelRef.current?.scrollIntoView?.({ block: 'start' });
  }, [view]);
  // Na tela da mensagem ela está sempre montada: mudar uma opção refaz o texto, sem pedir "Gerar" de novo.
  useEffect(() => {
    if (view !== 'preview' || preview || !report || openLotReport) return;
    try { setPreview(checkedText()); setPreviewProblem(''); } catch (error) { setPreviewProblem(error.message); }
  });
  // "Relatório por etapa": abre a prévia e gera assim que as etapas chegarem.
  useEffect(() => {
    if (!openLotReport || messageMode !== 'lots' || (stagesPending && !stagesQuery.isError)) return;
    setOpenLotReport(false); generate();
  });
  const showLotReport = () => { setMessageMode('lots'); setPreview(''); show('preview'); setOpenLotReport(true); };
  const copy = async () => { const value = generate(); if (value == null) return; try { await navigator.clipboard.writeText(value); toast.success('Mensagem copiada. Agora é só colar na conversa.'); } catch { toast.info('Não foi possível copiar sozinho. Selecione o texto da mensagem e copie.'); } };
  const share = async () => {
    const value = generate(); if (value == null) return;
    try { if (navigator.share) await navigator.share({ title: 'Relatório de Produção', text: value }); else { await navigator.clipboard.writeText(value); toast.success('Mensagem copiada. Agora é só colar na conversa.'); } }
    catch (error) { if (error.name !== 'AbortError') toast.error('Use Copiar mensagem para enviar o relatório.'); }
  };
  const save = async () => {
    if (savingLock.current || !canWrite) return;
    setSaveError('');
    try {
      // Linhas de máquina passam a gravar o vínculo com o cadastro (mesmo nome e célula).
      const linked = linkReportMachines(report, cells, machines);
      validateDailyReport(linked);
      const serialized = JSON.stringify(linked);
      if (pending.current?.serialized !== serialized || pending.current?.revision !== revision) pending.current = { serialized, revision, requestId: reportRequestId() };
      try { localStorage.setItem(draftKey, JSON.stringify({ revision, report: linked, messageMode, pending: pending.current, baseReport: baseReport.current })); } catch { /* The request ID remains stable in memory. */ }
      savingLock.current = true; setSaving(true);
      let data;
      try {
        data = await manualReportCommand({ date, report: linked, expectedRevision: revision, requestId: pending.current.requestId });
      } catch (error) {
        if (error.code !== 'MANUAL_REPORT_STALE') throw error;
        const latest = await manualReportCommand({ date });
        let merged;
        try { merged = mergeDailyReportSnapshot(baseReport.current, linked, latest); }
        catch (conflict) { setConflictReport(openDailyReport(date, latest)); throw conflict; }
        baseReport.current = openDailyReport(date, latest);
        pending.current = { serialized: JSON.stringify(merged), revision: latest.revision, requestId: reportRequestId() };
        setReport(merged); setRevision(latest.revision);
        persistDraft(draftKey, { revision: latest.revision, report: merged, messageMode, pending: pending.current, baseReport: baseReport.current });
        // One bounded retry. A further concurrent change remains visible and
        // retains this draft; the server's revision lock is never bypassed.
        data = await manualReportCommand({ date, report: merged, expectedRevision: latest.revision, requestId: pending.current.requestId });
      }
      setReport(data.report); setRevision(data.revision); baseReport.current = data.report; setDirty(false); latestDraft.current = null; pending.current = null; setPreview(''); setConflictReport(null);
      try { localStorage.removeItem(draftKey); } catch { /* Confirmed database result is authoritative. */ }
      client.setQueryData(['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, date], data);
      // Analytics refresh after the confirmed save; it must not keep the
      // complete form disabled while another page loads its indicators.
      void Promise.all(['production', 'daily-summary-year-bounds', 'people-workspace', 'people-dashboard-sources'].map(key => client.invalidateQueries({ queryKey: [key] }))).catch(() => toast.info('Relatório salvo. Atualize os indicadores para conferir os totais.'));
      onSaved?.(); toast.success('Relatório salvo. A produção manual foi atualizada no Resumo Diário.');
      // Observações viram ocorrência do turno. Falha aqui não desfaz o relatório salvo.
      if (data.report?.notesOccurrence?.id) syncManualReportNotes({ report: data.report, date, actorId: user.id })
        .then(result => { if (result.saved) void client.invalidateQueries({ queryKey: ['occurrences'] }); })
        .catch(error => toast.info('Relatório salvo, mas a observação não foi registrada em Ocorrências: ' + (error?.message || 'tente salvar de novo.')));
    } catch (error) { const message = error.message || 'Não foi possível salvar. O rascunho foi mantido para tentar novamente.'; setSaveError(message); toast.error(message); }
    finally { savingLock.current = false; setSaving(false); }
  };
  const reload = async () => {
    try {
      const result = await snapshot.refetch({ throwOnError: true });
      const data = result.data;
      const next = openDailyReport(date, data);
      baseReport.current = next; latestDraft.current = null;
      setReport(next); setRevision(data.revision); pending.current = null; setDirty(false); setPreview(''); setConflictReport(null);
      try { localStorage.removeItem(draftKey); } catch { /* noop */ }
    } catch(error) { toast.error(error.message); }
  };
  const addPeople = people => {
    const additions = people.filter((person, index) => !report.absences.some(a => sameManualReportPerson(a, person)) && !people.slice(0, index).some(a => sameManualReportPerson(a, person)));
    if (report.absences.length + additions.length > 200) { toast.info('O relatório permite até 200 ausências por data.'); return; }
    if (!additions.length) { toast.info('Essas pessoas já estão na lista desta data.'); return; }
    edit(old => ({ ...old, absences: [...old.absences, ...additions.map(person => ({ id: reportRequestId(), ...person, shift: old.shift, cell_name: absenceCell || person.cell_name || '', type: 'falta', reason: '', hours: '', started_on: date, ended_on: null }))] }));
    setSelected([]); setSearch(''); setEditingAbsences(true);
  };
  const removeAbsence = absence => {
    edit(old => ({ ...old,
      absences: old.absences.filter(a => a.id !== absence.id),
      ...(!isRegisteredReportAbsence(absence) && absence.revision ? { removed_absences: [...(old.removed_absences || []).filter(a => a.id !== absence.id), { id: absence.id, revision: absence.revision }] } : {}),
    }));
    toast.info(`A ausência de ${absence.name} saiu do relatório.`, { description: 'Salve o relatório para confirmar.', duration: 10000,
      action: { label: 'Desfazer', onClick: () => edit(old => old.absences.some(a => a.id === absence.id) ? old : { ...old, absences: [...old.absences, absence],
        ...(old.removed_absences ? { removed_absences: old.removed_absences.filter(a => a.id !== absence.id) } : {}) }) } });
  };
  const editAbsence = (id, update) => edit(old => ({ ...old, absences: old.absences.map(a => a.id === id ? { ...a, ...update } : a) }));
  const updateRegisteredAbsences = async (targetCell = absenceCell) => {
    try {
      const result = await snapshot.refetch({ throwOnError: true });
      const projection = result.data?.registered_absences;
      if (!projection) throw new Error('A integração de ausências ainda não está disponível. Atualize o sistema antes de continuar.');
      edit(old => refreshRegisteredAbsences(old, projection, targetCell, result.data.cells || []));
    } catch (error) { toast.error(error.message); }
  };
  const openAddResource = () => {
    const details = document.getElementById('manual-add-resource');
    details?.setAttribute('open', ''); details?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  };
  // Máquina do cadastro, total da célula ou máquina/posto novo digitado aqui, que depois de salvo
  // aparece em Células e máquinas para ser registrado.
  const addResource = () => {
    if (report.rows.length >= 100) { toast.info('O relatório permite até 100 linhas por data.'); return; }
    const cell = cells.find(c => c.id === extraCell);
    if (!cell) return;
    const typed = extraMachine === NEW_MACHINE ? extraName.trim().replace(/\s+/g, ' ') : '';
    if (extraMachine === NEW_MACHINE && !typed) { toast.info('Digite o nome da máquina ou do posto.'); return; }
    const machine = typed ? machines.find(m => sameCell(m.cell_name, cell.name) && cellKey(m.name) === cellKey(typed)) : machines.find(m => m.id === extraMachine && sameCell(m.cell_name, cell.name));
    const label = machine?.name || typed || plainCellName(cell.name);
    // A linha de total da célula ("Peças embaladas") cede a máquina que a pessoa quer lançar à parte.
    const isTotalRow = row => !row.key.startsWith('custom-') && cellKey(row.label) !== cellKey(label);
    if ((machine || typed) && report.rows.some(row => (machine && row.machine_id === machine.id && !isTotalRow(row)) || (row.cell_id === cell.id && row.kind !== 'product' && cellKey(row.label) === cellKey(label)))) {
      toast.info(`${label} já está neste relatório.`); return;
    }
    edit(old => ({ ...old, ...(old.hiddenMachines ? { hiddenMachines: old.hiddenMachines.filter(id => id !== machine?.id) } : {}),
      rows: [...old.rows.map(row => machine && row.machine_id === machine.id && isTotalRow(row) ? { ...row, machine_id: null, machine_choice: 'none' } : row), { key:'custom-' + reportRequestId(), label, section:plainCellName(cell.name), cell_id:cell.id, machine_id:machine?.id || null, unit:reportUnitForMachine(machine, cell.name), kind:'production',values:{},total:'' }] }));
    setSectionOpen(old => ({ ...old, [plainCellName(cell.name)]: true })); setExtraName(''); setExtraMachine('');
    toast.success(`${label} entrou no relatório.`);
  };
  // Só as linhas incluídas (à mão ou vindas do cadastro de máquinas); as fixas do relatório ficam.
  // Ao salvar, o banco cancela a produção que a linha retirada tinha lançado.
  const removeRow = row => {
    const index = report.rows.findIndex(item => item.key === row.key);
    const total = rowTotal(row);
    // Sem guardar a escolha, a máquina do cadastro voltaria sozinha na próxima abertura.
    const hiddenId = row.machine_id || (row.key === 'custom-' + row.cell_id ? row.cell_id : null);
    edit(old => ({ ...old, rows: old.rows.filter(item => item.key !== row.key), ...(hiddenId ? { hiddenMachines: [...new Set([...(old.hiddenMachines || []), hiddenId])] } : {}) }));
    toast.info(`${row.label} saiu do relatório.`, {
      description: total > 0 ? `Tinha ${fmt(total)} ${REPORT_UNITS[row.unit]}. Ao salvar, esse valor sai da produção do dia.` : 'Salve o relatório para confirmar.',
      duration: 10000,
      action: { label: 'Desfazer', onClick: () => edit(old => old.rows.some(item => item.key === row.key) ? old : { ...old, rows: [...old.rows.slice(0, index), row, ...old.rows.slice(index)], ...(old.hiddenMachines ? { hiddenMachines: old.hiddenMachines.filter(id => id !== hiddenId) } : {}) }) },
    });
  };
  const removeRowButton = row => canWrite && row.key.startsWith('custom-') && <div className="manual-row-remove-area"><button type="button" className="manual-row-remove" aria-label={`Remover ${row.label} · ${row.section} do relatório`} onClick={() => removeRow(row)}><Trash2 aria-hidden="true" />Tirar deste relatório</button><small>Sai só do relatório desta data. A máquina continua no cadastro: para excluir de vez, use <Link to="/celulas-metas">Células e máquinas</Link>.</small></div>;
  // O vínculo com o cadastro, à vista em cada linha, e o que dá para fazer com ela atrás do "⋯".
  const rowCell = row => cells.find(cell => cell.id === row.cell_id)?.name;
  const canLinkMachine = row => row.kind === 'production' || isMachineField(row);
  const rowLink = (row, machine, cellName) => {
    if (!canLinkMachine(row)) return <small className="manual-row-link">{row.kind === 'product' ? `Conta em ${plainCellName(cellName) || 'nenhuma célula'}` : 'Informativo: não soma na produção'}</small>;
    const text = !cellName ? 'Só no relatório, sem célula' : machine ? plainCellName(cellName) + (cellKey(machine.name) === cellKey(row.label) ? '' : ' · ' + machine.name) : `${plainCellName(cellName)} · sem máquina do cadastro`;
    return <small className="manual-row-link" data-linked={machine ? 'true' : 'false'}>{machine ? <Link2 aria-hidden="true" /> : <Link2Off aria-hidden="true" />}{text}</small>;
  };
  const rowOptions = (row, machine, cellName, extra = null) => (canLinkMachine(row) || row.key.startsWith('custom-')) && <RowOptions label={row.label + ' · ' + row.section}>
    {row.kind === 'production' && <label className="manual-row-field"><span>Célula</span><select aria-label={'Célula de ' + row.label + ' · ' + row.section} className="manual-row-cell" value={row.cell_id} onChange={e => updateRow(row.key, r => ({ ...r, cell_id: e.target.value, machine_id: null }))}><option value="">Somente no relatório</option>{cells.filter(c => getProductionUnitForCell(c.name) === row.unit || c.id === row.cell_id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    {cellName && <label className="manual-row-field"><span>Máquina ou posto do cadastro</span><select aria-label={'Máquina de ' + row.label + ' · ' + row.section} className="manual-row-cell" value={machine?.id || ''} onChange={e => updateRow(row.key, r => ({ ...r, machine_id: e.target.value || null, machine_choice: e.target.value ? undefined : 'none' }))}><option value="">{machines.some(m => sameCell(m.cell_name, cellName)) ? 'Sem máquina do cadastro' : 'Nenhuma máquina cadastrada nesta célula'}</option>{machines.filter(m => sameCell(m.cell_name, cellName)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
    {extra}
    {cellName && !machine && cellKey(row.label) !== cellKey(plainCellName(cellName)) && row.key !== 'emb' && <small className="manual-row-hint">{row.label} ainda não está no cadastro. Salve o relatório e registre em <Link to="/celulas-metas">Células e máquinas</Link>.</small>}
    {removeRowButton(row)}
  </RowOptions>;
  const editGoal = goal => {
    setSelected([]); edit(old => ({ ...old, shift:goal.shift }));
    const row = report.rows.find(r => cells.find(c => c.id === r.cell_id)?.name === goal.cell && r.unit === goal.metric_unit);
    if (row) requestAnimationFrame(() => { const input = document.getElementById('manual-' + row.key); input?.scrollIntoView?.({block:'center',behavior:'smooth'}); input?.focus(); });
  };
  if (!report) return <div role={snapshot.error ? 'alert' : 'status'} className="p-4 text-sm">{snapshot.error ? <>{snapshot.error.message}<Button variant="outline" onClick={() => snapshot.refetch()}>Tentar novamente</Button></> : 'Carregando o relatório manual e os colaboradores…'}</div>;
  const eligiblePeople = filterManualReportPeople(snapshot.data?.people, { cell:absenceCell, shift:report.shift });
  const people = filterManualReportPeople(eligiblePeople, { search });
  const selectedPeople = eligiblePeople.filter(p => selected.includes(manualReportPersonKey(p)));
  const supervisorNames = [...new Set((snapshot.data?.supervisors || []).map(person => person.name).filter(Boolean))];
  const packagingShifts = REPORT_SHIFTS;
  // ATR is a historical free-text field. Only explicitly delimited columns
  // are displayed as metadata; missing fields remain unknown.
  const atrRows = String(report.atrLots || '').split(/\n/).flatMap(line => line.includes('|') ? [line.split('|').map(value => value.trim())] : line.split(/;|,|\s+\/\s+/).map(value => [value.trim()])).filter(row => row[0]);
  const machineRows = report.rows.filter(row => row.section !== 'Embalagem' && (sectionFilter === 'all' || row.section === sectionFilter));
  const rowInformed = row => REPORT_SHIFTS.some(shift => Number(row.values[shift]) > 0);
  const grouped = compact && sectionFilter === 'all';
  const machineSections = !grouped ? [{ header: null, open: true, rows: machineRows }] : [...new Set(machineRows.map(row => row.section))].map(section => {
    const rows = machineRows.filter(row => row.section === section), filled = rows.filter(rowInformed).length;
    const open = sectionOpen[section] ?? filled > 0;
    // Não é <button>: quem só consulta vê o formulário dentro de um fieldset desabilitado, e um
    // botão ali ficaria travado. Abrir a seção para ler tem de funcionar para todos.
    const toggle = () => setSectionOpen(old => ({ ...old, [section]: !open }));
    return { open, rows, header: <tr key={'section-' + section} className="manual-section-row"><th colSpan={REPORT_SHIFTS.length + 5}><div role="button" tabIndex={0} aria-expanded={open} onClick={toggle} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } }}><CellIcon cell={section} /><span className="manual-section-text"><strong>{section}</strong><small>{rows.length} {rows.length === 1 ? 'linha' : 'linhas'}{filled ? ` · ${filled} com lançamento` : ''}</small></span><ChevronDown aria-hidden="true" data-open={open} /></div></th></tr> };
  });
  const lateIds = new Set(lateRegisteredAbsences(snapshot.data?.report, snapshot.data || {}).map(row => row.id));
  const lateNames = snapshot.data?.report ? report.absences.filter(row => lateIds.has(row.id)).map(row => row.name) : empty;
  const canSave = dirty || !revision || lateNames.length > 0;
  const cellNames = manualReportCellOptions(cells, [...(fixedRows ? absentCells : []), ...(snapshot.data?.people || []).flatMap(p => [p.cell_name, ...(p.cells || [])]), ...report.absences.map(a => a.cell_name)]);
  // As mesmas peças nas duas telas: no computador ficam lado a lado; no celular, enviar vem primeiro.
  const saveButton = canWrite && <Button className="manual-save" aria-label="Salvar / atualizar relatório" onClick={save} disabled={saving || !canSave}><Save className="mr-2 size-4" />{saving ? 'Salvando…' : compact ? (canSave ? 'Salvar' : 'Salvo') : 'Salvar / atualizar relatório'}</Button>;
  const reloadButton = <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={reload} disabled={saving}><RefreshCw className="mr-2 size-4" />Recarregar salvo</Button>;
  const shareButton = <Button className="manual-share min-h-11 w-full sm:w-auto" onClick={share}><Share2 className="mr-2 size-4" />Compartilhar</Button>;
  const copyButton = <Button className="manual-copy min-h-11 w-full sm:w-auto" variant="outline" onClick={copy}><Copy className="mr-2 size-4" />Copiar mensagem</Button>;
  const downloadButton = <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={() => { const value = generate(); if (value) saveText(value,'Relatorio_Producao_' + date + '.txt'); }}><Download className="mr-2 size-4" />Baixar texto</Button>;
  const exportMenu = <ExportReportMenu getReport={() => createManualDailyReportExport(checkMessage(), { ...textOptions, generatedBy:user.name })} />;
  const tabs = <div className="manual-view-tabs" role="tablist" aria-label="Produção manual e prévia"><button type="button" role="tab" aria-selected={view === 'edit'} onClick={() => show('edit')}>{compact ? <><b aria-hidden="true">1</b>Preencher</> : 'Lançar produção'}</button><button type="button" role="tab" aria-selected={view === 'preview'} onClick={() => show('preview')}>{compact ? <><b aria-hidden="true">2</b>Conferir e enviar</> : 'Prévia e ações'}</button></div>;
  const shiftSupervisors = <div aria-label="Supervisores por turno" className="manual-shift-supervisors grid gap-2 sm:grid-cols-3">{REPORT_SHIFTS.map(shift => <div key={shift} className="rounded-lg border p-2 text-sm"><span className="block text-xs text-muted-foreground">{shift}</span><SupervisorPicker className={numericControl + ' pr-8'} ariaLabel={'Supervisor do ' + shift} options={supervisorNames} value={report.supervisors[shift] || ''} onChange={value => edit(old => ({ ...old, supervisors: { ...old.supervisors, [shift]: value } }))} placeholder="Responsável não informado" />{!revision && snapshot.data?.supervisor_default_dates?.[shift] && <span className="mt-1 block text-xs text-muted-foreground">Sugestão do relatório de {snapshot.data.supervisor_default_dates[shift].split('-').reverse().join('/')}</span>}</div>)}</div>;
  const supervisorNote = Object.keys(snapshot.data?.supervisor_defaults || {}).length > 0 && <p className="text-xs leading-relaxed text-muted-foreground">Para um novo dia, os supervisores são sugeridos pelos últimos lançamentos do mesmo turno neste setor. Confira o responsável antes de salvar. Os nomes de relatórios já salvos são preservados.</p>;
  const messageFormat = <><label className="block space-y-1 text-xs font-semibold">Formato da mensagem<select aria-label="Formato da mensagem" className={control} value={messageMode} onChange={event => { setMessageMode(event.target.value); setPreview(''); }}>{Object.entries(REPORT_MESSAGE_MODES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <p className="text-xs leading-relaxed text-muted-foreground">{messageMode === 'day' ? 'Consolida todos os turnos informados nesta data.' : messageMode === 'shift' ? `Gera somente ${report.shift}, sem alterar a produção salva dos outros turnos.` : messageMode === 'lots' ? (chosenLots.length ? `Só o andamento ${chosenLots.length === 1 ? 'do lote' : 'dos lotes'} ${chosenLots.map(item => item.code).join(', ')}, etapa por etapa, na posição de agora.` : 'Selecione o lote no cartão "Lotes em operação" para gerar este relatório.') : 'Digite uma nova mensagem para o turno selecionado. Esse texto é salvo no relatório; os indicadores continuam usando somente os campos numéricos de produção.'}</p>
      {messageMode === 'custom' && <label className="block space-y-1 text-xs font-semibold">Mensagem · {report.shift}<textarea aria-label={'Texto da mensagem · ' + report.shift} className={control + ' min-h-48'} maxLength={10000} disabled={!canWrite || saving} value={report.customMessages?.[report.shift] || ''} onChange={event => edit(old => ({ ...old, customMessages: { ...old.customMessages, [old.shift]: event.target.value } }))} /><span className="block text-right font-normal text-muted-foreground">{(report.customMessages?.[report.shift] || '').length.toLocaleString('pt-BR')} / 10.000 caracteres</span></label>}</>;
  const messageChoices = <>{chosenLots.length > 0 && !['custom', 'lots'].includes(messageMode) ? <>
      <label className="inline-flex items-center gap-2 px-2 text-xs" title="Vale para a mensagem gerada aqui. A automática segue os lotes selecionados no relatório salvo."><input type="checkbox" checked={lotInfo} onChange={e => { setLotInfo(e.target.checked); setPreview(''); }} />Metas e andamento {chosenLots.length === 1 ? 'do lote' : 'dos lotes'} {chosenLots.map(item => item.code).join(', ')}</label>
      {lotInfo && <label className="inline-flex items-center gap-2 px-2 text-xs"><input type="checkbox" checked={report.lotStages === true} disabled={!canWrite || saving} onChange={e => { const on = e.target.checked; edit(old => ({ ...old, lotStages: on })); }} />Detalhar por etapa produtiva</label>}
      {lotInfo && !goalsReady && <p role="status" className="px-2 text-xs text-amber-700 dark:text-amber-300">Metas indisponíveis agora: a mensagem leva só o andamento.</p>}
      </> : messageMode !== 'lots' && <label className="inline-flex items-center gap-2 px-2 text-xs"><input type="checkbox" checked={withGoals && messageMode !== 'custom'} disabled={messageMode === 'custom' || (!goalsReady && !withGoals)} onChange={e => { setWithGoals(e.target.checked); setPreview(''); }} />Incluir metas</label>}
      {stagesPending && <p role="status" className="px-2 text-xs text-muted-foreground">{stagesQuery.isError ? <>Não foi possível ler as etapas do lote. <button type="button" className="font-semibold underline" onClick={() => stagesQuery.refetch()}>Tentar de novo</button></> : 'Lendo as etapas do lote…'}</p>}
      {messageMode !== 'lots' && <label className="inline-flex items-center gap-2 px-2 text-xs" title="A mensagem mostra um total por célula e o total do setor, sem a lista de máquinas. Os lançamentos e o documento continuam por máquina."><input type="checkbox" checked={cellSummary && messageMode !== 'custom'} disabled={messageMode === 'custom'} onChange={e => { setCellSummary(e.target.checked); setPreview(''); }} />Resumir por célula e setor</label>}</>;
  const namedShifts = REPORT_SHIFTS.filter(shift => String(report.supervisors[shift] || '').trim()).length;
  const savedState = saving ? 'Salvando…' : saveError ? 'Não salvo: ' + saveError : dirty ? 'Rascunho · alterações não salvas' : revision ? 'Salvo · revisão ' + revision : 'Novo relatório';
  return <div ref={panelRef} className="manual-block2 min-w-0" data-view={view}>
    <header className="manual-block2-header">
      <span className="manual-page-icon"><ClipboardPenLine aria-hidden="true" /></span><div><p className="manual-eyebrow">Resumo Diário</p><Heading>{view === 'preview' ? (compact ? 'Mensagem pronta' : 'Prévia do relatório manual') : 'Relatório de produção manual'}</Heading></div>
      {view === 'preview' && !compact && <Button type="button" variant="outline" className="manual-back-to-edit" onClick={() => show('edit')}><ArrowLeft className="mr-2 size-4" aria-hidden="true" />Voltar e editar</Button>}
    </header>
    {compact && tabs}

    {previousDraft && <section aria-label="Rascunho anterior preservado" className="space-y-2 rounded-xl border border-amber-500/40 p-3 text-sm"><p>Há um rascunho anterior neste aparelho. Ele não substituiu os dados confirmados. Confira abaixo e transfira os campos que deseja corrigir.</p><details><summary className="cursor-pointer font-semibold">Conferir rascunho anterior</summary><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs">{buildManualReportText(previousDraft, { sectorName: scope.name })}</pre></details><Button variant="outline" size="sm" onClick={() => { try { localStorage.removeItem(draftKey + '/previous'); } catch { /* The in-memory copy can still be dismissed. */ } setPreviousDraft(null); }}>Descartar cópia do rascunho anterior</Button></section>}
    {conflictReport && <div role="alert" className="space-y-2 rounded-xl border border-amber-500/40 p-3 text-sm"><p>Há alterações simultâneas no mesmo campo. Seu rascunho foi preservado. Confira os valores salvos e ajuste o campo antes de salvar novamente. Recarregar salvo substitui seu rascunho pelos dados confirmados.</p><details><summary className="cursor-pointer font-semibold">Conferir relatório salvo</summary><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs">{buildManualReportText(conflictReport, { sectorName: scope.name })}</pre></details></div>}
    {snapshot.error && <p role="alert" className="text-sm text-destructive">{snapshot.error.message}</p>}
    {!canWrite && <p className="rounded-lg border p-3 text-sm">Consulta do relatório. Seu perfil não permite registrar produção manual.</p>}
    <fieldset hidden={view !== 'edit'} disabled={!canWrite || saving} className="manual-editor-fieldset space-y-5 disabled:opacity-80">
      <div className="manual-block2-filters">
        <label className="space-y-1 text-xs font-semibold">Data<span className="manual-block2-date"><Input className={numericControl} aria-label="Data do relatório manual" type="date" value={date} onChange={e => e.target.value && onDateChange(e.target.value)} /><span aria-hidden="true">{date.split('-').reverse().join('/')}</span></span></label>
        <label className="space-y-1 text-xs font-semibold">Turno<select aria-label="Turno do relatório manual" className={control} value={report.shift} onChange={e => { setSelected([]); edit(old => ({ ...old, shift: e.target.value })); }}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="space-y-1 text-xs font-semibold">Supervisor<SupervisorPicker className={numericControl + ' pr-8'} ariaLabel="Supervisor do relatório manual" listId="manual-supervisors" options={supervisorNames} value={report.supervisors[report.shift] || ''} onChange={value => edit(old => ({ ...old, supervisors: { ...old.supervisors, [old.shift]: value } }))} placeholder="Escolha ou digite o responsável" /></label>
        <label className="space-y-1 text-xs font-semibold">Seção de produção<select aria-label="Seção de produção do relatório" className={control} value={sectionFilter} onChange={event => setSectionFilter(event.target.value)}><option value="all">Todas as seções</option>{[...new Set(report.rows.map(row => row.section))].map(section => <option key={section}>{section}</option>)}</select></label>
      </div>
      {compact ? <details className="manual-supervisors-details"><summary><Users aria-hidden="true" /><span>Supervisores dos três turnos<small>{namedShifts} de {REPORT_SHIFTS.length} informados</small></span><ChevronDown aria-hidden="true" /></summary>{shiftSupervisors}{supervisorNote}</details> : <>{shiftSupervisors}{supervisorNote}</>}

      <div className="manual-editor-columns"><div className="manual-editor-primary">
      <section className="manual-production-table rounded-xl border border-border bg-card p-4"><header className="manual-card-heading"><BarChart3 aria-hidden="true" /><div><h3>Lançamento de produção por seção e máquina</h3><p>Informe a produção realizada por turno. Cada linha traz a sua unidade.</p></div><button type="button" onClick={openAddResource}><Plus aria-hidden="true" />Incluir outra célula ou máquina</button></header><div className="manual-report-table-wrap"><table className="manual-report-entry-table"><thead><tr><th>Seção / máquina</th><th>Unidade</th>{REPORT_SHIFTS.map(shift => <th key={shift}>{shift}</th>)}<th>Total do dia</th><th>Meta vigente</th><th>Atingimento</th></tr></thead><tbody>
      {machineSections.flatMap(group => [group.header, ...(group.open ? group.rows : []).map(row => { const cellName = cells.find(cell => cell.id === row.cell_id)?.name; const goal = summary?.byCell?.find(item => item.cell === cellName && item.metric_unit === row.unit); const informed = REPORT_SHIFTS.some(shift => row.values[shift] !== '' && row.values[shift] != null); const total = REPORT_SHIFTS.reduce((sum, shift) => sum + (Number(row.values[shift]) || 0), 0); const assignedRows = report.rows.filter(item => item.cell_id === row.cell_id && item.unit === row.unit && ['production', 'product'].includes(item.kind)); const machine = machineForReportRow(row, machines, cellName); const machineGoal = machine ? machineDayGoal(machineGoals.data, machine.id, normalizeProductionUnit(row.unit), date, REPORT_SHIFTS.filter(shift => shiftWindows[shift]?.active !== false || Number(row.values[shift]) > 0)) : null; const target = machineGoal ? machineGoal.target : assignedRows.length === 1 && row.kind === 'production' ? goal?.target : null; const attainment = target > 0 && informed ? total / target * 100 : null; return <tr key={row.key}><th scope="row"><span className="manual-row-title"><CellIcon cell={row.section} /><strong>{row.label}</strong></span>{rowLink(row, machine, cellName)}{rowOptions(row, machine, cellName, machineGoal && <small className="manual-row-capacity" aria-label={'Capacidade de ' + row.label}>Cap. nominal {fmt(machineGoal.nominal_capacity)} · real {fmt(machineGoal.capacity)}</small>)}</th><td data-label="Unidade">{REPORT_UNITS[row.unit]}</td>{REPORT_SHIFTS.map(shift => <td key={shift} data-label={shift} data-shift-cell="" data-current={shift === report.shift ? 'true' : undefined}><Input className={numericControl} id={shift === report.shift ? 'manual-' + row.key : undefined} aria-label={row.label + ' · ' + row.section + (shift === report.shift ? '' : ' · ' + shift)} type="number" min="0" max="999999999" step={row.unit === 'meters' ? '.01' : '1'} inputMode={row.unit === 'meters' ? 'decimal' : 'numeric'} placeholder="0" value={row.values[shift] ?? ''} onChange={e => updateRow(row.key, r => ({ ...r, values: { ...r.values, [shift]: e.target.value } }))} /></td>)}<td data-label="Total do dia" className="font-semibold tabular-nums">{REPORT_SHIFTS.some(shift => row.values[shift] !== '' && row.values[shift] != null) ? fmt(REPORT_SHIFTS.reduce((sum, shift) => sum + (Number(row.values[shift]) || 0), 0)) : '—'}</td><td data-label="Meta vigente">{fmt(target)}</td><td data-label="Atingimento"><span className="manual-attainment" data-met={attainment >= 100}><i><b style={{ width: Math.min(100, attainment || 0) + '%' }} /></i>{attainment == null ? '—' : fmt(attainment) + '%'}</span></td></tr>; })])}
      {!machineRows.length && <tr><td colSpan={REPORT_SHIFTS.length + 5} className="manual-empty-machines">{report.rows.length ? 'Nenhuma máquina nesta seção.' : <>Este setor ainda não tem célula ou máquina cadastrada. <Link to="/celulas-metas">Cadastrar em Células, máquinas e metas</Link></>}</td></tr>}
      </tbody></table></div></section>
      <details id="manual-add-resource" className="manual-support-details"><summary><Plus aria-hidden="true" />Incluir outra célula ou máquina</summary><div className="flex flex-wrap items-end gap-2"><label className="min-w-48 flex-1 text-xs font-semibold">Outra célula cadastrada<select aria-label="Outra célula para apontamento manual" className={control + ' mt-1'} value={extraCell} onChange={e => { setExtraCell(e.target.value); setExtraMachine(''); setExtraName(''); }}><option value="">Selecione a célula</option>{cells.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="min-w-48 flex-1 text-xs font-semibold">Máquina ou posto<select aria-label="Máquina para apontamento manual" className={control + ' mt-1'} value={extraMachine} onChange={e => setExtraMachine(e.target.value)}><option value="">Consolidado da célula</option>{machines.filter(m => sameCell(m.cell_name, cells.find(c => c.id === extraCell)?.name)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}{extraCell && <option value={NEW_MACHINE}>Outra máquina ou posto (digitar o nome)</option>}</select></label>{extraMachine === NEW_MACHINE && <label className="min-w-48 flex-1 text-xs font-semibold">Nome da máquina ou do posto<Input aria-label="Nome da nova máquina ou posto" className={numericControl + ' mt-1'} maxLength={80} value={extraName} onChange={e => setExtraName(e.target.value)} placeholder="Ex.: Furadeira 3" /><span className="mt-1 block font-normal text-muted-foreground">Depois de salvar o relatório, ela aparece em Células e máquinas para ser registrada.</span></label>}<Button variant="outline" type="button" disabled={!extraCell || report.rows.length >= 100} onClick={addResource}><Plus className="mr-2 size-4" />Adicionar linha</Button><Link to="/celulas-metas" className="p-2 text-xs font-semibold text-primary">Células, máquinas e metas</Link></div></details>
      <div className="manual-bottom-cards"><section className="manual-atr-card manual-block2-card"><header className="manual-card-heading"><ListChecks aria-hidden="true" /><div><h3>Lotes em operação</h3><p>Selecione o lote para levar as metas e o andamento dele na mensagem. Sem lote selecionado, o relatório vai no padrão.</p></div></header>{chosenLots.length > 0 && <div className="manual-lots-chosen">
        <p role="status"><Check aria-hidden="true" /><span>{chosenLots.length === 1 ? 'Lote ' : 'Lotes '}<strong>{chosenLots.map(item => item.code).join(', ')}</strong>{chosenLots.length === 1 ? ' selecionado: a mensagem leva as metas e o andamento dele.' : ' selecionados: a mensagem leva as metas e o andamento deles.'}</span></p>
        <label><input type="checkbox" checked={report.lotStages === true} disabled={!canWrite || saving} onChange={e => { const on = e.target.checked; edit(old => ({ ...old, lotStages: on })); }} />Detalhar por etapa produtiva</label>
        <span role="button" tabIndex={0} className="manual-lots-report" onClick={showLotReport} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showLotReport(); } }}><FileText aria-hidden="true" />Relatório por etapa</span>
      </div>}<div className="manual-report-table-wrap"><table className="manual-atr-table manual-lots-table" aria-label="Lotes em operação na data"><thead><tr><th className="manual-lots-pick"><span className="sr-only">Selecionar</span><Check aria-hidden="true" /></th><th>Lote</th><th>Situação</th><th>Andamento</th><th>Clientes</th><th>Entrada</th><th>Leitura no dia</th></tr></thead><tbody>{listedLots.map(lot => { const chosen = isProductionLot(report, lot), progress = lotProgress(lot); return <tr key={lot.batch_id || lot.code} data-chosen={chosen}><td data-label="Selecionar" className="manual-lots-pick"><label data-text="Levar para a mensagem"><input type="checkbox" aria-label={`Selecionar lote ${lot.code}`} checked={chosen} disabled={!canWrite || saving} onChange={e => { const on = e.target.checked; edit(old => toggleProductionLot(old, lot, on)); }} /></label></td><th scope="row" data-label="Lote">{lot.code}</th><td data-label="Situação">{LOT_STATUS_LABELS[lot.status] || LOT_STATUS_LABELS.in_progress}{lot.completed_on && ['completed', 'closed'].includes(lot.status) ? ` em ${dayLabel(lot.completed_on)}` : ''}</td><td data-label="Andamento">{progress ? <span className="manual-lot-progress"><strong>{quantity(progress.percent)}%</strong><span>{quantity(progress.completed)} produzidas de {quantity(progress.planned)}</span><span data-done={progress.remaining === 0}>{progress.remaining === 0 ? 'nada falta' : `faltam ${quantity(progress.remaining)}`}</span><i aria-hidden="true"><b style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }} /></i></span> : 'Sem peças planejadas'}</td><td data-label="Clientes">{lot.customer || (Number(lot.customers) > 0 ? `${lot.customers} ${Number(lot.customers) === 1 ? 'cliente' : 'clientes'}` : '—')}</td><td data-label="Entrada">{dayLabel(lot.started_on || lot.imported_on)}</td><td data-label="Leitura no dia">{lot.cells.join(', ') || '—'}</td></tr>; })}{!systemLots.length && <tr><td colSpan={7}>{lotsQuery.isLoading ? 'Consultando os lotes…' : lotsQuery.data?.unavailable ? 'Não foi possível consultar os lotes agora. O relatório pode ser preenchido e salvo normalmente.' : 'Nenhum lote aberto nesta data.'}</td></tr>}</tbody></table></div>{atrRows.length > 0 && <div className="manual-report-table-wrap"><p className="px-1 pb-1 text-xs font-semibold text-muted-foreground">Informados manualmente</p><table className="manual-atr-table" aria-label="Lotes informados no ATR"><thead><tr><th>Lote</th><th>Produto</th><th>Célula</th><th>Início</th><th>Término</th><th>Status</th></tr></thead><tbody>{atrRows.map((row,index) => <tr key={index}><th>{row[0]}</th>{[1,2,3,4,5].map(column=><td key={column}>{row[column] || '—'}</td>)}</tr>)}</tbody></table></div>}<details className="manual-evidence-pattern"><summary>Informar outros lotes (texto livre)</summary><label className="block text-xs font-semibold">Outros lotes<textarea aria-label="Lotes em operação no ATR" className={control + ' mt-1 min-h-28'} value={report.atrLots || ''} onChange={e => edit(old => ({ ...old, atrLots:e.target.value }))} maxLength={1000} placeholder="Informe os lotes em operação…" /><span className="block text-xs font-normal text-muted-foreground">Só para lote que não está no sistema. Uma linha por lote; se desejar, separe Lote | Produto | Célula | Início | Término | Status.</span></label></details>{(fixedRows || report.evidencePattern) && <details className="manual-evidence-pattern"><summary>Padrão da Linha Evidência</summary><Input aria-label="Padrão da Linha Evidência" className={numericControl} value={report.evidencePattern || ''} onChange={e => edit(old => ({ ...old, evidencePattern:e.target.value }))} maxLength={1000} /></details>}</section>
      <section className="manual-notes-card manual-block2-card"><header className="manual-card-heading"><MessageSquare aria-hidden="true" /><div><h3>Observações</h3></div></header><textarea aria-label="Observações do relatório manual" className={control} maxLength={4000} value={report.notes || ''} onChange={e => { const value = e.target.value; edit(old => withNotesOccurrence(old, value, cells)); }} placeholder="Digite observações sobre a produção do dia…" /><p className="manual-character-count">{(report.notes || '').length}/4.000</p><label className="manual-notes-occurrence block text-xs">Registrar como ocorrência em<select aria-label="Célula da ocorrência das observações" className={control} value={report.notesOccurrence?.cell || ''} onChange={e => { const cell = e.target.value; edit(old => ({ ...old, notesOccurrence: cell ? { id: old.notesOccurrence?.id || crypto.randomUUID(), cell } : old.notesOccurrence?.id ? { ...old.notesOccurrence, cell: '' } : undefined })); }}><option value="">Não registrar em Ocorrências</option>{cells.map(cell => <option key={cell.id} value={cell.name}>{cell.name}</option>)}</select><span className="text-muted-foreground">Ao salvar, o texto vira uma ocorrência do turno em Ocorrências. Salvar de novo atualiza a mesma ocorrência.</span></label></section></div>
      </div><aside className="manual-editor-secondary">
        {(sectionFilter === 'all' || sectionFilter === 'Embalagem') && (fixedRows || report.rows.some(row => row.section === 'Embalagem')) && <section className="manual-packaging-panel rounded-xl border border-border bg-card p-4">
          <header className="manual-card-heading"><Package aria-hidden="true" /><div><h3>Embalagem</h3><p>Registre a produção da embalagem por turno.</p></div></header>
          <div className="manual-report-table-wrap"><table className="manual-report-entry-table"><thead><tr><th>Indicador</th>{[...packagingShifts, 'total'].map(key => <th key={key}>{key === 'total' ? 'Total do dia' : key}</th>)}</tr></thead><tbody>{report.rows.filter(row => row.section === 'Embalagem').map(row => <tr key={row.key}><th scope="row"><span className="manual-packaging-title">{row.label}</span><span>{REPORT_UNITS[row.unit]}</span>{rowLink(row, machineForReportRow(row, machines, rowCell(row)), rowCell(row))}{rowOptions(row, machineForReportRow(row, machines, rowCell(row)), rowCell(row))}</th>{[...packagingShifts, 'total'].map(key => <td key={key} data-label={key === 'total' ? 'Total do dia' : key}><Input className={numericControl} aria-label={row.label + ' · ' + (key === 'total' ? 'Total' : key)} type="number" min="0" max="999999999" step="1" inputMode="numeric" placeholder="0" value={key === 'total' ? row.total ?? '' : row.values[key] ?? ''} onChange={e => updateRow(row.key, r => editPackaging(r, key, e.target.value))} /></td>)}</tr>)}</tbody></table></div>
          <details className="manual-evidence-pattern"><summary>Como os totais são calculados</summary><p>O total e um turno calculam o outro; os valores continuam editáveis. {fixedRows && 'Capas fechadas e Leo Mob mantêm suas unidades. '}Um total sem distribuição permanece no relatório até ser distribuído.</p></details>
          {!packagingCell && <p className="mt-2 text-xs text-muted-foreground">A célula Embalagem não está disponível neste setor. Os dados permanecem no relatório.</p>}
        </section>}
      <section className="manual-absence-card rounded-xl border border-border bg-card p-4">
        <header className="manual-card-heading"><Users aria-hidden="true" /><div><h3>Absenteísmo</h3><p>Registre ausências e justificativas.</p></div>{snapshot.data?.registered_absences && <Button type="button" size="sm" variant="outline" disabled={saving || snapshot.isFetching || snapshot.data.registered_absences.available === false} onClick={() => updateRegisteredAbsences(absenceCell)}>Atualizar ausências cadastradas</Button>}</header>
        {snapshot.data?.registered_absences?.available === false && <p role="status" className="text-xs text-muted-foreground">Ausências cadastradas não consultadas neste perfil. Os registros já salvos no relatório foram preservados.</p>}
        {snapshot.data?.registered_absences?.pending_count > 0 && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">{snapshot.data.registered_absences.pending_count} ocorrência(s) não entraram sozinhas: falta a jornada do dia ou a célula e o turno no cadastro da pessoa. <Link to="/ausencias">Conferir ausências</Link></p>}
        {registeredAbsenceChanges(report, snapshot.data?.registered_absences) > 0 && <p role="status" className="text-xs text-muted-foreground">A origem de uma ausência foi alterada. A revisão salva foi preservada; atualize as ausências para revisar este rascunho.</p>}
        {lateNames.length > 0 && <p role="status" className="manual-absence-late">{lateNames.length === 1 ? `A ausência de ${lateNames[0]} foi lançada depois do último salvamento e já está neste relatório.` : `${lateNames.length} ausências lançadas depois do último salvamento já estão neste relatório.`}{canWrite ? ' Salve para gravar.' : ''}</p>}
        <div className="manual-report-table-wrap"><table className="manual-absence-table" aria-label="Ausências registradas no relatório"><thead><tr><th>Colaborador</th><th>Célula</th><th>Tipo</th><th>Turno</th><th>Justificativa</th><th aria-label="Ações" /></tr></thead><tbody>{detailed.absences.map(absence=><tr key={absence.id}><th>{isRegisteredReportAbsence(absence) ? <Link to={'/ausencias?absence=' + encodeURIComponent(absence.source_refs[0].id)}>{absence.name}</Link> : <button type="button" aria-label={'Editar ausência de ' + absence.name} onClick={()=>setEditingAbsences(true)}>{absence.name}</button>}</th><td>{absence.cell_name || '—'}</td><td><AbsenceKind absence={absence} /></td><td>{absence.shift}{isRegisteredReportAbsence(absence) && SHIFT_BASIS[absence.shift_basis] && <small className="manual-absence-basis" title={SHIFT_BASIS[absence.shift_basis][1]}>{SHIFT_BASIS[absence.shift_basis][0]}</small>}</td><td>{isRegisteredReportAbsence(absence) ? 'Registro de ausência' : absence.reason || 'A preencher'}</td><td className="manual-absence-actions">{canWrite && <RowOptions label={'ausência de ' + absence.name}><button type="button" className="manual-row-remove" aria-label={(isRegisteredReportAbsence(absence) ? 'Retirar do relatório: ' : 'Excluir registro de ') + absence.name} onClick={()=>removeAbsence(absence)}><Trash2 aria-hidden="true" />{isRegisteredReportAbsence(absence) ? 'Retirar do relatório' : 'Excluir registro'}</button></RowOptions>}</td></tr>)}{!report.absences.length && <tr><td colSpan={6}>Nenhuma ausência registrada nesta data.</td></tr>}</tbody></table></div>
        <details className="manual-absence-add" open={!report.absences.length}><summary><Plus aria-hidden="true" />Adicionar ausência</summary>        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Filtrar colaboradores por célula ou área<select aria-label="Célula das ausências" className={control + ' mt-1'} value={manualReportCellOptionValue(absenceCell, cellNames)} onChange={e => { setSelected([]); setAbsenceCell(e.target.value); if (canWrite && snapshot.data?.registered_absences && snapshot.data.registered_absences.available !== false) void updateRegisteredAbsences(e.target.value); }}><option value="">Todas as células e áreas</option>{cellNames.map(name => <option key={name}>{name}</option>)}</select></label><label className="text-xs font-semibold">Buscar colaborador<Input className={numericControl} aria-label="Buscar colaborador para absenteísmo" placeholder="Digite nome ou matrícula" value={search} onChange={e => setSearch(e.target.value)} /></label></div>
        <div className="manual-people-options max-h-44 space-y-2 overflow-y-auto rounded-lg border p-3">{people.slice(0,12).map(person => { const id = manualReportPersonKey(person); return <label key={id} className="flex min-h-11 items-center gap-3 text-sm"><input aria-label={person.name} type="checkbox" className="size-5 shrink-0" checked={selected.includes(id)} onChange={e => setSelected(old => e.target.checked ? [...old,id] : old.filter(p => p !== id))} /><span>{person.name}{person.registration && <span className="ml-1 text-xs text-muted-foreground">· {person.registration}</span>}<span className="block text-xs text-muted-foreground">{person.cell_name || 'Célula não informada'} · {person.shift || 'Turno não informado'}</span></span></label>; })}{people.length > 12 && <p className="text-xs text-muted-foreground">Digite mais letras para encontrar a pessoa.</p>}{!people.length && <p className="text-xs text-muted-foreground">Nenhuma pessoa neste filtro. Confira a célula e o turno.</p>}</div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" type="button" disabled={!selectedPeople.length} onClick={() => addPeople(selectedPeople)}><Plus className="mr-2 size-4" />Adicionar selecionados ({selectedPeople.length})</Button>{search.trim() && <Button variant="outline" type="button" onClick={() => addPeople([{name:search.trim()}])}>Adicionar nome digitado</Button>}</div>
</details>
        <details className="manual-absence-edit" open={editingAbsences} onToggle={event=>setEditingAbsences(event.currentTarget.open)}><summary>Editar vínculos, justificativas e afastamentos</summary>
        <div className="manual-absence-records">{report.absences.filter(absence => !isRegisteredReportAbsence(absence)).map(absence => <fieldset key={absence.id} aria-label={'Ausência de ' + absence.name} className="manual-absence-record min-w-0 space-y-3 rounded-xl border bg-background p-3" data-type={absence.type}>
          <div className="flex items-start justify-between gap-2"><p className="font-semibold">{absence.name}</p><button type="button" className="min-w-11 shrink-0 rounded-lg p-2" aria-label={'Remover ausência de ' + absence.name} onClick={() => removeAbsence(absence)}><Trash2 className="size-4 text-muted-foreground" /><span className="text-xs">Remover</span></button></div>
          {!absence.employee_id && !absence.operator_id && <label className="manual-absence-link block text-xs">Confirmar colaborador do cadastro<select aria-label={'Confirmar vínculo de ' + absence.name} className={control} value="" onChange={e => { const person = (snapshot.data?.people || []).find(item => manualReportPersonKey(item) === e.target.value); if (person) editAbsence(absence.id, { employee_id: person.employee_id || null, operator_id: person.operator_id || null, name: person.name }); }}><option value="">Selecione a pessoa correta</option>{filterManualReportPeople(snapshot.data?.people || [], { shift: absence.shift }).map(person => <option key={manualReportPersonKey(person)} value={manualReportPersonKey(person)}>{person.name}{person.registration ? ' · ' + person.registration : ''}</option>)}</select></label>}
          <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Célula<select aria-label={'Célula de ' + absence.name} className={control} value={manualReportCellOptionValue(absence.cell_name, cellNames)} onChange={e => editAbsence(absence.id,{cell_name:e.target.value})}><option value="">Selecione a célula ou área</option>{cellNames.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs">Turno<select aria-label={'Turno de ' + absence.name} className={control} value={absence.shift} onChange={e => editAbsence(absence.id,{shift:e.target.value})}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label></div>
          <label className="manual-absence-type block text-xs">Tipo<select aria-label={'Tipo de ausência de ' + absence.name} className={control} value={absence.type} onChange={e => editAbsence(absence.id,{type:e.target.value})}>{Object.entries(ABSENCE_TYPES).filter(([type]) => type !== 'ausencia').map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {absence.type === 'parcial' && <label className="block text-xs">Horas de falta parcial<Input className={numericControl} aria-label={'Horas de falta parcial de ' + absence.name} type="number" min=".01" max="24" step=".25" value={absence.hours || ''} onChange={e => editAbsence(absence.id,{hours:e.target.value})} /></label>}
          <label className="manual-absence-reason block text-xs">Justificativa individual<textarea aria-label={'Justificativa de ' + absence.name} className={control + ' mt-1 min-h-20'} maxLength={2000} value={absence.reason} onChange={e => editAbsence(absence.id,{reason:e.target.value})} placeholder="Justifique esta ocorrência" /></label>
          {absence.type === 'afastamento' && <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Início<Input className={numericControl} aria-label={'Início do afastamento de ' + absence.name} type="date" value={absence.started_on || date} onChange={e => editAbsence(absence.id,{started_on:e.target.value})} /></label><label className="text-xs">Retorno confirmado<Input className={numericControl} aria-label={'Retorno de ' + absence.name} type="date" min={absence.started_on || date} value={absence.ended_on || ''} onChange={e => editAbsence(absence.id,{ended_on:e.target.value || null})} /></label>{!absence.ended_on && <Button type="button" variant="outline" size="sm" onClick={() => editAbsence(absence.id,{ended_on:date})}>Encerrar afastamento nesta data</Button>}</div>}
        </fieldset>)}</div></details>
      </section>
    <section aria-label="Produção manual e metas vigentes" className="manual-goals-card manual-block2-card"><header className="manual-card-heading"><Target aria-hidden="true" /><div><h3>Metas vigentes do período</h3></div></header><div className="manual-report-table-wrap"><table><thead><tr><th>Seção</th><th>Meta</th><th>Unidade</th></tr></thead><tbody>{(summary?.byCell || []).filter(goal => goal.target != null).map(goal => <tr key={goal.cell + goal.metric_unit}><th><button type="button" aria-label={'Editar produção manual de ' + goal.cell + ' · ' + (goal.shift || report.shift)} onClick={() => editGoal({ ...goal, shift: report.shift })}>{goal.cell}</button></th><td>{fmt(goal.target)}</td><td>{REPORT_UNITS[goal.metric_unit]}</td></tr>)}</tbody></table>{!goalsReady && <p className="text-xs text-muted-foreground">Metas indisponíveis. Atualize o período para conferir.</p>}{goalsReady && !(summary?.byCell || []).some(goal => goal.target != null) && <p className="text-xs text-muted-foreground">Nenhuma meta cadastrada para as unidades deste período.</p>}</div></section>
      </aside></div>
    </fieldset>
    <div hidden={view !== 'edit'} className="manual-editor-footer">{saveButton}{!compact && <details className="manual-reload-details"><summary>Mais ações</summary>{reloadButton}</details>}<Button className="manual-generate-main" onClick={generate}><FileText className="mr-2 size-4" />Gerar relatório</Button></div>
    {!(compact && view === 'preview') && <span role="status" className="manual-save-state" data-error={saveError && !saving ? 'true' : undefined}>{savedState}</span>}
      {!(compact && view === 'preview') && <details className="manual-support-details"><summary>Importação, responsáveis e orientações</summary>{!compact && tabs}{compact && <div className="manual-support-reload">{reloadButton}</div>}
      <p className="text-xs text-muted-foreground">Informe somente a produção que ainda não foi apontada na coleta. Salvar novamente corrige este relatório, sem gerar leituras de peças.</p>
      {canWrite && <ManualProductionImport report={report} sectorName={scope.name} active={active} disabled={saving} onResolvePeople={prepareManualProductionImportPeople} onApply={next => { edit(next); toast.success('Produção preenchida. Confira e salve o relatório.'); }} />}
      </details>}
    {compact ? <div hidden={view !== 'preview'} className="manual-send">
      <section aria-label="Enviar a mensagem" className="manual-send-card">
        <p className="manual-send-state" data-saved={!dirty && revision ? 'true' : 'false'} role="status">{saveError && !saving ? 'Não salvo: ' + saveError : !dirty && revision ? <><Check aria-hidden="true" />Relatório salvo. É só enviar.</> : canWrite ? 'Ainda não salvo: salve para a produção entrar no sistema.' : 'Prévia da mensagem.'}</p>
        {canSave && saveButton}
        {shareButton}{copyButton}
      </section>
      {previewProblem && !preview && <p role="status" className="manual-send-problem">{previewProblem}{stagesQuery.isError && stagesPending && <button type="button" onClick={() => stagesQuery.refetch()}>Tentar de novo</button>}</p>}
      <section aria-label="Prévia do relatório manual" className="manual-send-message"><h3><MessageSquare aria-hidden="true" />O que vai ser enviado</h3><pre>{preview}</pre></section>
      <details className="manual-send-more" open={messageMode === 'custom' || undefined}><summary><SlidersHorizontal aria-hidden="true" /><span>Mudar a mensagem<small>{REPORT_MESSAGE_MODES[messageMode]}</small></span><ChevronDown aria-hidden="true" /></summary><div className="manual-send-options">{messageFormat}{messageChoices}</div></details>
      <details className="manual-send-more"><summary><Download aria-hidden="true" /><span>Baixar em PDF, Excel ou texto</span><ChevronDown aria-hidden="true" /></summary><div className="manual-send-options">{exportMenu}{downloadButton}</div></details>
      {messageMode !== 'custom' && preview && <details className="manual-send-more"><summary><FileText aria-hidden="true" /><span>Ver o documento completo</span><ChevronDown aria-hidden="true" /></summary><ManualReportDocument report={messageReport} options={{ ...textOptions, generatedBy: user.name }} /></details>}
      <div className="manual-send-footer"><Button type="button" variant="outline" onClick={() => show('edit')}><ArrowLeft className="mr-2 size-4" aria-hidden="true" />Voltar e editar</Button></div>
    </div> : <div hidden={view !== 'preview'} className="manual-preview-layout"><aside className="manual-preview-controls"><div className="manual-message-actions">
      {shareButton}{copyButton}{saveButton}{reloadButton}
      <Button className="manual-generate min-h-11 w-full sm:w-auto" variant="outline" onClick={generate}><FileText className="mr-2 size-4" />Gerar relatório</Button>
      {messageChoices}
      {exportMenu}{downloadButton}
    </div><section aria-label="Opções da mensagem" className="space-y-3 rounded-xl border p-3">{messageFormat}</section>
    </aside><div className="manual-preview-document">{preview ? <section aria-label="Prévia do relatório manual" className="rounded-xl border bg-background p-4"><p className="mb-3 text-xs font-semibold">{dirty || !revision ? 'Prévia com alterações ainda não salvas' : 'Relatório confirmado no banco'}</p>{messageMode !== 'custom' && <ManualReportDocument report={messageReport} options={{ ...textOptions, generatedBy: user.name }} />}<details open={messageMode === 'custom'}><summary className="cursor-pointer py-2 text-xs font-semibold">Mensagem pronta para copiar</summary><pre className="select-text whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{preview}</pre></details></section> : <section className="manual-preview-empty"><FileText className="size-8" /><h3>Prévia do relatório</h3><p role="status">{previewProblem || 'Escolha o formato e use Gerar relatório para revisar a mensagem com os dados atuais.'}</p></section>}</div></div>}
  </div>;
}
