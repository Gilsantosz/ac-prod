import { Edit2, History, CheckCircle, XCircle, Unlock, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { visibleOperator } from '@/lib/selectedSectorPresentation';

export default function OperatorList({ operators, context, machines, canEdit, canDelete, onDelete, onEdit, onHistory, onToggleActive, onUnlock }) {
  return <div className="overflow-x-auto rounded-xl border border-border bg-card"><table className="w-full text-sm" aria-label="Lista de operadores">
    <thead className="bg-secondary/40 text-left text-muted-foreground"><tr>{['Colaborador', 'Matrícula', 'Célula ou área', 'Turno e horário', 'Situação', 'Ações', ...(canDelete ? ['Excluir'] : [])].map(label => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-border/50">{operators.map(operator => {
      const display = visibleOperator(operator, context, machines);
      const locked = operator.locked_until && new Date(operator.locked_until) > new Date();
      return <tr key={operator.id} className="hover:bg-secondary/20">
        <td className="px-4 py-3"><div className="operator-list-person"><span className="operator-list-avatar" aria-hidden="true">{(operator.name || "?").slice(0,1).toLocaleUpperCase("pt-BR")}</span><span><strong>{operator.name}</strong><small>@{operator.login_name}</small></span></div></td>
        <td className="px-4 py-3 font-mono">{operator.corporate_id || 'Não informada'}</td>
        <td className="px-4 py-3">{display.primary_cell?.name || display.cells?.join(', ') || 'Sem célula produtiva'}</td>
        <td className="whitespace-nowrap px-4 py-3">{operator.shift || 'A definir'}<span className="block text-xs text-muted-foreground">{String(operator.shift_start_time || '').slice(0, 5)} – {String(operator.shift_end_time || '').slice(0, 5)}</span></td>
        <td className="px-4 py-3"><span className="operator-list-status" data-status={locked ? 'locked' : operator.active !== false ? 'active' : 'inactive'}>{locked ? 'Bloqueado' : operator.active !== false ? 'Ativo' : 'Inativo'}</span></td>
        <td className="px-4 py-3"><div className="flex gap-1"><Button size="sm" variant="ghost" aria-label={`Editar ${operator.name}`} disabled={!canEdit} onClick={() => onEdit(operator)}><Edit2 className="size-4" />Editar</Button><Button size="sm" variant="ghost" aria-label={`Acessos de ${operator.name}`} onClick={() => onHistory(operator.login_name)}><History className="size-4" />Acessos</Button>{locked ? <Button size="sm" variant="ghost" disabled={!canEdit} aria-label={`Desbloquear ${operator.name}`} onClick={() => onUnlock(operator)}><Unlock className="size-4" /></Button> : <Button size="sm" variant="ghost" disabled={!canEdit} aria-label={`${operator.active ? 'Desativar' : 'Ativar'} ${operator.name}`} onClick={() => onToggleActive(operator)}>{operator.active ? <XCircle className="size-4" /> : <CheckCircle className="size-4" />}</Button>}</div></td>
        {canDelete && <td className="px-2"><Button size="sm" variant="ghost" disabled={!canEdit} aria-label={`Excluir ${operator.name}`} onClick={() => onDelete(operator)}><Trash2 className="size-4" /></Button></td>}
      </tr>;
    })}</tbody>
  </table></div>;
}
