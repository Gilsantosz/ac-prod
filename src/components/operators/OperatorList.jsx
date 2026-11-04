import { Edit2, KeyRound, CheckCircle, XCircle, Unlock, Trash2, MoreHorizontal, ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { visibleOperator } from '@/lib/selectedSectorPresentation';
import { operatorLocked } from './operatorDirectory';

export default function OperatorList({ operators, context, machines, canEdit, canDelete, onDelete, onEdit, onHistory, onToggleActive, onUnlock, sort, onSort, busy, hasFilters, onClear, now = new Date() }) {
  const headers = [['name', 'Colaborador'], ['corporate_id', 'Matrícula'], ['cell', 'Célula ou área'], ['shift', 'Turno e horário'], ['status', 'Situação']];
  return <div className="operator-directory-table"><table className="w-full text-sm" aria-label="Lista de operadores">
    <thead><tr>{headers.map(([key, label]) => <th key={key} scope="col" aria-sort={sort?.key === key ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>{onSort ? <button type="button" onClick={() => onSort(key)}>{label}{sort?.key === key ? sort.direction === 'asc' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" /> : <ArrowUpDown aria-hidden="true" />}</button> : label}</th>)}<th scope="col">Ações</th></tr></thead>
    <tbody>{operators.map(operator => {
      const display = visibleOperator(operator, context, machines);
      const locked = operatorLocked(operator, now);
      const active = operator.active !== false;
      const cellName = display.primary_cell?.name || display.cells?.join(', ');
      const initials = String(operator.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toLocaleUpperCase('pt-BR');
      return <tr key={operator.id}>
        <td data-label="Colaborador"><div className="operator-list-person"><span className="operator-list-avatar" aria-hidden="true">{initials}</span><span><strong title={operator.login_name}>{operator.name}</strong><small className="sr-only">@{operator.login_name}</small></span></div></td>
        <td data-label="Matrícula" className="font-mono">{operator.corporate_id || 'Não informada'}</td>
        <td data-label="Célula ou área"><span className="operator-list-cell">{cellName && <CellIcon cell={cellName} className="size-7 shrink-0" iconClassName="size-4" />}<span>{cellName || 'Sem célula produtiva'}</span></span></td>
        <td data-label="Turno e horário"><span className="operator-list-shift"><abbr className="lf4-turn-badge" data-turn={String(operator.shift || '').match(/[1-3]/)?.[0]} title={operator.shift || 'A definir'}>{String(operator.shift || '').match(/[1-3]/) ? `T${String(operator.shift).match(/[1-3]/)[0]}` : operator.shift || '—'}</abbr><span>{operator.shift_start_time && operator.shift_end_time ? `${String(operator.shift_start_time).slice(0, 5)} – ${String(operator.shift_end_time).slice(0, 5)}` : 'Horário não informado'}</span></span></td>
        <td data-label="Situação"><span className="operator-list-status" data-status={locked ? 'locked' : active ? 'active' : 'inactive'}><span className="operator-status-dot" aria-hidden="true" />{locked ? 'Bloqueado' : active ? 'Ativo' : 'Inativo'}</span></td>
        <td data-label="Ações"><div className="operator-list-actions">
          <Button size="sm" variant="outline" aria-label={`Editar ${operator.name}`} disabled={!canEdit || busy} onClick={() => onEdit(operator)}><Edit2 className="size-4" />Editar</Button>
          <Button size="sm" variant="outline" aria-label={`Acessos de ${operator.name}`} onClick={() => onHistory(operator.login_name)}><KeyRound className="size-4" />Acessos</Button>
          {canEdit && <DropdownMenu><DropdownMenuTrigger asChild><Button size="sm" variant="outline" disabled={busy} aria-label={`Mais ações para ${operator.name}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onToggleActive(operator)} disabled={busy}>{active ? <XCircle className="mr-2 size-4" /> : <CheckCircle className="mr-2 size-4" />}{active ? 'Desativar operador' : 'Ativar operador'}</DropdownMenuItem>
            {locked && <DropdownMenuItem onSelect={() => onUnlock(operator)} disabled={busy}><Unlock className="mr-2 size-4" />Desbloquear operador</DropdownMenuItem>}
            {canDelete && <><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive" onSelect={() => onDelete(operator)} disabled={busy}><Trash2 className="mr-2 size-4" />Excluir operador</DropdownMenuItem></>}
          </DropdownMenuContent></DropdownMenu>}
        </div></td>
      </tr>;
    })}{!operators.length && <tr><td colSpan={6} className="lf4-empty-row"><strong>Nenhum operador encontrado</strong><p>{hasFilters ? "Ajuste os filtros para encontrar os operadores." : "Nenhum operador cadastrado neste setor."}</p>{hasFilters && <Button variant="outline" size="sm" onClick={onClear}>Limpar filtros</Button>}</td></tr>}</tbody>
  </table></div>;
}
