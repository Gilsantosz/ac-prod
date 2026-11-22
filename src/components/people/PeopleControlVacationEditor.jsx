import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { savePeopleControlVacation } from '@/lib/peopleControlService';
import { vacationDuration, vacationEnd, isImportedVacationSchedule, scheduleDate } from '@/lib/vacationSchedule';
import { vacationTeamPreview } from '@/lib/vacationTeamPreview';
import PeopleVacationDates from './PeopleVacationDates';
import PeopleVacationAbono from './PeopleVacationAbono';
import PeopleVacationShare from './PeopleVacationShare';
import PeopleBulkVacationEditor from './PeopleBulkVacationEditor';

const LEVEL = {
  ok: { label: 'Equipe coberta', className: 'border-emerald-500/30 bg-emerald-500/5' },
  attention: { label: 'Atenção: equipe reduzida', className: 'border-amber-500/40 bg-amber-500/10' },
  critical: { label: 'Crítico: menos da metade da equipe', className: 'border-rose-500/40 bg-rose-500/10' },
  alone: { label: 'Única pessoa nesta célula e turno', className: 'border-amber-500/40 bg-amber-500/10' },
  unknown: { label: 'Célula e turno não informados', className: 'border-border' },
};
const percent = value => `${Math.round(value * 100)}%`;

/** Team impact of the chosen dates, shown before saving or approving. */
export function VacationTeamPreview({ preview }) {
  if (!preview) return null;
  const level = LEVEL[preview.level] || LEVEL.unknown;
  return <section aria-label="Prévia das férias na equipe" className={`space-y-2 rounded-xl border p-3 text-sm ${level.className}`}>
    <p className="font-semibold">{level.label}</p>
    {preview.known ? <>
      <p className="text-xs text-muted-foreground">{preview.cell} · {preview.shift} · {preview.teamSize} pessoa(s) na equipe</p>
      {preview.worst && <p>Dia mais apertado: <strong>{scheduleDate(preview.worst.date)}</strong> — {preview.worst.available} de {preview.teamSize} disponíveis ({percent(preview.availableShare)}).</p>}
      {preview.colleagues.length ? <ul className="space-y-1 text-xs">{preview.colleagues.map(row => <li key={`${row.employee_id}:${row.start_date}`}><strong>{row.name}</strong> fora de {scheduleDate(row.start_date)} a {scheduleDate(row.end_date)} · {row.approved ? 'aprovadas' : 'planejadas'}</li>)}</ul>
        : <p className="text-xs">Ninguém mais da equipe está de férias nessas datas.</p>}
    </> : <p className="text-xs text-muted-foreground">Cadastre a célula e o turno do colaborador em Operadores para ver o impacto na equipe.</p>}
  </section>;
}

export default function PeopleControlVacationEditor({ workspace, record, preset, canApprove = false, approve: approveMode = false, onClose, onSaved }) {
  const client = useQueryClient();
  const [bulk, setBulk] = useState(false);
  const [employeeId, setEmployeeId] = useState(record?.employee_id || preset?.employee_id || '');
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(record?.start_date || preset?.start_date || '');
  const [days, setDays] = useState(vacationDuration(record?.start_date || preset?.start_date, record?.end_date || preset?.end_date) || '');
  const [selling, setSelling] = useState(Number(record?.abono_days || 0) > 0);
  const [abonoDays, setAbonoDays] = useState(record?.abono_days || '');
  const imported = isImportedVacationSchedule(record);
  const [reason, setReason] = useState('');
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef({});
  const end = vacationEnd(start, days);
  const decided = ['approved', 'in_progress', 'completed'].includes(record?.status);
  const preview = useMemo(() => vacationTeamPreview(workspace.data, { employeeId, start, end, excludeId: record?.id || null }),
    [workspace.data, employeeId, start, end, record?.id]);
  const call = async (key, payload, expectedRevision) => {
    const fingerprint = JSON.stringify([payload, expectedRevision]);
    if (request.current[key]?.fingerprint !== fingerprint) request.current[key] = { fingerprint, id: crypto.randomUUID() };
    return savePeopleControlVacation({ payload, requestId: request.current[key].id, expectedRevision });
  };
  const submit = async (event, mode = 'plan') => {
    event?.preventDefault();
    if (saving) return;
    if (!employeeId || !end) return setError('Selecione o colaborador, a data inicial e a quantidade de dias (1 a 61).');
    if (selling && (!Number.isInteger(Number(abonoDays)) || Number(abonoDays) < 1 || Number(abonoDays) > 10)) return setError('Informe a quantidade de dias para venda, de 1 a 10.');
    if (imported && mode !== 'approve' && reason.trim().length < 10) return setError('Informe o motivo da correção com pelo menos 10 caracteres.');
    const base = { employee_id: employeeId, start_date: start, end_date: end, abono_days: selling ? Number(abonoDays) : 0,
      control_confirmed: mode === 'approve' || imported || decided || record?.control_confirmed === true, ...(record ? { id: record.id } : {}) };
    setSaving(true); setError('');
    try {
      let saved;
      if (mode === 'cancel') saved = (await call('cancel', { ...base, cancel: true }, record.revision)).record;
      else {
        const changed = mode === 'plan' || !record || record.start_date !== start || record.end_date !== end || Number(record.abono_days || 0) !== base.abono_days || imported;
        saved = changed ? (await call('save', { ...base, ...(imported ? { change_reason: reason.trim() } : {}) }, record?.revision ?? null)).record : record;
        // Approval of the management schedule: one decision by whoever approves vacations.
        if (mode === 'approve' && !['approved', 'in_progress', 'completed'].includes(saved.status))
          saved = (await call('approve', { id: saved.id, employee_id: employeeId, approve: true }, saved.revision)).record;
      }
      await refreshPeopleAfterSave(client);
      onSaved?.({ ...record, ...saved }); onClose();
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  };
  const people = (workspace.data?.employees || []).filter(row => row.active !== false || row.id === employeeId);
  const person = people.find(row => row.id === employeeId);
  const title = approveMode ? 'Aprovar férias' : record ? 'Editar férias' : 'Planejar férias';
  if (bulk && !record) return <PeopleBulkVacationEditor workspace={workspace} canApprove={canApprove} onClose={onClose} onSaved={onSaved} onSingle={() => setBulk(false)} />;
  return <><Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Escolha a data inicial e a quantidade de dias; o último dia é calculado. Confira a prévia na equipe e salve como planejamento ou aprove.</DialogDescription></DialogHeader>
    <form onSubmit={event => submit(event, canApprove && approveMode ? 'approve' : 'plan')} className="space-y-4">
      <fieldset disabled={saving} className="space-y-4">
        {!record && <Button type="button" variant="outline" onClick={() => setBulk(true)}>Selecionar vários colaboradores</Button>}
        <div className="space-y-2">{!record && <><Label htmlFor="control-person-search">Buscar nome ou matrícula</Label><Input id="control-person-search" value={search} onChange={event => setSearch(event.target.value)} /></>}
        <Label htmlFor="control-person">Colaborador</Label><select id="control-person" value={employeeId} onChange={event => setEmployeeId(event.target.value)} className="people-field" required disabled={saving || !!record}><option value="">Selecione o colaborador</option>{people.filter(row => row.id === employeeId || `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))).map(row => <option key={row.id} value={row.id}>{row.name}{row.corporate_id ? ` · ${row.corporate_id}` : ''}</option>)}</select></div>
        <PeopleVacationDates start={start} days={days} onChange={(date, count) => { setStart(date); setDays(count); setError(''); }} disabled={saving} prefix="control" />
        <VacationTeamPreview preview={preview} />
        <details className="rounded-xl border p-3 text-sm"><summary className="cursor-pointer font-semibold">Venda de dias (opcional)</summary><div className="mt-3">
          <PeopleVacationAbono selling={selling} days={abonoDays} prefix="control" disabled={saving} onSellingChange={value => { setSelling(value); setAbonoDays(''); setError(''); }} onDaysChange={value => { setAbonoDays(value); setError(''); }} />
        </div></details>
        {imported && <div className="space-y-1.5"><Label htmlFor="schedule-reason">Motivo da correção</Label><Input id="schedule-reason" value={reason} required minLength={10} maxLength={2000} onChange={event => setReason(event.target.value)} /><p className="text-xs text-muted-foreground">Registro importado: a correção das datas fica no histórico com o motivo.</p></div>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2">
        {record && !imported && !decided && <Button type="button" variant="ghost" disabled={saving} onClick={event => submit(event, 'cancel')}>Cancelar férias</Button>}
        <Button type="button" variant="outline" disabled={saving || !person || !end} onClick={() => setSharing(true)}>Compartilhar</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button>
        {imported ? <Button type="button" disabled={saving || !employeeId || !end || reason.trim().length < 10} onClick={event => submit(event, 'plan')}>{saving ? 'Salvando…' : 'Salvar correção'}</Button> : <>
        {!decided && <Button type="button" variant={canApprove ? 'outline' : 'default'} disabled={saving || !employeeId || !end} onClick={event => submit(event, 'plan')}>{saving ? 'Salvando…' : 'Salvar planejamento'}</Button>}
        {(canApprove || decided) && <Button type="button" disabled={saving || !employeeId || !end || !canApprove} onClick={event => submit(event, 'approve')}>{saving ? 'Salvando…' : decided ? 'Salvar férias aprovadas' : 'Aprovar férias'}</Button>}
        </>}
      </footer>
    </form>
  </DialogContent></Dialog>{sharing && <PeopleVacationShare schedule={{ name: person.name, corporate_id: person.corporate_id, start, end, label: 'Prévia das férias · não salva' }} onClose={() => setSharing(false)} />}</>;
}
