import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
export default function PeopleDeleteDialog({ entity, record, workspace, onClose, onDelete }) {
  const [error, setError] = useState('');
  const [saving,setSaving]=useState(false); const request=useRef(crypto.randomUUID());
  const busy=saving || workspace.isSaving;
  const employee = entity === 'employee';
  const submit = async () => {
    setError('');
    setSaving(true);
    try { if(onDelete) await onDelete(request.current); else await workspace.command({ entity, operation: employee ? 'save' : 'cancel', expectedRevision: record.revision,
      payload: employee ? { id: record.id, active: false } : { id: record.id } }); onClose(); }
    catch (e) { setError(e.message); } finally {setSaving(false);}
  };
  return <Dialog open onOpenChange={open => !open && !busy && onClose()}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>{employee ? 'Excluir colaborador do cadastro ativo' : 'Excluir férias planejadas'}</DialogTitle>
      <DialogDescription>{employee ? `${record.name} será retirado do cadastro ativo. Férias, vínculos e registros anteriores permanecem no histórico. O acesso de operador é gerenciado na página Operadores.` : 'O planejamento será cancelado e retirado da lista de férias planejadas. O histórico da alteração será preservado.'}</DialogDescription></DialogHeader>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>Voltar</Button>
      <Button variant="destructive" onClick={submit} disabled={busy}>{busy ? 'Excluindo…' : 'Confirmar exclusão'}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
