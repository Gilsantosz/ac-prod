import '@/components/reports/referenceReports.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Plus, Trash2, Copy, Share2, FileText, Users, ClipboardPenLine, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { manualReportCommand, reportRequestId } from '@/lib/manualDailyReportService';
import { registerManualProductionImport, prepareManualProductionImportPeople } from '@/lib/manualProductionImportService';
import { ABSENCE_TYPES, REPORT_SHIFTS, REPORT_UNITS, REPORT_MESSAGE_MODES, hydrateDailyReport, editPackaging, validateDailyReport, reportProductionRows, buildManualReportText } from '@/lib/manualDailyReport';
import { analyzeGoalProgress, summaryFromGoalProgress } from '@/lib/goalProgress';
import { getProductionUnitForCell } from '@/lib/productionUnitRules';
import { createManualDailyReportExport } from '@/lib/manualDailyReportExport';
import { mergeDailyReport, mergeDailyReportSnapshot } from '@/lib/manualDailyReportMerge';
import { filterManualReportPeople, manualReportPersonKey, sameManualReportPerson, manualReportCellOptions, manualReportCellOptionValue } from '@/lib/manualReportPeople';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import ManualProductionImport from './ManualProductionImport';
import ManualReportDocument from './ManualReportDocument';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const control = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground sm:min-h-9 sm:text-sm';
const numericControl = 'min-h-11 text-base sm:min-h-9 sm:text-sm';
const empty = [];
function persistDraft(key, draft) { try { localStorage.setItem(key, JSON.stringify(draft)); } catch { /* Editing remains available when storage is full. */ } }
const absentCells = ['Seccionadora','Coladeira','Embalagem','ATR','Usinagem','Marcenaria','Movimentação'];
const fmt = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
function storedDraft(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function saveText(text, name) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ManualDailyReportPanel({ date, onDateChange, goalContext, goalsReady, onSaved, active = true }) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const draftKey = 'manual-daily-report-v1/' + user.id + '/' + scope.id + '/' + date;
  const [report, setReport] = useState(null);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState('');
  const [view, setView] = useState('edit');
  const [conflictReport, setConflictReport] = useState(null);
  const [previousDraft, setPreviousDraft] = useState(null);
  const [withGoals, setWithGoals] = useState(false);
  const [messageMode, setMessageMode] = useState(() => {
    const mode = storedDraft(draftKey + '/message-format')?.mode;
    return Object.hasOwn(REPORT_MESSAGE_MODES, mode) ? mode : 'day';
  });
  const [sectionFilter, setSectionFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]);
  const [absenceCell, setAbsenceCell] = useState('Embalagem');
  const [extraCell, setExtraCell] = useState('');
  const [extraMachine, setExtraMachine] = useState('');
  const pending = useRef(null);
  const initialized = useRef(false);
  const baseReport = useRef(null);
  const latestDraft = useRef(null);
  const savingLock = useRef(false);
  const importPending = useRef(null);
  const snapshot = useQuery({ queryKey: ['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, date],
    queryFn: ({ signal }) => manualReportCommand({ date, signal }), enabled: active, retry: false, staleTime: 15000, refetchOnWindowFocus: false });
  const cells = snapshot.data?.cells || empty;
  const machines = snapshot.data?.machines || empty;
  const canWrite = snapshot.data?.can_write === true;
  useEffect(() => {
    if (!snapshot.data || initialized.current) return;
    const data = snapshot.data;
    let next = hydrateDailyReport(date, data);
    baseReport.current = next;
    const draft = storedDraft(draftKey);
    if (draft?.report?.date === date && Object.hasOwn(REPORT_MESSAGE_MODES, draft.messageMode)) setMessageMode(draft.messageMode);
    const previous = storedDraft(draftKey + '/previous');
    if (previous?.report?.date === date) setPreviousDraft(previous.report);
    if (draft?.revision === data.revision && draft.report?.date === date) {
      next = draft.report; pending.current = draft.pending || null; setDirty(true);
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
  const textOptions = { cells, sectorName: scope.name, goals, withGoals: withGoals && messageMode !== 'custom', messageMode, shift: report?.shift };
  const checkedText = () => { validateDailyReport(report); if (messageMode !== 'custom' && withGoals && !goalsReady) throw new Error('As metas estão indisponíveis. Atualize os dados ou gere sem metas.'); return buildManualReportText(report, textOptions); };
  const generate = () => { try { const value = checkedText(); setPreview(value); setView('preview'); return value; } catch (error) { toast.error(error.message); return null; } };
  const copy = async () => { const value = generate(); if (value == null) return; try { await navigator.clipboard.writeText(value); toast.success('Relatório copiado.'); } catch { toast.info('Selecione o texto do relatório e copie com Ctrl+C.'); } };
  const share = async () => {
    const value = generate(); if (value == null) return;
    try { if (navigator.share) await navigator.share({ title: 'Relatório de Produção', text: value }); else await navigator.clipboard.writeText(value); }
    catch (error) { if (error.name !== 'AbortError') toast.error('Use Copiar relatório para compartilhar a mensagem.'); }
  };
  const registerImport = async (analysis, { signal } = {}) => {
    if (savingLock.current || !canWrite) throw new Error('Aguarde o salvamento em andamento.');
    const targetDate = analysis.date || date;
    const targetKey = 'manual-daily-report-v1/' + user.id + '/' + scope.id + '/' + targetDate;
    const signature = JSON.stringify({ analysis, report, revision });
    if (importPending.current?.signature !== signature) importPending.current = { signature };
    savingLock.current = true; setImporting(true);
    try {
      const data = await registerManualProductionImport({ analysis, current: { report, revision, baseReport: baseReport.current }, draft: storedDraft(targetKey), pending: importPending.current, signal });
      if (!data.importSummary.registered) {
        importPending.current = null;
        toast.info('Os turnos reconhecidos já estão registrados nesta data. Nenhuma quantidade foi adicionada.');
        return data;
      }
      client.setQueryData(['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, targetDate], data);
      try { localStorage.removeItem(targetKey); } catch { /* The confirmed result is authoritative. */ }
      importPending.current = null;
      if (targetDate === date) {
        setReport(data.report); setRevision(data.revision); baseReport.current = data.report;
        setDirty(false); latestDraft.current = null; pending.current = null; setPreview(''); setConflictReport(null);
      }
      void Promise.all(['production', 'daily-summary-year-bounds', 'people-workspace', 'people-dashboard-sources'].map(key => client.invalidateQueries({ queryKey: [key] }))).catch(() => {});
      onSaved?.();
      toast.success('Produção registrada em ' + targetDate.split('-').reverse().join('/') + '.' + (data.importSummary.skipped ? ' Dados já lançados foram preservados.' : ''));
      if (targetDate !== date) onDateChange(targetDate);
      return data;
    } finally { savingLock.current = false; setImporting(false); }
  };
  const save = async () => {
    if (savingLock.current || !canWrite) return;
    try {
      validateDailyReport(report);
      const serialized = JSON.stringify(report);
      if (pending.current?.serialized !== serialized || pending.current?.revision !== revision) pending.current = { serialized, revision, requestId: reportRequestId() };
      try { localStorage.setItem(draftKey, JSON.stringify({ revision, report, messageMode, pending: pending.current, baseReport: baseReport.current })); } catch { /* The request ID remains stable in memory. */ }
      savingLock.current = true; setSaving(true);
      let data;
      try {
        data = await manualReportCommand({ date, report, expectedRevision: revision, requestId: pending.current.requestId });
      } catch (error) {
        if (error.code !== 'MANUAL_REPORT_STALE') throw error;
        const latest = await manualReportCommand({ date });
        let merged;
        try { merged = mergeDailyReportSnapshot(baseReport.current, report, latest); }
        catch (conflict) { setConflictReport(hydrateDailyReport(date, latest)); throw conflict; }
        baseReport.current = hydrateDailyReport(date, latest);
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
    } catch (error) { toast.error(error.message || 'Não foi possível salvar. O rascunho foi mantido para tentar novamente.'); }
    finally { savingLock.current = false; setSaving(false); }
  };
  const reload = async () => {
    try {
      const result = await snapshot.refetch({ throwOnError: true });
      const data = result.data;
      const next = hydrateDailyReport(date, data);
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
    setSelected([]); setSearch('');
  };
  const removeAbsence = absence => edit(old => ({ ...old,
    absences: old.absences.filter(a => a.id !== absence.id),
    ...(absence.revision ? { removed_absences: [...(old.removed_absences || []).filter(a => a.id !== absence.id), { id: absence.id, revision: absence.revision }] } : {}),
  }));
  const editAbsence = (id, update) => edit(old => ({ ...old, absences: old.absences.map(a => a.id === id ? { ...a, ...update } : a) }));
  const addResource = () => {
    if (report.rows.length >= 100) { toast.info('O relatório permite até 100 linhas por data.'); return; }
    const cell = cells.find(c => c.id === extraCell);
    const machine = machines.find(m => m.id === extraMachine && m.cell_name === cell?.name);
    if (cell) edit(old => ({ ...old, rows: [...old.rows, { key:'custom-' + reportRequestId(), label:machine?.name || cell.name, section:cell.name, cell_id:cell.id, machine_id:machine?.id || null, unit:machine?.metric_unit || getProductionUnitForCell(cell.name), kind:'production',values:{},total:'' }] }));
  };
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
  const packagingShifts = REPORT_SHIFTS.slice(0, report.shift === REPORT_SHIFTS[2] || report.rows.some(r => r.section === 'Embalagem' && r.values[REPORT_SHIFTS[2]] != null && r.values[REPORT_SHIFTS[2]] !== '') ? 3 : 2);
  const cellNames = manualReportCellOptions(cells, [...absentCells, ...(snapshot.data?.people || []).flatMap(p => [p.cell_name, ...(p.cells || [])]), ...report.absences.map(a => a.cell_name)]);
  return <div className="min-w-0 space-y-5 p-4 [&_button]:min-h-11 sm:p-5 sm:[&_button]:min-h-9">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-lg font-bold"><ClipboardPenLine className="size-5 text-primary" />{view === 'preview' ? 'Prévia do relatório manual' : 'Relatório de produção manual'}</h2><p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">Informe somente a produção que ainda não foi apontada na coleta. Salvar novamente corrige este relatório. Os lançamentos manuais somam ao Resumo Diário, sem gerar leituras de peças.</p></div>
      <span role="status" className="text-xs font-semibold">{importing ? 'Registrando produção da imagem…' : saving ? 'Salvando…' : dirty ? 'Rascunho neste aparelho · alterações não salvas' : revision ? 'Salvo no banco · revisão ' + revision : 'Novo relatório'}</span>
    </div>
    <div className="manual-view-tabs" role="tablist" aria-label="Produção manual e prévia"><button type="button" role="tab" aria-selected={view === 'edit'} onClick={() => setView('edit')}>Lançar produção</button><button type="button" role="tab" aria-selected={view === 'preview'} onClick={() => setView('preview')}>Prévia e ações</button></div>
    {previousDraft && <section aria-label="Rascunho anterior preservado" className="space-y-2 rounded-xl border border-amber-500/40 p-3 text-sm"><p>Há um rascunho anterior neste aparelho. Ele não substituiu os dados confirmados. Confira abaixo e transfira os campos que deseja corrigir.</p><details><summary className="cursor-pointer font-semibold">Conferir rascunho anterior</summary><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs">{buildManualReportText(previousDraft, { sectorName: scope.name })}</pre></details><Button variant="outline" size="sm" onClick={() => { try { localStorage.removeItem(draftKey + '/previous'); } catch { /* The in-memory copy can still be dismissed. */ } setPreviousDraft(null); }}>Descartar cópia do rascunho anterior</Button></section>}
    {conflictReport && <div role="alert" className="space-y-2 rounded-xl border border-amber-500/40 p-3 text-sm"><p>Há alterações simultâneas no mesmo campo. Seu rascunho foi preservado. Confira os valores salvos e ajuste o campo antes de salvar novamente. Recarregar salvo substitui seu rascunho pelos dados confirmados.</p><details><summary className="cursor-pointer font-semibold">Conferir relatório salvo</summary><pre className="mt-2 whitespace-pre-wrap break-words font-sans text-xs">{buildManualReportText(conflictReport, { sectorName: scope.name })}</pre></details></div>}
    {snapshot.error && <p role="alert" className="text-sm text-destructive">{snapshot.error.message}</p>}
    {!canWrite && <p className="rounded-lg border p-3 text-sm">Consulta do relatório. Seu perfil não permite registrar produção manual.</p>}
    <fieldset hidden={view !== 'edit'} disabled={!canWrite || saving || importing} className="manual-editor-fieldset space-y-5 disabled:opacity-80">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs font-semibold">Data<Input className={numericControl} aria-label="Data do relatório manual" type="date" value={date} onChange={e => e.target.value && onDateChange(e.target.value)} /></label>
        <label className="space-y-1 text-xs font-semibold">Turno<select aria-label="Turno do relatório manual" className={control} value={report.shift} onChange={e => { setSelected([]); edit(old => ({ ...old, shift: e.target.value })); }}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="space-y-1 text-xs font-semibold">Supervisor<Input className={numericControl} aria-label="Supervisor do relatório manual" list="manual-supervisors" value={report.supervisors[report.shift] || ''} onChange={e => edit(old => ({ ...old, supervisors: { ...old.supervisors, [old.shift]: e.target.value } }))} placeholder="Confirme o responsável deste turno" maxLength={120} /><datalist id="manual-supervisors">{supervisorNames.map(name => <option key={name}>{name}</option>)}</datalist></label>
      </div>
      {Object.keys(snapshot.data?.supervisor_defaults || {}).length > 0 && <p className="text-xs leading-relaxed text-muted-foreground">Para um novo dia, os supervisores são sugeridos pelos últimos lançamentos do mesmo turno neste setor. Confira o responsável antes de salvar. Os nomes de relatórios já salvos são preservados.</p>}
      <div aria-label="Supervisores por turno" className="grid gap-2 sm:grid-cols-3">{REPORT_SHIFTS.map(shift => <div key={shift} className="rounded-lg border p-3 text-sm"><span className="block text-xs text-muted-foreground">{shift}</span><span className="font-semibold">{report.supervisors[shift] || 'Responsável não informado'}</span>{!revision && snapshot.data?.supervisor_default_dates?.[shift] && <span className="mt-1 block text-xs text-muted-foreground">Sugestão do relatório de {snapshot.data.supervisor_default_dates[shift].split('-').reverse().join('/')}</span>}</div>)}</div>
      {canWrite && <ManualProductionImport report={report} sectorName={scope.name} active={active} disabled={saving} onResolvePeople={prepareManualProductionImportPeople} onRegister={registerImport} onApply={next => { edit(next); toast.success('Produção preenchida. Confira e salve o relatório.'); }} />}
      <label className="block space-y-1 text-xs font-semibold">Preencher produção de<select aria-label="Seção de produção do relatório" className={control} value={sectionFilter} onChange={event => setSectionFilter(event.target.value)}><option value="all">Todas as seções</option>{[...new Set(report.rows.map(row => row.section))].map(section => <option key={section}>{section}</option>)}</select><span className="block font-normal text-muted-foreground">Escolha uma seção para preencher no celular. O relatório conserva os dados das demais seções e turnos.</span></label>
      <div className="manual-editor-columns"><div className="manual-editor-primary">
      <section className="manual-production-table rounded-xl border border-border bg-card p-4"><header className="mb-3"><h3 className="font-bold">Lançamento de produção por seção e máquina</h3><p className="mt-1 text-xs text-muted-foreground">Unidades físicas preservadas. Confira os três turnos antes de salvar.</p></header><div className="manual-report-table-wrap"><table className="manual-report-entry-table"><thead><tr><th>Seção / máquina</th><th>Unidade</th>{REPORT_SHIFTS.map(shift => <th key={shift}>{shift}</th>)}<th>Total informado</th></tr></thead><tbody>
      {report.rows.filter(row => row.section !== 'Embalagem' && (sectionFilter === 'all' || row.section === sectionFilter)).map(row => <tr key={row.key}><th scope="row"><strong>{row.label}</strong><span>{row.section}</span>{row.kind === 'production' && <select aria-label={'Célula de ' + row.label + ' · ' + row.section} className="manual-row-cell" value={row.cell_id} onChange={e => updateRow(row.key, r => ({ ...r, cell_id: e.target.value }))}><option value="">Somente no relatório</option>{cells.filter(c => getProductionUnitForCell(c.name) === row.unit).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}{row.key.startsWith('custom-') && <button type="button" className="p-1" aria-label={'Remover ' + row.label} onClick={() => edit(old => ({ ...old, rows: old.rows.filter(r => r.key !== row.key) }))}><Trash2 className="size-4" /></button>}</th><td>{REPORT_UNITS[row.unit]}</td>{REPORT_SHIFTS.map(shift => <td key={shift}><Input className={numericControl} id={shift === report.shift ? 'manual-' + row.key : undefined} aria-label={row.label + ' · ' + row.section + (shift === report.shift ? '' : ' · ' + shift)} type="number" min="0" max="999999999" step={row.unit === 'meters' ? '.01' : '1'} inputMode={row.unit === 'meters' ? 'decimal' : 'numeric'} placeholder="0" value={row.values[shift] ?? ''} onChange={e => updateRow(row.key, r => ({ ...r, values: { ...r.values, [shift]: e.target.value } }))} /></td>)}<td className="font-semibold tabular-nums">{REPORT_SHIFTS.some(shift => row.values[shift] !== '' && row.values[shift] != null) ? fmt(REPORT_SHIFTS.reduce((sum, shift) => sum + (Number(row.values[shift]) || 0), 0)) : '—'}</td></tr>)}
      </tbody></table></div></section>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border p-3"><label className="min-w-48 flex-1 text-xs font-semibold">Outra célula cadastrada<select aria-label="Outra célula para apontamento manual" className={control + ' mt-1'} value={extraCell} onChange={e => { setExtraCell(e.target.value); setExtraMachine(''); }}><option value="">Selecione a célula</option>{cells.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="min-w-48 flex-1 text-xs font-semibold">Máquina cadastrada<select aria-label="Máquina para apontamento manual" className={control + ' mt-1'} value={extraMachine} onChange={e => setExtraMachine(e.target.value)}><option value="">Consolidado da célula</option>{machines.filter(m => m.cell_name === cells.find(c => c.id === extraCell)?.name).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label><Button variant="outline" type="button" disabled={!extraCell || report.rows.length >= 100} onClick={addResource}><Plus className="mr-2 size-4" />Adicionar linha</Button><Link to="/celulas-metas" className="p-2 text-xs font-semibold text-primary">Células, máquinas e metas</Link></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">🟣 Linha Evidência · Padrão<Input className={numericControl} aria-label="Padrão da Linha Evidência" value={report.evidencePattern || ''} onChange={e => edit(old => ({ ...old, evidencePattern:e.target.value }))} maxLength={1000} /></label><label className="text-xs font-semibold">📋 ATR · Lotes em operação<Input className={numericControl} aria-label="Lotes em operação no ATR" value={report.atrLots || ''} onChange={e => edit(old => ({ ...old, atrLots:e.target.value }))} maxLength={1000} /></label></div>
      <label className="block text-xs font-semibold">📝 Observações<textarea aria-label="Observações do relatório manual" className={control + ' mt-1 min-h-20'} maxLength={4000} value={report.notes || ''} onChange={e => edit(old => ({ ...old, notes:e.target.value }))} /></label>
      </div><aside className="manual-editor-secondary">
        {(sectionFilter === 'all' || sectionFilter === 'Embalagem') && <section className="manual-packaging-panel rounded-xl border border-border bg-card p-4">
          <h3 className="mb-2 font-bold">Embalagem</h3><p className="mb-3 text-xs text-muted-foreground">Produção por turno e total do dia. Total e um turno calculam o outro; os valores continuam editáveis.</p>
          <div className="manual-report-table-wrap"><table className="manual-report-entry-table"><thead><tr><th>Indicador</th>{[...packagingShifts, 'total'].map(key => <th key={key}>{key === 'total' ? 'Total do dia' : key}</th>)}</tr></thead><tbody>{report.rows.filter(row => row.section === 'Embalagem').map(row => <tr key={row.key}><th scope="row">{row.label}<span>{REPORT_UNITS[row.unit]}</span></th>{[...packagingShifts, 'total'].map(key => <td key={key}><Input className={numericControl} aria-label={row.label + ' · ' + (key === 'total' ? 'Total' : key)} type="number" min="0" max="999999999" step="1" inputMode="numeric" placeholder="0" value={key === 'total' ? row.total ?? '' : row.values[key] ?? ''} onChange={e => updateRow(row.key, r => editPackaging(r, key, e.target.value))} /></td>)}</tr>)}</tbody></table></div>
          <p className="mt-2 text-xs text-muted-foreground">Capas fechadas e Leo Mob são produtos; metas são opcionais. Um total sem distribuição permanece no relatório até ser distribuído.</p>
          {!cells.some(c => c.name === 'Embalagem') && <p className="mt-2 text-xs text-muted-foreground">A célula Embalagem não está disponível neste setor. Os dados permanecem no relatório.</p>}
        </section>}
      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 font-bold"><Users className="size-5 text-primary" />Absenteísmo · {report.absences.length} pessoa(s)</h3>
        <p className="text-xs text-muted-foreground">Selecione quantas pessoas precisar. A lista respeita a célula e o turno do relatório. Cada pessoa tem sua própria justificativa. Afastamentos continuam nas próximas datas até informar o retorno.</p>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Filtrar colaboradores por célula ou área<select aria-label="Célula das ausências" className={control + ' mt-1'} value={manualReportCellOptionValue(absenceCell, cellNames)} onChange={e => { setSelected([]); setAbsenceCell(e.target.value); }}><option value="">Todas as células e áreas</option>{cellNames.map(name => <option key={name}>{name}</option>)}</select></label><label className="text-xs font-semibold">Buscar colaborador<Input className={numericControl} aria-label="Buscar colaborador para absenteísmo" placeholder="Digite nome ou matrícula" value={search} onChange={e => setSearch(e.target.value)} /></label></div>
        <div className="max-h-44 space-y-2 overflow-y-auto rounded-lg border p-3">{people.slice(0,12).map(person => { const id = manualReportPersonKey(person); return <label key={id} className="flex min-h-11 items-center gap-3 text-sm"><input aria-label={person.name} type="checkbox" className="size-5 shrink-0" checked={selected.includes(id)} onChange={e => setSelected(old => e.target.checked ? [...old,id] : old.filter(p => p !== id))} /><span>{person.name}{person.registration && <span className="ml-1 text-xs text-muted-foreground">· {person.registration}</span>}<span className="block text-xs text-muted-foreground">{person.cell_name || 'Célula não informada'} · {person.shift || 'Turno não informado'}</span></span></label>; })}{people.length > 12 && <p className="text-xs text-muted-foreground">Digite mais letras para encontrar a pessoa.</p>}{!people.length && <p className="text-xs text-muted-foreground">Nenhuma pessoa neste filtro. Confira a célula e o turno.</p>}</div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" type="button" disabled={!selectedPeople.length} onClick={() => addPeople(selectedPeople)}><Plus className="mr-2 size-4" />Adicionar selecionados ({selectedPeople.length})</Button>{search.trim() && <Button variant="outline" type="button" onClick={() => addPeople([{name:search.trim()}])}>Adicionar nome digitado</Button>}</div>
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">{report.absences.map(absence => <fieldset key={absence.id} aria-label={'Ausência de ' + absence.name} className="min-w-0 space-y-3 rounded-xl border bg-background p-3">
          <div className="flex items-start justify-between gap-2"><p className="font-semibold">{absence.name}</p><button type="button" className="min-w-11 shrink-0 rounded-lg p-2" aria-label={'Remover ausência de ' + absence.name} onClick={() => removeAbsence(absence)}><Trash2 className="size-4 text-muted-foreground" /><span className="text-xs">Remover</span></button></div>
          {!absence.employee_id && !absence.operator_id && <label className="block text-xs">Confirmar colaborador do cadastro<select aria-label={'Confirmar vínculo de ' + absence.name} className={control} value="" onChange={e => { const person = (snapshot.data?.people || []).find(item => manualReportPersonKey(item) === e.target.value); if (person) editAbsence(absence.id, { employee_id: person.employee_id || null, operator_id: person.operator_id || null, name: person.name }); }}><option value="">Selecione a pessoa correta</option>{filterManualReportPeople(snapshot.data?.people || [], { shift: absence.shift }).map(person => <option key={manualReportPersonKey(person)} value={manualReportPersonKey(person)}>{person.name}{person.registration ? ' · ' + person.registration : ''}</option>)}</select></label>}
          <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Célula<select aria-label={'Célula de ' + absence.name} className={control} value={manualReportCellOptionValue(absence.cell_name, cellNames)} onChange={e => editAbsence(absence.id,{cell_name:e.target.value})}><option value="">Selecione a célula ou área</option>{cellNames.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs">Turno<select aria-label={'Turno de ' + absence.name} className={control} value={absence.shift} onChange={e => editAbsence(absence.id,{shift:e.target.value})}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label></div>
          <label className="block text-xs">Tipo<select aria-label={'Tipo de ausência de ' + absence.name} className={control} value={absence.type} onChange={e => editAbsence(absence.id,{type:e.target.value})}>{Object.entries(ABSENCE_TYPES).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {absence.type === 'parcial' && <label className="block text-xs">Horas de falta parcial<Input className={numericControl} aria-label={'Horas de falta parcial de ' + absence.name} type="number" min=".01" max="24" step=".25" value={absence.hours || ''} onChange={e => editAbsence(absence.id,{hours:e.target.value})} /></label>}
          <label className="block text-xs">Justificativa individual<textarea aria-label={'Justificativa de ' + absence.name} className={control + ' mt-1 min-h-20'} maxLength={2000} value={absence.reason} onChange={e => editAbsence(absence.id,{reason:e.target.value})} placeholder="Justifique esta ocorrência" /></label>
          {absence.type === 'afastamento' && <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Início<Input className={numericControl} aria-label={'Início do afastamento de ' + absence.name} type="date" value={absence.started_on || date} onChange={e => editAbsence(absence.id,{started_on:e.target.value})} /></label><label className="text-xs">Retorno confirmado<Input className={numericControl} aria-label={'Retorno de ' + absence.name} type="date" min={absence.started_on || date} value={absence.ended_on || ''} onChange={e => editAbsence(absence.id,{ended_on:e.target.value || null})} /></label>{!absence.ended_on && <Button type="button" variant="outline" size="sm" onClick={() => editAbsence(absence.id,{ended_on:date})}>Encerrar afastamento nesta data</Button>}</div>}
        </fieldset>)}</div>
      </section>
    {goals.length > 0 && <section aria-label="Produção manual e metas vigentes" className="space-y-3 rounded-xl border p-3"><h3 className="font-semibold">🎯 Produção manual e metas vigentes</h3><div className="grid gap-3 lg:grid-cols-2">{goals.map(goal => <article key={goal.cell + goal.shift + goal.metric_unit} className="min-w-0 rounded-xl border p-3 text-sm"><button type="button" className="font-semibold text-primary underline-offset-4 hover:underline" aria-label={'Editar produção manual de ' + goal.cell + ' · ' + goal.shift} onClick={() => editGoal(goal)}>{goal.cell} · {goal.shift}</button><dl className="mt-2 grid grid-cols-3 gap-2"><div><dt className="text-xs text-muted-foreground">Informado</dt><dd>{fmt(goal.realized)} {REPORT_UNITS[goal.metric_unit]}</dd></div><div><dt className="text-xs text-muted-foreground">Meta</dt><dd>{fmt(goal.target)} {REPORT_UNITS[goal.metric_unit]}</dd></div><div><dt className="text-xs text-muted-foreground">Atingimento</dt><dd>{goal.efficiencyTarget == null ? '—' : fmt(goal.efficiencyTarget) + '%'}</dd></div></dl></article>)}</div></section>}
      </aside></div>
    </fieldset>
    <div hidden={view !== 'edit'} className="manual-editor-footer">{canWrite && <Button onClick={save} disabled={saving || importing || (!dirty && revision > 0)}><Save className="mr-2 size-4" />{saving ? 'Salvando…' : 'Salvar / atualizar relatório'}</Button>}<Button variant="outline" onClick={reload} disabled={saving || importing}><RefreshCw className="mr-2 size-4" />Recarregar salvo</Button><Button onClick={generate}><FileText className="mr-2 size-4" />Gerar relatório</Button></div>
    <div hidden={view !== 'preview'} className="manual-preview-layout"><aside className="manual-preview-controls"><section aria-label="Opções da mensagem" className="space-y-3 rounded-xl border p-3">
      <label className="block space-y-1 text-xs font-semibold">Formato da mensagem<select aria-label="Formato da mensagem" className={control} value={messageMode} onChange={event => { setMessageMode(event.target.value); setPreview(''); }}>{Object.entries(REPORT_MESSAGE_MODES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <p className="text-xs leading-relaxed text-muted-foreground">{messageMode === 'day' ? 'Consolida todos os turnos informados nesta data.' : messageMode === 'shift' ? `Gera somente ${report.shift}, sem alterar a produção salva dos outros turnos.` : 'Digite uma nova mensagem para o turno selecionado. Esse texto é salvo no relatório; os indicadores continuam usando somente os campos numéricos de produção.'}</p>
      {messageMode === 'custom' && <label className="block space-y-1 text-xs font-semibold">Mensagem · {report.shift}<textarea aria-label={'Texto da mensagem · ' + report.shift} className={control + ' min-h-48'} maxLength={10000} disabled={!canWrite || saving || importing} value={report.customMessages?.[report.shift] || ''} onChange={event => edit(old => ({ ...old, customMessages: { ...old.customMessages, [old.shift]: event.target.value } }))} /><span className="block text-right font-normal text-muted-foreground">{(report.customMessages?.[report.shift] || '').length.toLocaleString('pt-BR')} / 10.000 caracteres</span></label>}
    </section>
    <div className="manual-message-actions">
      {canWrite && <Button onClick={save} disabled={saving || importing || (!dirty && revision > 0)}><Save className="mr-2 size-4" />{saving ? 'Salvando…' : 'Salvar / atualizar relatório'}</Button>}
      <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={reload} disabled={saving || importing}><RefreshCw className="mr-2 size-4" />Recarregar salvo</Button>
      <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={generate}><FileText className="mr-2 size-4" />Gerar relatório</Button>
      <label className="inline-flex items-center gap-2 px-2 text-xs"><input type="checkbox" checked={withGoals && messageMode !== 'custom'} disabled={messageMode === 'custom' || (!goalsReady && !withGoals)} onChange={e => { setWithGoals(e.target.checked); setPreview(''); }} />Incluir metas</label>
      <ExportReportMenu getReport={() => { if (messageMode !== 'custom' && withGoals && !goalsReady) throw new Error('Atualize as metas ou gere o relatório sem metas.'); return createManualDailyReportExport(validateDailyReport(report), { ...textOptions, generatedBy:user.name }); }} />
      <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={copy}><Copy className="mr-2 size-4" />Copiar relatório</Button>
      <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={share}><Share2 className="mr-2 size-4" />Compartilhar</Button>
      <Button className="min-h-11 w-full sm:w-auto" variant="outline" onClick={() => { const value = generate(); if (value) saveText(value,'Relatorio_Producao_' + date + '.txt'); }}>Baixar texto</Button>
    </div>
    </aside><div className="manual-preview-document">{preview ? <section aria-label="Prévia do relatório manual" className="rounded-xl border bg-background p-4"><p className="mb-3 text-xs font-semibold">{dirty || !revision ? 'Prévia com alterações ainda não salvas' : 'Relatório confirmado no banco'}</p>{messageMode !== 'custom' && <ManualReportDocument report={report} options={{ ...textOptions, generatedBy: user.name }} />}<details open={messageMode === 'custom'}><summary className="cursor-pointer py-2 text-xs font-semibold">Mensagem pronta para copiar</summary><pre className="select-text whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{preview}</pre></details></section> : <section className="manual-preview-empty"><FileText className="size-8" /><h3>Prévia do relatório</h3><p>Escolha o formato e use Gerar relatório para revisar a mensagem com os dados atuais.</p></section>}</div></div>
  </div>;
}
