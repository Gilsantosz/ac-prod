import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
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
  const supervisors = (workspace.data?.supervisors || []).filter(person => ['admin', 'manager', 'supervisor'].includes(person.role));
  const eligible = !supervisorId || supervisors.some(person => person.id === supervisorId);
  const submit = async event => {
    event.preventDefault(); if (saving) return;
    if (!eligible) return setError('Selecione um gestor ativo com perfil ADM, gestor ou supervisor neste setor.');
    if (request.current?.value !== supervisorId) request.current = { value: supervisorId, id: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      await saveEmployeeSupervisor({ employeeId: record.id, supervisorId: supervisorId || null, expectedRevision: record.supervisor_revision || 0, requestId: request.current.id });
      await refreshPeopleAfterSave(client);
      onClose();
    } catch (cause) { setError(cause.message); } finally { setSaving(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog">
    <DialogHeader><DialogTitle>Vincular gestor</DialogTitle><DialogDescription>{record.name} · vínculo no setor atual. Escolha um usuário ativo com perfil ADM, gestor ou supervisor. Administradores gerenciam os vínculos; o acesso continua seguindo as permissões do setor.</DialogDescription></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-2 text-sm font-medium">Gestor responsável<select className="people-field" value={supervisorId} disabled={saving} onChange={event => { setSupervisorId(event.target.value); setError(''); }}>
        <option value="">Sem gestor atribuído</option>
        {record.supervisor_id && !supervisors.some(person => person.id === record.supervisor_id) && <option value={record.supervisor_id} disabled>{record.supervisor_name || 'Gestor indisponível'}</option>}
        {supervisors.map(person => <option key={person.id} value={person.id}>{person.name} · {({ admin: 'ADM', manager: 'Gestor', supervisor: 'Supervisor' })[person.role]}</option>)}
      </select></label>
      <p className="text-xs text-muted-foreground">Perfis operacional, visitante e qualidade não podem ser responsáveis por este vínculo.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <footer className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button><Button type="submit" disabled={saving || !eligible}>{saving ? 'Salvando…' : 'Salvar vínculo'}</Button></footer>
    </form>
  </DialogContent></Dialog>;
}
