import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { withoutThousands } from '@/lib/brNumber';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import GoalRemoveDialog from '@/components/cells/GoalRemoveDialog';
import IconAction from '@/components/cells/IconAction';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getWorkstations } from '@/lib/cellsGoalsService';
import { deleteMachineGoal, effectiveMachineGoals, fetchMachineGoals, saveMachineGoal } from '@/lib/machineGoals';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { formatMetric } from '@/lib/operationalAnalysis';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { stageRankForCell } from '@/lib/shiftCenter';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const UNITS = ['pieces', 'meters', 'sheets', 'covers', 'volumes'];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const brDate = (date) => date.split('-').reverse().join('/');
const machineOf = (goal, names) => goal.machine?.name || names.get(goal.machine_id)?.name || 'Máquina';

/** Uma linha por máquina, com os três turnos lado a lado, agrupada por célula na ordem do fluxo. */
function groupByCell(goals, names) {
  const cells = new Map();
  for (const goal of goals) {
    const machines = cells.get(goal.cell_name) || new Map();
    machines.set(goal.machine_id, { ...(machines.get(goal.machine_id) || { id: goal.machine_id, name: machineOf(goal, names) }), [goal.shift]: goal });
    cells.set(goal.cell_name, machines);
  }
  return [...cells].map(([cell, machines]) => [cell, [...machines.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))])
    .sort(([a], [b]) => stageRankForCell(a) - stageRankForCell(b) || String(a).localeCompare(String(b), 'pt-BR'));
}

/** Cadastro de metas por máquina, com a mesma vigência das metas da célula:
 * a meta vale da data informada em diante, até uma nova revisão.
 * A lista segue o recorte da página: dia, célula e turno. */
export default function MachineGoalEditor({ canEdit = false, date = today(), cellName = 'all', shift = 'all' }) {
  const queryClient = useQueryClient();
  const { data: machines = [] } = useQuery({ queryKey: ['production-machines', 'machine-goals'], queryFn: getWorkstations, staleTime: 60_000 });
  const { data: goals = [], isLoading } = useQuery({ queryKey: ['production-machine-goals'], queryFn: () => fetchMachineGoals({}), staleTime: 30_000 });
  const active = useMemo(() => machines.filter((machine) => machine.active !== false && String(machine.cell_name || '').trim()), [machines]);
  const [form, setForm] = useState({ machine_id: '', shift: SHIFTS[0], date: today(), metric_unit: 'pieces', target: '', capacity: '', nominal_capacity: '' });
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const names = useMemo(() => new Map(machines.map((machine) => [machine.id, machine])), [machines]);
  const groups = useMemo(() => groupByCell(effectiveMachineGoals(goals, date).filter((goal) => (shift === 'all' || goal.shift === shift)
    && (cellName === 'all' || getCanonicalCellKey(goal.cell_name) === getCanonicalCellKey(cellName))), names), [goals, date, shift, cellName, names]);
  const shifts = shift === 'all' ? SHIFTS : [shift];
  const change = (field) => (event) => setForm((value) => {
    const next = { ...value, [field]: event.target.type === 'number' ? withoutThousands(event.target.value) : event.target.value };
    if (field === 'machine_id') {
      const machine = names.get(event.target.value);
      next.metric_unit = normalizeProductionUnit(machine?.metric_unit, value.metric_unit);
    }
    return next;
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['production-machine-goals'] })
    .then(() => Promise.all(['dailyGoals', 'capacity-engine'].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))));
  const save = async (event) => {
    event.preventDefault();
    if (!canEdit) return toast.warning('Apenas perfis com permissão de metas podem cadastrar metas por máquina.');
    if (!form.machine_id || form.target === '' || Number(form.target) < 0) return toast.error('Informe a máquina e uma meta maior ou igual a zero.');
    if (form.capacity !== '' && !(Number(form.capacity) > 0)) return toast.error('A capacidade real precisa ser maior que zero.');
    if (form.nominal_capacity !== '' && !(Number(form.nominal_capacity) > 0)) return toast.error('A capacidade nominal precisa ser maior que zero.');
    if (form.capacity !== '' && form.nominal_capacity !== '' && Number(form.capacity) > Number(form.nominal_capacity)) return toast.error('A capacidade real não pode ser maior que a nominal.');
    setSaving(true);
    try {
      await saveMachineGoal(form);
      toast.success('Meta da máquina salva. Vale a partir da data informada.');
      setForm((value) => ({ ...value, target: '', capacity: '', nominal_capacity: '' }));
      await refresh();
    } catch (error) {
      toast.error(friendlyErrorMessage(error, 'Não foi possível salvar a meta da máquina.'));
    } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!canEdit || !removing) return;
    setRemoveBusy(true);
    try { await deleteMachineGoal(removing.id); toast.success('Revisão removida.'); setRemoving(null); await refresh(); }
    catch (error) { toast.error(friendlyErrorMessage(error, 'Não foi possível remover a meta.')); }
    finally { setRemoveBusy(false); }
  };

  return <section className="cl-panel" aria-label="Metas por máquina">
    <header className="cl-panel-head">
      <h2>Metas por máquina</h2>
      <p>Ajuste fino de um turno: a meta lançada aqui é fixa e não muda com as horas. A máquina e a capacidade por hora são cadastradas em Células e Máquinas, em “Nova máquina/posto” ou “Editar”.</p>
      <details className="cl-explain"><summary>Como estas metas entram nas contas</summary>
        <dl>
          <div><dt>Capacidade nominal</dt><dd>O máximo de catálogo da máquina.</dd></div>
          <div><dt>Capacidade real</dt><dd>O que ela entrega na prática.</dd></div>
          <div><dt>Meta</dt><dd>O compromisso de produção.</dd></div>
        </dl>
        <p>Quando a célula não tem meta própria no turno, o Painel usa a soma das metas das máquinas. O relatório manual mostra a meta de cada máquina na sua linha.</p>
      </details>
    </header>
    {canEdit && <form onSubmit={save} className="cl-form cl-machine-form">
      <label className="cl-field-wide">Máquina
        <select aria-label="Máquina" value={form.machine_id} onChange={change('machine_id')}>
          <option value="">Selecione</option>
          {active.map((machine) => <option key={machine.id} value={machine.id}>{machine.cell_name} · {machine.name}{machine.station_name ? ` (${machine.station_name})` : ''}</option>)}
        </select></label>
      <label>Turno
        <select aria-label="Turno" value={form.shift} onChange={change('shift')}>{SHIFTS.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Vigente desde
        <Input aria-label="Vigente desde" type="date" value={form.date} onChange={change('date')} /></label>
      <label>Unidade
        <select aria-label="Unidade" value={form.metric_unit} onChange={change('metric_unit')}>{UNITS.map((unit) => <option key={unit} value={unit}>{getUnitLabel(unit)}</option>)}</select></label>
      <label>Meta
        <Input aria-label="Meta" type="number" min="0" step="any" value={form.target} onChange={change('target')} /></label>
      <label>Capacidade nominal
        <Input aria-label="Capacidade nominal" type="number" min="0" step="any" value={form.nominal_capacity} onChange={change('nominal_capacity')} placeholder="Opcional" /></label>
      <label>Capacidade real
        <Input aria-label="Capacidade real" type="number" min="0" step="any" value={form.capacity} onChange={change('capacity')} placeholder="Opcional" /></label>
      <Button type="submit" variant="outline" disabled={saving}>{saving ? 'Salvando…' : 'Salvar meta da máquina'}</Button>
    </form>}
    {isLoading ? <p className="cl-well-empty" role="status">Carregando metas por máquina…</p>
      : !groups.length ? <p className="cl-well-empty">Nenhuma meta por máquina vigente{cellName === 'all' && shift === 'all' ? '' : ' neste recorte'}.</p>
      : <div className="cl-table-scroll" role="region" aria-label="Metas vigentes por máquina" tabIndex={0}><table className="cl-table cl-machine-goals" role="table">
        <thead role="rowgroup"><tr role="row">{['Célula', 'Máquina', ...shifts].map((label) => <th role="columnheader" scope="col" key={label}>{label}</th>)}</tr></thead>
        {groups.map(([cell, rows]) => <tbody role="rowgroup" key={cell}>{rows.map((row, index) => <tr role="row" key={row.id}>
          {index === 0 && <th role="rowheader" scope="rowgroup" rowSpan={rows.length}><span className="cl-group"><CellIcon cell={cell} /><span>{cell}</span></span></th>}
          <td role="cell" className="cl-mg-name"><strong>{row.name}</strong></td>
          {shifts.map((item) => { const goal = row[item]; return <td role="cell" key={item} className="cl-mg-shift" data-label={item} data-empty={!goal}>{!goal ? <span className="cl-none" title="Sem meta da máquina neste turno">—</span> : <span className="cl-revision">
            <span><strong>{formatMetric(goal.target)} {getUnitLabel(goal.metric_unit)}</strong>
              <small>{goal.capacity || goal.nominal_capacity ? <>Real <span>{goal.capacity ? formatMetric(goal.capacity) : '—'}</span>, nominal <span>{goal.nominal_capacity ? formatMetric(goal.nominal_capacity) : '—'}</span></> : 'Sem capacidade informada'}</small>
              <small>Desde {brDate(goal.date)}</small></span>
            {canEdit && <IconAction label={`Remover meta de ${row.name} em ${item}`} destructive onClick={() => setRemoving(goal)}><Trash2 className="size-4" /></IconAction>}
          </span>}</td>; })}
        </tr>)}</tbody>)}
      </table></div>}
    <GoalRemoveDialog target={removing && { title: `Remover a meta de ${machineOf(removing, names)} no ${removing.shift}?`, text: `Sai a revisão de ${brDate(removing.date)}. Se houver uma anterior, ela volta a valer; se não houver, a máquina fica sem meta neste turno. Não dá para desfazer.` }}
      busy={removeBusy} onClose={() => setRemoving(null)} onConfirm={remove} />
  </section>;
}
