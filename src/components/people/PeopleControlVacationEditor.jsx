import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { savePeopleControlVacation } from '@/lib/peopleControlService';

export default function PeopleControlVacationEditor({ workspace, record, onClose }) {
  const client = useQueryClient();
  const [employeeId, setEmployeeId] = useState(record?.employee_id || '');
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(record?.start_date || '');
  const [end, setEnd] = useState(record?.end_date || '');
  const [confirmed, setConfirmed] = useState(record?.control_confirmed ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const submit = async (event, cancel = false) => {
    event.preventDefault();
    if (saving) return;
    if (!employeeId || !start || !end || end < start) return setError('Selecione o colaborador e confira as datas.');
    const payload = { employee_id: employeeId, start_date: start, end_date: end, control_confirmed: confirmed, ...(record ? { id: record.id } : {}), ...(cancel ? { cancel: true } : {}) };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      await savePeopleControlVacation({ payload, requestId: request.current.id, expectedRevision: record?.revision ?? null });
      await Promise.all(['people-workspace', 'people-dashboard-sources', 'manual-daily-report'].map(key => client.invalidateQueries({ queryKey: [key] })));
      onClose();
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  };
  const people = (workspace.data?.employees || []).filter(row => row.active !== false || row.id === employeeId);
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="people-dialog"><DialogHeader><DialogTitle>{record ? 'Editar previsão de férias da equipe' : 'Registrar previsão de férias da equipe'}</DialogTitle><DialogDescription>Controle de cobertura: não concede férias definitivamente, não reserva saldo nem confirma documentos de RH. Use “Simular e planejar férias” para preparar a concessão legal.</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2"><Label htmlFor="control-person-search">Buscar nome ou matrícula</Label><Input id="control-person-search" value={search} onChange={event => setSearch(event.target.value)} disabled={saving || !!record} />
      <Label htmlFor="control-person">Colaborador</Label><select id="control-person" value={employeeId} onChange={event => setEmployeeId(event.target.value)} className="people-field" required disabled={saving || !!record}><option value="">Selecione o colaborador</option>{people.filter(row => row.id === employeeId || `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))).map(row => <option key={row.id} value={row.id}>{row.name}{row.corporate_id ? ` · ${row.corporate_id}` : ''}</option>)}</select></div>
      <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="control-start">Primeiro dia de férias</Label><Input id="control-start" type="date" value={start} onChange={event => setStart(event.target.value)} required disabled={saving} /></div><div><Label htmlFor="control-end">Último dia de férias</Label><Input id="control-end" type="date" min={start} value={end} onChange={event => setEnd(event.target.value)} required disabled={saving} /></div></div>
      <label className="flex items-start gap-2 rounded-xl border p-3 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={saving} className="mt-1" /><span><strong>Período confirmado apenas para previsão de cobertura</strong><span className="block text-xs text-muted-foreground">Inclui a saída na previsão da equipe. A concessão definitiva continua pendente de RH. Desmarcado, permanece como planejamento.</span></span></label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2">{record && <Button type="button" variant="ghost" disabled={saving} onClick={event => submit(event, true)}>Cancelar registro</Button>}<Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button><Button type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar férias'}</Button></footer>
    </form>
  </DialogContent></Dialog>;
}
