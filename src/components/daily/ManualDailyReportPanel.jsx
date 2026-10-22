import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Plus, Trash2, Copy, Share2, FileText, Users, ClipboardPenLine, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { manualReportCommand, reportRequestId } from '@/lib/manualDailyReportService';
import { ABSENCE_TYPES, REPORT_SHIFTS, REPORT_UNITS, newDailyReport, editPackaging, normalizedName, validateDailyReport, reportProductionRows, buildManualReportText } from '@/lib/manualDailyReport';
import { analyzeGoalProgress, summaryFromGoalProgress } from '@/lib/goalProgress';
import { getProductionUnitForCell } from '@/lib/productionUnitRules';
import { createManualDailyReportExport } from '@/lib/manualDailyReportExport';
import { filterManualReportPeople, manualReportPersonKey } from '@/lib/manualReportPeople';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const control = 'w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground';
const absentCells = ['Seccionadora','Coladeira','Embalagem','ATR','Usinagem','Marcenaria','Movimentação'];
const fmt = value => value == null ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
function storedDraft(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function saveText(text, name) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ManualDailyReportPanel({ date, onDateChange, goalContext, goalsReady, onSaved }) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const client = useQueryClient();
  const draftKey = 'manual-daily-report-v1/' + user.id + '/' + scope.id + '/' + date;
  const [report, setReport] = useState(null);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState('');
  const [withGoals, setWithGoals] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]);
  const [absenceCell, setAbsenceCell] = useState('Embalagem');
  const [extraCell, setExtraCell] = useState('');
  const [extraMachine, setExtraMachine] = useState('');
  useEffect(() => { setSelected([]); }, [absenceCell, report?.shift]);
  const pending = useRef(null);
  const initialized = useRef(false);
  const savingLock = useRef(false);
  const snapshot = useQuery({ queryKey: ['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, date],
    queryFn: ({ signal }) => manualReportCommand({ date, signal }), retry: false, staleTime: 15000, refetchOnWindowFocus: false });
  const cells = snapshot.data?.cells || [];
  const machines = snapshot.data?.machines || [];
  const canWrite = snapshot.data?.can_write === true;
  useEffect(() => {
    if (!snapshot.data || initialized.current) return;
    const data = snapshot.data;
    let next = data.report || newDailyReport(date, data.cells, data.preferences);
    if (!data.report) next = { ...next, absences: data.leaves || [] };
    const draft = storedDraft(draftKey);
    if (draft?.revision === data.revision && draft.report?.date === date) {
      next = draft.report; pending.current = draft.pending || null; setDirty(true);
      toast.info('Rascunho não salvo recuperado neste aparelho.');
    } else if (draft) toast.info('Há uma revisão mais recente no banco. Os dados confirmados foram carregados.');
    setRevision(data.revision); setReport(next); initialized.current = true;
  }, [snapshot.data, date, draftKey]);
  useEffect(() => {
    if (!report || !dirty) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ revision, report, pending: pending.current })); } catch { /* Editing remains available if storage is full. */ }
  }, [report, revision, dirty, draftKey]);
  const edit = updater => { setReport(old => typeof updater === 'function' ? updater(old) : updater); setDirty(true); setPreview(''); };
  const updateRow = (key, updater) => edit(old => ({ ...old, rows: old.rows.map(row => row.key === key ? updater(row) : row) }));
  const summary = useMemo(() => {
    if (!report || !goalsReady) return null;
    return summaryFromGoalProgress(analyzeGoalProgress(reportProductionRows(report, cells), goalContext || {}, {
      period: { from: date, to: date }, status: 'ready', shifts: REPORT_SHIFTS,
    }));
  }, [report, cells, goalContext, goalsReady, date]);
  const reportedGroups = new Set(report ? reportProductionRows(report, cells).map(e => e.cell + '|' + e.shift + '|' + e.metric_unit) : []);
  const goals = (summary?.byCellShift || []).filter(g => reportedGroups.has(g.cell + '|' + g.shift + '|' + g.metric_unit));
  const textOptions = { cells, sectorName: scope.name, goals, withGoals };
  const checkedText = () => { validateDailyReport(report); if (withGoals && !goalsReady) throw new Error('As metas estão indisponíveis. Atualize os dados ou gere sem metas.'); return buildManualReportText(report, textOptions); };
  const generate = () => { try { const value = checkedText(); setPreview(value); return value; } catch (error) { toast.error(error.message); return null; } };
  const copy = async () => { const value = generate(); if (value == null) return; try { await navigator.clipboard.writeText(value); toast.success('Relatório copiado.'); } catch { toast.info('Selecione o texto do relatório e copie com Ctrl+C.'); } };
  const share = async () => {
    const value = generate(); if (value == null) return;
    try { if (navigator.share) await navigator.share({ title: 'Relatório de Produção', text: value }); else await navigator.clipboard.writeText(value); }
    catch (error) { if (error.name !== 'AbortError') toast.error('Use Copiar relatório para compartilhar a mensagem.'); }
  };
  const save = async () => {
    if (savingLock.current || !canWrite) return;
    try {
      validateDailyReport(report);
      const serialized = JSON.stringify(report);
      if (pending.current?.serialized !== serialized || pending.current?.revision !== revision) pending.current = { serialized, revision, requestId: reportRequestId() };
      try { localStorage.setItem(draftKey, JSON.stringify({ revision, report, pending: pending.current })); } catch { /* The request ID remains stable in memory. */ }
      savingLock.current = true; setSaving(true);
      const data = await manualReportCommand({ date, report, expectedRevision: revision, requestId: pending.current.requestId });
      setReport(data.report); setRevision(data.revision); setDirty(false); pending.current = null; setPreview('');
      try { localStorage.removeItem(draftKey); } catch { /* Confirmed database result is authoritative. */ }
      client.setQueryData(['manual-daily-report', scope.id, scope.generation, user.id, user.permission_version, date], data);
      await client.invalidateQueries({ queryKey: ['production'] });
      await client.invalidateQueries({ queryKey: ['daily-summary-year-bounds'] });
      onSaved?.(); toast.success('Relatório salvo. A produção manual foi atualizada no Resumo Diário.');
    } catch (error) { toast.error(error.message || 'Não foi possível salvar. O rascunho foi mantido para tentar novamente.'); }
    finally { savingLock.current = false; setSaving(false); }
  };
  const reload = async () => {
    try {
      const result = await snapshot.refetch({ throwOnError: true });
      const data = result.data;
      const next = data.report || { ...newDailyReport(date, data.cells, data.preferences), absences: data.leaves || [] };
      setReport(next); setRevision(data.revision); pending.current = null; setDirty(false); setPreview('');
      try { localStorage.removeItem(draftKey); } catch { /* noop */ }
    } catch(error) { toast.error(error.message); }
  };
  const addPeople = people => {
    const additions = people.filter(person => !report.absences.some(a => a.shift === report.shift && normalizedName(a.name) === normalizedName(person.name)));
    if (!additions.length) { toast.info('Essas pessoas já estão na lista deste turno.'); return; }
    edit(old => ({ ...old, absences: [...old.absences, ...additions.map(person => ({ id: reportRequestId(), ...person, shift: old.shift, cell_name: absenceCell || person.cell_name || '', type: 'falta', reason: '', hours: '', started_on: date, ended_on: null }))] }));
    setSelected([]); setSearch('');
  };
  const editAbsence = (id, update) => edit(old => ({ ...old, absences: old.absences.map(a => a.id === id ? { ...a, ...update } : a) }));
  const addResource = () => {
    const cell = cells.find(c => c.id === extraCell);
    const machine = machines.find(m => m.id === extraMachine && m.cell_name === cell?.name);
    if (cell) edit(old => ({ ...old, rows: [...old.rows, { key:'custom-' + reportRequestId(), label:machine?.name || cell.name, section:cell.name, cell_id:cell.id, machine_id:machine?.id || null, unit:machine?.metric_unit || getProductionUnitForCell(cell.name), kind:'production',values:{},total:'' }] }));
  };
  const editGoal = goal => {
    edit(old => ({ ...old, shift:goal.shift }));
    const row = report.rows.find(r => cells.find(c => c.id === r.cell_id)?.name === goal.cell && r.unit === goal.metric_unit);
    if (row) requestAnimationFrame(() => { const input = document.getElementById('manual-' + row.key); input?.scrollIntoView?.({block:'center',behavior:'smooth'}); input?.focus(); });
  };
  if (!report) return <div role={snapshot.error ? 'alert' : 'status'} className="p-4 text-sm">{snapshot.error ? <>{snapshot.error.message}<Button variant="outline" onClick={() => snapshot.refetch()}>Tentar novamente</Button></> : 'Carregando o relatório manual e os colaboradores…'}</div>;
  const eligiblePeople = filterManualReportPeople(snapshot.data?.people, { cell:absenceCell, shift:report.shift });
  const people = filterManualReportPeople(eligiblePeople, { search });
  const selectedPeople = eligiblePeople.filter(p => selected.includes(manualReportPersonKey(p)));
  const packagingShifts = REPORT_SHIFTS.slice(0, report.shift === REPORT_SHIFTS[2] || report.rows.some(r => r.section === 'Embalagem' && r.values[REPORT_SHIFTS[2]]) ? 3 : 2);
  const cellNames = [...new Set([...absentCells, ...cells.map(c => c.name), ...(snapshot.data?.people || []).flatMap(p => [p.cell_name, ...(p.cells || [])]), ...report.absences.map(a => a.cell_name)].filter(Boolean))];
  return <div className="min-w-0 space-y-5 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-lg font-bold"><ClipboardPenLine className="size-5 text-primary" />Relatório de produção manual</h2><p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted-foreground">Informe somente a produção que ainda não foi apontada na coleta. Salvar novamente corrige este relatório. Os lançamentos manuais somam ao Resumo Diário, sem gerar leituras de peças.</p></div>
      <span role="status" className="text-xs font-semibold">{saving ? 'Salvando…' : dirty ? 'Rascunho neste aparelho · alterações não salvas' : revision ? 'Salvo no banco · revisão ' + revision : 'Novo relatório'}</span>
    </div>
    {snapshot.error && <p role="alert" className="text-sm text-destructive">{snapshot.error.message}</p>}
    {!canWrite && <p className="rounded-lg border p-3 text-sm">Consulta do relatório. Seu perfil não permite registrar produção manual.</p>}
    <fieldset disabled={!canWrite || saving} className="space-y-5 disabled:opacity-80">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs font-semibold">Data<Input aria-label="Data do relatório manual" type="date" value={date} onChange={e => e.target.value && onDateChange(e.target.value)} /></label>
        <label className="space-y-1 text-xs font-semibold">Turno<select aria-label="Turno do relatório manual" className={control} value={report.shift} onChange={e => edit(old => ({ ...old, shift: e.target.value }))}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="space-y-1 text-xs font-semibold">Supervisor<Input aria-label="Supervisor do relatório manual" list="manual-supervisors" value={report.supervisors[report.shift] || ''} onChange={e => edit(old => ({ ...old, supervisors: { ...old.supervisors, [old.shift]: e.target.value } }))} placeholder="Nome do supervisor" maxLength={120} /><datalist id="manual-supervisors">{[...new Set(['Jader','Ricardo','Cristiano','Gil',user.name].filter(Boolean))].map(name => <option key={name}>{name}</option>)}</datalist></label>
      </div>
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        {[...new Set(report.rows.filter(r => r.section !== 'Embalagem').map(r => r.section))].map(section => <section key={section} className="min-w-0 rounded-xl border border-border bg-card p-4">
          <h3 className="mb-3 font-bold">🔹 {section}</h3>
          {['ATR','Linha Evidência'].includes(section) && <p className="mb-3 text-xs text-muted-foreground">Detalhamento do relatório. Estes valores não repetem volumes nos indicadores.</p>}
          {report.rows.filter(row => row.section === section).map(row => <div key={row.key} className="mb-2 grid grid-cols-[minmax(0,1fr)_6rem_3.5rem] items-center gap-2">
            <label htmlFor={'manual-' + row.key} className={'min-w-0 text-sm ' + (row.kind === 'detail' ? 'pl-3 text-muted-foreground' : 'font-medium')}>{row.label}</label>
            <Input id={'manual-' + row.key} aria-label={row.label + ' · ' + section} type="number" min="0" max="999999999" step={row.unit === 'meters' ? '.01' : '1'} inputMode={row.unit === 'meters' ? 'decimal' : 'numeric'} placeholder="0" value={row.values[report.shift] ?? ''} onChange={e => updateRow(row.key, r => ({ ...r, values: { ...r.values, [report.shift]: e.target.value } }))} />
            <span className="text-xs text-muted-foreground">{REPORT_UNITS[row.unit]}</span>
            {row.kind === 'production' && <div className="col-span-3 flex items-center gap-2 pb-2 text-xs text-muted-foreground"><span>Célula</span><select aria-label={'Célula de ' + row.label + ' · ' + section} className={control + ' py-1 text-xs'} value={row.cell_id} onChange={e => updateRow(row.key, r => ({ ...r, cell_id: e.target.value }))}><option value="">Somente no relatório</option>{cells.filter(c => getProductionUnitForCell(c.name) === row.unit).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{row.key.startsWith('custom-') && <button type="button" aria-label={'Remover ' + row.label} onClick={() => edit(old => ({ ...old, rows: old.rows.filter(r => r.key !== row.key) }))}><Trash2 className="size-4" /></button>}</div>}
          </div>)}
        </section>)}
        <section className="min-w-0 rounded-xl border border-border bg-card p-4 xl:col-span-2">
          <h3 className="mb-2 font-bold">📦 Embalagem — produção do dia</h3><p className="mb-3 text-xs text-muted-foreground">Total e um turno calculam o outro. Você pode apagar e corrigir os valores. Capas fechadas e Leo Mob são produtos; as metas são opcionais. Um total sem distribuição por turno fica no relatório até ser distribuído.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead><tr><th className="p-2 text-left">Produto</th>{packagingShifts.map(s => <th key={s} className="p-2">{s}</th>)}<th className="p-2">Total</th></tr></thead><tbody>{report.rows.filter(r => r.section === 'Embalagem').map(row => <tr key={row.key}><th scope="row" className="p-2 text-left font-medium">{row.label}<span className="block text-xs font-normal text-muted-foreground">{REPORT_UNITS[row.unit]}</span></th>{[...packagingShifts,'total'].map(key => <td key={key} className="p-2"><Input aria-label={row.label + ' · ' + (key === 'total' ? 'Total' : key)} type="number" min="0" max="999999999" step="1" inputMode="numeric" placeholder="0" value={key === 'total' ? row.total ?? '' : row.values[key] ?? ''} onChange={e => updateRow(row.key, r => editPackaging(r, key, e.target.value))} /></td>)}</tr>)}</tbody></table></div>
          {!cells.some(c => c.name === 'Embalagem') && <p className="mt-2 text-xs text-muted-foreground">A célula Embalagem não está disponível neste setor. Os dados permanecem no relatório.</p>}
        </section>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border p-3"><label className="min-w-48 flex-1 text-xs font-semibold">Outra célula cadastrada<select aria-label="Outra célula para apontamento manual" className={control + ' mt-1'} value={extraCell} onChange={e => { setExtraCell(e.target.value); setExtraMachine(''); }}><option value="">Selecione a célula</option>{cells.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label className="min-w-48 flex-1 text-xs font-semibold">Máquina cadastrada<select aria-label="Máquina para apontamento manual" className={control + ' mt-1'} value={extraMachine} onChange={e => setExtraMachine(e.target.value)}><option value="">Consolidado da célula</option>{machines.filter(m => m.cell_name === cells.find(c => c.id === extraCell)?.name).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label><Button variant="outline" type="button" disabled={!extraCell} onClick={addResource}><Plus className="mr-2 size-4" />Adicionar linha</Button><Link to="/celulas-metas" className="p-2 text-xs font-semibold text-primary">Células, máquinas e metas</Link></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">🟣 Linha Evidência · Padrão<Input aria-label="Padrão da Linha Evidência" value={report.evidencePattern || ''} onChange={e => edit(old => ({ ...old, evidencePattern:e.target.value }))} maxLength={1000} /></label><label className="text-xs font-semibold">📋 ATR · Lotes em operação<Input aria-label="Lotes em operação no ATR" value={report.atrLots || ''} onChange={e => edit(old => ({ ...old, atrLots:e.target.value }))} maxLength={1000} /></label></div>
      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 font-bold"><Users className="size-5 text-primary" />Absenteísmo · {report.absences.length} pessoa(s)</h3>
        <p className="text-xs text-muted-foreground">Selecione quantas pessoas precisar. A lista respeita a célula e o turno do relatório. Cada pessoa tem sua própria justificativa. Afastamentos continuam nas próximas datas até informar o retorno.</p>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Filtrar colaboradores por célula ou área<select aria-label="Célula das ausências" className={control + ' mt-1'} value={absenceCell} onChange={e => setAbsenceCell(e.target.value)}><option value="">Todas as células e áreas</option>{cellNames.map(name => <option key={name}>{name}</option>)}</select></label><label className="text-xs font-semibold">Buscar colaborador<Input aria-label="Buscar colaborador para absenteísmo" placeholder="Digite nome ou matrícula" value={search} onChange={e => setSearch(e.target.value)} /></label></div>
        <div className="max-h-44 space-y-2 overflow-y-auto rounded-lg border p-3">{people.slice(0,12).map(person => { const id = manualReportPersonKey(person); return <label key={id} className="flex items-start gap-2 text-sm"><input aria-label={person.name} type="checkbox" className="mt-1" checked={selected.includes(id)} onChange={e => setSelected(old => e.target.checked ? [...old,id] : old.filter(p => p !== id))} /><span>{person.name}{person.registration && <span className="ml-1 text-xs text-muted-foreground">· {person.registration}</span>}<span className="block text-xs text-muted-foreground">{person.cell_name || 'Célula não informada'} · {person.shift || 'Turno não informado'}</span></span></label>; })}{people.length > 12 && <p className="text-xs text-muted-foreground">Digite mais letras para encontrar a pessoa.</p>}{!people.length && <p className="text-xs text-muted-foreground">Nenhuma pessoa neste filtro. Confira a célula e o turno.</p>}</div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" type="button" disabled={!selectedPeople.length} onClick={() => addPeople(selectedPeople)}><Plus className="mr-2 size-4" />Adicionar selecionados ({selectedPeople.length})</Button>{search.trim() && <Button variant="outline" type="button" onClick={() => addPeople([{name:search.trim()}])}>Adicionar nome digitado</Button>}</div>
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">{report.absences.map(absence => <fieldset key={absence.id} aria-label={'Ausência de ' + absence.name} className="min-w-0 space-y-3 rounded-xl border bg-background p-3">
          <div className="flex items-start justify-between gap-2"><p className="font-semibold">{absence.name}</p>{!(absence.type === 'afastamento' && absence.revision) && <button type="button" aria-label={'Remover ausência de ' + absence.name} onClick={() => edit(old => ({ ...old, absences:old.absences.filter(a => a.id !== absence.id) }))}><Trash2 className="size-4 text-muted-foreground" /></button>}</div>
          <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Célula<select aria-label={'Célula de ' + absence.name} className={control} value={absence.cell_name} onChange={e => editAbsence(absence.id,{cell_name:e.target.value})}><option value="">Selecione a célula ou área</option>{cellNames.map(c => <option key={c}>{c}</option>)}</select></label><label className="text-xs">Turno<select aria-label={'Turno de ' + absence.name} className={control} value={absence.shift} onChange={e => editAbsence(absence.id,{shift:e.target.value})}>{REPORT_SHIFTS.map(s => <option key={s}>{s}</option>)}</select></label></div>
          <label className="block text-xs">Tipo<select aria-label={'Tipo de ausência de ' + absence.name} className={control} value={absence.type} onChange={e => editAbsence(absence.id,{type:e.target.value})}>{Object.entries(ABSENCE_TYPES).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {absence.type === 'parcial' && <label className="block text-xs">Horas de falta parcial<Input aria-label={'Horas de falta parcial de ' + absence.name} type="number" min=".01" max="24" step=".25" value={absence.hours || ''} onChange={e => editAbsence(absence.id,{hours:e.target.value})} /></label>}
          <label className="block text-xs">Justificativa individual<textarea aria-label={'Justificativa de ' + absence.name} className={control + ' mt-1 min-h-20'} maxLength={2000} value={absence.reason} onChange={e => editAbsence(absence.id,{reason:e.target.value})} placeholder="Justifique esta ocorrência" /></label>
          {absence.type === 'afastamento' && <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs">Início<Input aria-label={'Início do afastamento de ' + absence.name} type="date" value={absence.started_on || date} onChange={e => editAbsence(absence.id,{started_on:e.target.value})} /></label><label className="text-xs">Retorno confirmado<Input aria-label={'Retorno de ' + absence.name} type="date" min={absence.started_on || date} value={absence.ended_on || ''} onChange={e => editAbsence(absence.id,{ended_on:e.target.value || null})} /></label>{!absence.ended_on && <Button type="button" variant="outline" size="sm" onClick={() => editAbsence(absence.id,{ended_on:date})}>Encerrar afastamento nesta data</Button>}</div>}
        </fieldset>)}</div>
      </section>
      <label className="block text-xs font-semibold">📝 Observações<textarea aria-label="Observações do relatório manual" className={control + ' mt-1 min-h-20'} maxLength={4000} value={report.notes || ''} onChange={e => edit(old => ({ ...old, notes:e.target.value }))} /></label>
    </fieldset>
    {goals.length > 0 && <div className="overflow-x-auto rounded-xl border"><table className="w-full text-sm"><caption className="p-3 text-left font-semibold">🎯 Produção manual e metas vigentes · clique na célula para editar</caption><thead><tr>{['Célula','Turno','Unidade','Informado','Meta','Atingimento'].map(t => <th key={t} className="whitespace-nowrap px-3 py-2 text-left text-xs">{t}</th>)}</tr></thead><tbody>{goals.map(g => <tr key={g.cell + g.shift + g.metric_unit} className="border-t"><td className="px-3 py-2"><button type="button" className="font-semibold text-primary underline-offset-4 hover:underline" aria-label={'Editar produção manual de ' + g.cell + ' · ' + g.shift} onClick={() => editGoal(g)}>{g.cell}</button></td>{[g.shift,REPORT_UNITS[g.metric_unit],fmt(g.realized),fmt(g.target),g.efficiencyTarget == null ? '—' : fmt(g.efficiencyTarget) + '%'].map((v,i) => <td key={i} className="whitespace-nowrap px-3 py-2">{v}</td>)}</tr>)}</tbody></table></div>}
    <div className="flex flex-wrap items-center gap-2">
      {canWrite && <Button onClick={save} disabled={saving || (!dirty && revision > 0)}><Save className="mr-2 size-4" />{saving ? 'Salvando…' : 'Salvar / atualizar relatório'}</Button>}
      <Button variant="outline" onClick={reload} disabled={saving}><RefreshCw className="mr-2 size-4" />Recarregar salvo</Button>
      <Button variant="outline" onClick={generate}><FileText className="mr-2 size-4" />Gerar relatório</Button>
      <label className="inline-flex items-center gap-2 px-2 text-xs"><input type="checkbox" checked={withGoals} disabled={!goalsReady && !withGoals} onChange={e => { setWithGoals(e.target.checked); setPreview(''); }} />Incluir metas</label>
      <ExportReportMenu getReport={() => { if (withGoals && !goalsReady) throw new Error('Atualize as metas ou gere o relatório sem metas.'); return createManualDailyReportExport(validateDailyReport(report), { sectorName:scope.name,generatedBy:user.name,withGoals,goals }); }} />
      <Button variant="outline" onClick={copy}><Copy className="mr-2 size-4" />Copiar relatório</Button>
      <Button variant="outline" onClick={share}><Share2 className="mr-2 size-4" />Compartilhar</Button>
      <Button variant="outline" onClick={() => { const value = generate(); if (value) saveText(value,'Relatorio_Producao_' + date + '.txt'); }}>Baixar texto</Button>
    </div>
    {preview && <section aria-label="Prévia do relatório manual" className="rounded-xl border bg-background p-4"><p className="mb-3 text-xs font-semibold">{dirty || !revision ? 'Prévia com alterações ainda não salvas' : 'Relatório confirmado no banco'}</p><pre className="select-text whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{preview}</pre></section>}
  </div>;
}
