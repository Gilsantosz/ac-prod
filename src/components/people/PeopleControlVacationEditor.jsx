import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { savePeopleControlVacation } from '@/lib/peopleControlService';
import { vacationDuration, vacationEnd, isImportedVacationSchedule } from '@/lib/vacationSchedule';
import PeopleVacationDates from './PeopleVacationDates';
import PeopleVacationAbono from './PeopleVacationAbono';
import PeopleVacationShare from './PeopleVacationShare';

export default function PeopleControlVacationEditor({ workspace, record, preset, defaultConfirmed = false, onClose, onSaved }) {
  const client = useQueryClient();
  const [employeeId, setEmployeeId] = useState(record?.employee_id || preset?.employee_id || '');
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(record?.start_date || preset?.start_date || '');
  const [days, setDays] = useState(vacationDuration(record?.start_date || preset?.start_date, record?.end_date || preset?.end_date) || '');
  const [selling, setSelling] = useState(Number(record?.abono_days || 0) > 0);
  const [abonoDays, setAbonoDays] = useState(record?.abono_days || '');
  const imported = isImportedVacationSchedule(record);
  const [confirmed, setConfirmed] = useState(imported || record?.control_confirmed || defaultConfirmed);
  const [reason, setReason] = useState('');
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const end = vacationEnd(start, days);
  const submit = async (event, cancel = false) => {
    event.preventDefault();
    if (saving) return;
    if (!employeeId || !end) return setError('Selecione o colaborador, o início e a quantidade de dias (1 a 61).');
    if (selling && (!Number.isInteger(Number(abonoDays)) || Number(abonoDays) < 1 || Number(abonoDays) > 10)) return setError('Informe a quantidade de dias para venda, de 1 a 10.');
    if (imported && reason.trim().length < 10) return setError('Informe o motivo da correção com pelo menos 10 caracteres.');
    const payload = { employee_id: employeeId, start_date: start, end_date: end, abono_days: selling ? Number(abonoDays) : 0, control_confirmed: confirmed, ...(record ? { id: record.id } : {}), ...(cancel ? { cancel: true } : {}), ...(imported ? { change_reason: reason.trim() } : {}) };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      const result = await savePeopleControlVacation({ payload, requestId: request.current.id, expectedRevision: record?.revision ?? null });
      await refreshPeopleAfterSave(client);
      onSaved?.({ ...record, ...result.record }); onClose();
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  };
  const people = (workspace.data?.employees || []).filter(row => row.active !== false || row.id === employeeId);
  const person = people.find(row => row.id === employeeId);
  return <><Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog"><DialogHeader><DialogTitle>{record ? 'Editar agendamento de férias' : 'Agendar férias'}</DialogTitle><DialogDescription>Informe início e dias. Salve o planejamento ou reserve o período na equipe. A aprovação definitiva cabe ao superior.</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={saving} className="space-y-4">
        <div className="space-y-2">{!record && <><Label htmlFor="control-person-search">Buscar nome ou matrícula</Label><Input id="control-person-search" value={search} onChange={event => setSearch(event.target.value)} /></>}
        <Label htmlFor="control-person">Colaborador</Label><select id="control-person" value={employeeId} onChange={event => setEmployeeId(event.target.value)} className="people-field" required disabled={saving || !!record}><option value="">Selecione o colaborador</option>{people.filter(row => row.id === employeeId || `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))).map(row => <option key={row.id} value={row.id}>{row.name}{row.corporate_id ? ` · ${row.corporate_id}` : ''}</option>)}</select></div>
        <PeopleVacationDates start={start} days={days} onChange={(date, count) => { setStart(date); setDays(count); setError(''); }} disabled={saving} prefix="control" />
        <PeopleVacationAbono selling={selling} days={abonoDays} prefix="control" disabled={saving} onSellingChange={value => { setSelling(value); setAbonoDays(''); setError(''); }} onDaysChange={value => { setAbonoDays(value); setError(''); }} />
        {!imported && <label className="flex items-start gap-2 rounded-xl border p-3 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1" /><span><strong>Reservar período na equipe</strong><span className="block text-xs text-muted-foreground">Desmarcado, salva somente um planejamento para simular.</span></span></label>}
        {imported && <div className="space-y-1.5"><Label htmlFor="schedule-reason">Motivo da correção</Label><Input id="schedule-reason" value={reason} required minLength={10} maxLength={2000} onChange={event => setReason(event.target.value)} /><p className="text-xs text-muted-foreground">Você pode corrigir início e dias, inclusive datas anteriores. As versões e a justificativa ficam no histórico; a conferência dos requisitos permanece pendente.</p></div>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2">{record && !imported && <Button type="button" variant="ghost" disabled={saving} onClick={event => submit(event, true)}>Cancelar registro</Button>}<Button type="button" variant="outline" disabled={saving || !person || !end} onClick={() => setSharing(true)}>Ver / compartilhar calendário</Button><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button><Button type="submit" disabled={saving || !employeeId || !end || imported && reason.trim().length < 10}>{saving ? 'Salvando…' : imported ? 'Salvar correção' : confirmed ? 'Salvar agendamento' : 'Salvar planejamento'}</Button></footer>
    </form>
  </DialogContent></Dialog>{sharing && <PeopleVacationShare schedule={{ name: person.name, corporate_id: person.corporate_id, start, end, label: 'Prévia do agendamento · não salva' }} onClose={() => setSharing(false)} />}</>;
}


