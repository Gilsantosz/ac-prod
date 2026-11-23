import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PeopleTable } from './PeopleShared';
import { civilDate, rowMatches } from './peoplePresentation';
import { planningShiftLabel } from '@/lib/peopleAllocationPlanning';

export default function PeopleAllocationList({ data, filters, cells, resources, onEdit }) {
  const [search, setSearch] = useState('');
  const rows = useMemo(() => {
    const people = new Map((data.employees || []).map(row => [row.id, row]));
    const names = new Map((cells || []).map(row => [row.id, row.name]));
    const machines = new Map((resources || []).map(row => [row.id, row.name]));
    const term = search.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    return (data.allocations || []).map(row => ({
      ...row, name: people.get(row.employee_id)?.name || 'Colaborador',
      corporate_id: people.get(row.employee_id)?.corporate_id || '',
      operator_id: people.get(row.employee_id)?.operator_id,
      cell_name: row.cell_name || names.get(row.cell_id) || 'Célula a confirmar',
      shift: planningShiftLabel(row.shift),
      resource: row.machine_id ? machines.get(row.machine_id) || 'Máquina a confirmar' : 'Vínculo da célula',
    })).filter(row => rowMatches(row, filters) && (!filters.operator || filters.operator === row.operator_id) &&
      (!filters.to || row.valid_from <= filters.to) && (!filters.from || !row.valid_until || row.valid_until >= filters.from) &&
      (!term || `${row.name} ${row.corporate_id}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').includes(term)))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || b.valid_from.localeCompare(a.valid_from));
  }, [data.allocations, data.employees, cells, resources, filters.from, filters.to, filters.cells, filters.shifts, filters.cell, filters.shift, filters.employee, filters.operator, search]);
  return <details className="people-secondary-section">
    <summary>Conferir alocações no período · {rows.length} vínculos</summary>
    <section aria-label="Alocações no período">
      <div className="space-y-3 p-4"><p className="text-sm text-muted-foreground">Confira os vínculos de célula e de máquina. Para uma mudança de posto, ajuste a vigência anterior; para dividir o turno, ajuste a participação. O último dia informado faz parte da vigência.</p>
        <Input aria-label="Buscar nas alocações" placeholder="Nome ou matrícula" value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      <PeopleTable key={search} rows={rows} columns={[
        { key: 'name', label: 'Colaborador' }, { key: 'corporate_id', label: 'Matrícula' },
        { key: 'cell_name', label: 'Célula' }, { key: 'resource', label: 'Recurso' }, { key: 'shift', label: 'Turno' },
        { key: 'valid_from', label: 'Vigência', render: row => `${civilDate(row.valid_from)} até ${row.valid_until ? civilDate(row.valid_until) : 'sem término'}` },
        { key: 'allocation_fraction', label: 'Participação', render: row => `${Number((Number(row.allocation_fraction ?? 1) * 100).toFixed(2)).toLocaleString('pt-BR')}%` },
        ...(onEdit ? [{ key: 'actions', label: 'Ações', render: row => <Button variant="outline" size="sm" onClick={() => onEdit(row)} aria-label={`Editar alocação de ${row.name}`}>Editar alocação</Button> }] : []),
      ]} empty="Nenhuma alocação nos filtros selecionados. Você pode cadastrar a equipe antes das jornadas." />
    </section>
  </details>;
}
