import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { withoutThousands } from '@/lib/brNumber';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getWorkstations } from '@/lib/cellsGoalsService';
import { deleteMachineGoal, effectiveMachineGoals, fetchMachineGoals, saveMachineGoal } from '@/lib/machineGoals';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { formatMetric } from '@/lib/operationalAnalysis';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const UNITS = ['pieces', 'meters', 'sheets', 'covers', 'volumes'];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const select = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** Cadastro de metas por máquina, com a mesma vigência das metas da célula:
 * a meta vale da data informada em diante, até uma nova revisão. */
export default function MachineGoalEditor({ canEdit = false }) {
  const queryClient = useQueryClient();
  const { data: machines = [] } = useQuery({ queryKey: ['production-machines', 'machine-goals'], queryFn: getWorkstations, staleTime: 60_000 });
  const { data: goals = [], isLoading } = useQuery({ queryKey: ['production-machine-goals'], queryFn: () => fetchMachineGoals({}), staleTime: 30_000 });
  const active = useMemo(() => machines.filter((machine) => machine.active !== false && String(machine.cell_name || '').trim()), [machines]);
  const [form, setForm] = useState({ machine_id: '', shift: SHIFTS[0], date: today(), metric_unit: 'pieces', target: '', capacity: '', nominal_capacity: '' });
  const [saving, setSaving] = useState(false);
  const current = useMemo(() => effectiveMachineGoals(goals, today()), [goals]);
  const names = useMemo(() => new Map(machines.map((machine) => [machine.id, machine])), [machines]);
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
  const remove = async (goal) => {
    if (!canEdit) return;
    try { await deleteMachineGoal(goal.id); toast.success('Revisão removida.'); await refresh(); }
    catch (error) { toast.error(friendlyErrorMessage(error, 'Não foi possível remover a meta.')); }
  };

  return <Card className="space-y-4 p-4 sm:p-5" aria-label="Metas por máquina">
    <div>
      <h3 className="text-base font-semibold">Metas por máquina · ajuste fino por turno</h3>
      <p className="text-sm font-medium">Para cadastrar a máquina ou o posto e a capacidade por hora, use “Nova máquina/posto” ou “Editar” em Células e Máquinas. Aqui ficam o histórico e os ajustes de um turno; a meta lançada aqui é fixa e não muda com as horas.</p>
      <p className="text-sm text-muted-foreground">Por turno: <strong>capacidade nominal</strong> é o máximo de catálogo da máquina; <strong>capacidade real</strong> é o que ela entrega na prática; a <strong>meta</strong> é o compromisso de produção. Quando a célula não tem meta própria no turno, o Painel usa a soma das metas das máquinas. O relatório manual mostra a meta de cada máquina na sua linha.</p>
    </div>
    {canEdit && <form onSubmit={save} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-8 lg:items-end">
      <label className="text-xs font-medium lg:col-span-2">Máquina
        <select aria-label="Máquina" className={select} value={form.machine_id} onChange={change('machine_id')}>
          <option value="">Selecione</option>
          {active.map((machine) => <option key={machine.id} value={machine.id}>{machine.cell_name} · {machine.name}{machine.station_name ? ` (${machine.station_name})` : ''}</option>)}
        </select></label>
      <label className="text-xs font-medium">Turno
        <select aria-label="Turno" className={select} value={form.shift} onChange={change('shift')}>{SHIFTS.map((shift) => <option key={shift}>{shift}</option>)}</select></label>
      <label className="text-xs font-medium">Vigente desde
        <Input aria-label="Vigente desde" type="date" value={form.date} onChange={change('date')} /></label>
      <label className="text-xs font-medium">Unidade
        <select aria-label="Unidade" className={select} value={form.metric_unit} onChange={change('metric_unit')}>{UNITS.map((unit) => <option key={unit} value={unit}>{getUnitLabel(unit)}</option>)}</select></label>
      <label className="text-xs font-medium">Meta
        <Input aria-label="Meta" type="number" min="0" step="any" value={form.target} onChange={change('target')} /></label>
      <label className="text-xs font-medium">Capacidade nominal
        <Input aria-label="Capacidade nominal" type="number" min="0" step="any" value={form.nominal_capacity} onChange={change('nominal_capacity')} placeholder="Opcional" /></label>
      <label className="text-xs font-medium">Capacidade real
        <Input aria-label="Capacidade real" type="number" min="0" step="any" value={form.capacity} onChange={change('capacity')} placeholder="Opcional" /></label>
      <Button type="submit" disabled={saving} className="sm:col-span-3 lg:col-span-8 lg:justify-self-end">{saving ? 'Salvando…' : 'Salvar meta da máquina'}</Button>
    </form>}
    <div className="overflow-x-auto">
      {isLoading ? <p className="text-sm text-muted-foreground">Carregando metas por máquina…</p>
        : !current.length ? <p className="text-sm text-muted-foreground">Nenhuma meta por máquina vigente.</p>
        : <table className="w-full text-left text-sm"><thead><tr className="text-xs text-muted-foreground">{['Máquina', 'Turno', 'Meta', 'Cap. nominal', 'Cap. real', 'Vigente desde', ''].map((label, index) => <th key={index} className="border-b border-border p-2 font-medium">{label}</th>)}</tr></thead>
          <tbody>{[...current].sort((a, b) => a.cell_name.localeCompare(b.cell_name, 'pt-BR') || String(a.machine?.name).localeCompare(String(b.machine?.name), 'pt-BR') || a.shift.localeCompare(b.shift)).map((goal) => <tr key={goal.id}>
            <td className="border-b border-border/40 p-2"><strong>{goal.machine?.name || names.get(goal.machine_id)?.name || 'Máquina'}</strong><p className="text-xs text-muted-foreground">{goal.cell_name}</p></td>
            <td className="p-2">{goal.shift}</td>
            <td className="p-2 tabular-nums">{formatMetric(goal.target)} {getUnitLabel(goal.metric_unit)}</td>
            <td className="p-2 tabular-nums">{goal.nominal_capacity ? formatMetric(goal.nominal_capacity) : '—'}</td>
            <td className="p-2 tabular-nums">{goal.capacity ? formatMetric(goal.capacity) : '—'}</td>
            <td className="p-2">{goal.date.split('-').reverse().join('/')}</td>
            <td className="p-2 text-right">{canEdit && <Button type="button" variant="ghost" size="icon" aria-label={`Remover meta de ${goal.machine?.name || 'máquina'} em ${goal.shift}`} onClick={() => remove(goal)}><Trash2 className="h-4 w-4" /></Button>}</td>
          </tr>)}</tbody></table>}
    </div>
  </Card>;
}
