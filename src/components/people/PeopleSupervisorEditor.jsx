import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { saveEmployeeSupervisor } from '@/lib/peopleControlService';

export default function PeopleSupervisorEditor({ record, workspace, onClose }) {
  const client = useQueryClient();
  const [supervisorId, setSupervisorId] = useState(record.supervisor_id || '');
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const request = useRef(null);
  const supervisors = workspace.data?.supervisors || [];
  const submit = async event => {
    event.preventDefault(); if (saving) return;
    if (request.current?.value !== supervisorId) request.current = { value: supervisorId, id: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      await saveEmployeeSupervisor({ employeeId: record.id, supervisorId: supervisorId || null, expectedRevision: record.supervisor_revision || 0, requestId: request.current.id });
      await Promise.all(['people-workspace', 'people-dashboard-sources', 'operator-employee-candidates', 'operators-admin-detail-list', 'manual-daily-report'].map(key => client.invalidateQueries({ queryKey: [key] })));
      onClose();
    } catch (cause) { setError(cause.message); } finally { setSaving(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="people-dialog">
    <DialogHeader><DialogTitle>Vincular supervisor</DialogTitle><DialogDescription>{record.name} · vínculo no setor atual. Cada supervisor acessa somente os colaboradores atribuídos à sua equipe. Administradores gerenciam todos os vínculos.</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-2 text-sm font-medium">Supervisor responsável<select className="people-field" value={supervisorId} disabled={saving} onChange={event => { setSupervisorId(event.target.value); setError(''); }}>
        <option value="">Sem supervisor atribuído</option>
        {record.supervisor_id && !supervisors.some(person => person.id === record.supervisor_id) && <option value={record.supervisor_id} disabled>{record.supervisor_name || 'Supervisor indisponível'}</option>}
        {supervisors.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label>
      <p className="text-xs text-muted-foreground">Sem vínculo, o colaborador fica disponível apenas para a administração. A mudança não altera férias, lançamentos ou o cadastro do colaborador.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button><Button type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar vínculo'}</Button></footer>
    </form>
  </DialogContent></Dialog>;
}
