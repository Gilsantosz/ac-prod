import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Factory, Link2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createWorkstation, updateWorkstation } from '@/lib/cellsGoalsService';
import { effectiveMachineGoals, fetchMachineGoals, saveMachineGoal } from '@/lib/machineGoals';
import { manualReportMachineCandidates } from '@/lib/manualReportMachines';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';

const SHIFTS = [['1º Turno', 'hoursShift1'], ['2º Turno', 'hoursShift2'], ['3º Turno', 'hoursShift3']];
const UNITS = ['pieces', 'meters', 'sheets', 'covers'];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const spaced = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
const round = (value) => Math.round(value * 100) / 100;
const show = (value) => value == null || value === '' ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const control = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/** Valor por hora × horas do turno da célula = valor do turno (meta e capacidades). */
export function perShiftValues(cell, perHour) {
  return SHIFTS.map(([shift, hoursKey]) => {
    const hours = Number(cell?.[hoursKey]) || 0;
    return { shift, hours, value: perHour === '' || perHour == null || !(hours > 0) ? null : round(Number(perHour) * hours) };
  });
}

function MachineRow({ machine, cell, current, canEdit, onSaved }) {
  const unit = normalizeProductionUnit(machine.metric_unit);
  const base = current.find((goal) => goal.shift === '1º Turno') || current[0];
  const hours = Number(cell[SHIFTS.find(([shift]) => shift === base?.shift)?.[1]]) || 0;
  const hourly = (field) => base?.[field] > 0 && hours > 0 ? String(round(Number(base[field]) / hours)) : '';
  const [form, setForm] = useState({ nominal: hourly('nominal_capacity'), real: hourly('capacity'), target: hourly('target') });
  const [saving, setSaving] = useState(false);
  const change = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const preview = perShiftValues(cell, form.target);
  async function save() {
    const nominal = Number(form.nominal), real = Number(form.real), target = Number(form.target);
    if (!(target >= 0) || form.target === '') return toast.error(`Informe a meta por hora de ${machine.name}.`);
    if (form.nominal !== '' && !(nominal > 0)) return toast.error('A capacidade nominal precisa ser maior que zero.');
    if (form.real !== '' && !(real > 0)) return toast.error('A capacidade real precisa ser maior que zero.');
    if (form.nominal !== '' && form.real !== '' && real > nominal) return toast.error('A capacidade real não pode ser maior que a nominal.');
    setSaving(true);
    try {
      const date = today();
      for (const [shift, hoursKey] of SHIFTS) {
        const shiftHours = Number(cell[hoursKey]) || 0;
        if (!(shiftHours > 0)) continue;
        await saveMachineGoal({ date, shift, machine_id: machine.id, metric_unit: unit, target: round(target * shiftHours),
          capacity: form.real === '' ? '' : round(real * shiftHours), nominal_capacity: form.nominal === '' ? '' : round(nominal * shiftHours) });
      }
      toast.success(`${machine.name}: meta e capacidades salvas por turno, valendo a partir de hoje.`);
      await onSaved();
    } catch (error) { toast.error(error?.message || 'Não foi possível salvar a máquina.'); }
    finally { setSaving(false); }
  }
  return <li className="rounded-lg border p-3" aria-label={`Máquina ${machine.name}`}>
    <div className="flex flex-wrap items-baseline justify-between gap-2"><strong>{machine.name}</strong><span className="text-xs text-muted-foreground">{getUnitLabel(unit)} por hora{machine.station_name ? ` · posto ${machine.station_name}` : ''}</span></div>
    <div className="mt-2 grid gap-2 sm:grid-cols-4 sm:items-end">
      <label className="text-xs font-medium">Cap. nominal/h<Input aria-label={`Capacidade nominal por hora de ${machine.name}`} type="number" min="0" step="any" value={form.nominal} disabled={!canEdit || saving} onChange={change('nominal')} placeholder="Opcional" /></label>
      <label className="text-xs font-medium">Cap. real/h<Input aria-label={`Capacidade real por hora de ${machine.name}`} type="number" min="0" step="any" value={form.real} disabled={!canEdit || saving} onChange={change('real')} placeholder="Opcional" /></label>
      <label className="text-xs font-medium">Meta/h<Input aria-label={`Meta por hora de ${machine.name}`} type="number" min="0" step="any" value={form.target} disabled={!canEdit || saving} onChange={change('target')} /></label>
      {canEdit && <Button type="button" size="sm" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Salvar máquina'}</Button>}
    </div>
    <p className="mt-1 text-xs text-muted-foreground">Meta por turno: {preview.map((item) => `${item.shift.replace(' Turno', '')} (${show(item.hours)}h) ${show(item.value)}`).join(' · ')}</p>
    {current.length > 0 && <p className="text-xs text-muted-foreground">Vigente: {current.map((goal) => `${goal.shift.replace(' Turno', '')} meta ${show(goal.target)}, real ${show(goal.capacity)}, nominal ${show(goal.nominal_capacity)}`).join(' · ')}</p>}
  </li>;
}

/** Máquinas da célula no próprio modal: vincular, cadastrar e definir meta e
 * capacidades por hora (convertidas para cada turno pelas horas da célula). */
export default function CellMachinesEditor({ cell, machines = [], canEdit, onChanged }) {
  const queryClient = useQueryClient();
  const goals = useQuery({ queryKey: ['production-machine-goals'], queryFn: () => fetchMachineGoals({}), staleTime: 30_000 });
  const [linking, setLinking] = useState('');
  const [newMachine, setNewMachine] = useState({ name: '', unit: 'pieces' });
  const [busy, setBusy] = useState(false);
  const own = machines.filter((machine) => machine.active !== false && spaced(machine.cell_name) === spaced(cell.name));
  const others = machines.filter((machine) => machine.active !== false && spaced(machine.cell_name) !== spaced(cell.name));
  const fromReport = useMemo(() => manualReportMachineCandidates([cell], machines).filter((item) => !item.existing), [cell, machines]);
  const current = useMemo(() => effectiveMachineGoals(goals.data || [], today()), [goals.data]);
  const refresh = async () => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['production-machine-goals'] }), queryClient.invalidateQueries({ queryKey: ['dailyGoals'] })]);
    await onChanged?.();
  };
  async function run(action, success) {
    setBusy(true);
    try { await action(); toast.success(success); await refresh(); }
    catch (error) { toast.error(error?.message || 'Não foi possível atualizar as máquinas.'); }
    finally { setBusy(false); }
  }
  const link = () => { const machine = others.find((item) => item.id === linking); if (machine) run(() => updateWorkstation(machine.id, { ...machine, cell_name: cell.name }), `${machine.name} agora pertence a ${cell.name}.`).then(() => setLinking('')); };
  const add = (name, unit) => run(() => createWorkstation({ name, cell_name: cell.name, metric_unit: getUnitLabel(normalizeProductionUnit(unit)), active: true }), `${name} cadastrada em ${cell.name}.`);
  return <section className="space-y-3 border-t pt-4" aria-label={`Máquinas de ${cell.name}`}>
    <div><h3 className="flex items-center gap-2 text-sm font-semibold"><Factory className="size-4" aria-hidden="true" />Máquinas desta célula</h3>
      <p className="text-xs text-muted-foreground">Informe por hora; o sistema calcula cada turno pelas horas da célula ({SHIFTS.map(([, key]) => `${show(cell[key])}h`).join(' · ')}). Vale a partir de hoje e alimenta o relatório manual, o Painel e a Capacidade.</p></div>
    {!own.length ? <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nenhuma máquina nesta célula ainda. Vincule uma existente ou cadastre abaixo.</p>
      : <ul className="space-y-2">{own.map((machine) => {
        const mine = current.filter((goal) => goal.machine_id === machine.id).sort((a, b) => a.shift.localeCompare(b.shift));
        // Recarrega o formulário só quando a meta desta máquina muda (preserva o que foi digitado nas outras).
        const version = mine.map((goal) => `${goal.id}:${goal.updated_at || ''}:${goal.target}:${goal.capacity}:${goal.nominal_capacity}`).join('|');
        return <MachineRow key={`${machine.id}:${goals.isSuccess ? version : 'loading'}`} machine={machine} cell={cell} canEdit={canEdit} current={mine} onSaved={refresh} />;
      })}</ul>}
    {canEdit && <div className="space-y-2 rounded-lg border p-3">
      {fromReport.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-xs font-medium">Do relatório manual:</span>
        {fromReport.map((item) => <Button key={item.key} type="button" size="sm" variant="outline" disabled={busy} onClick={() => add(item.name, item.metric_unit)}><Plus className="size-3.5" aria-hidden="true" />{item.name}</Button>)}</div>}
      {others.length > 0 && <div className="flex flex-wrap items-end gap-2"><label className="min-w-56 flex-1 text-xs font-medium">Vincular máquina já cadastrada
        <select aria-label={`Vincular máquina a ${cell.name}`} className={control} value={linking} disabled={busy} onChange={(event) => setLinking(event.target.value)}>
          <option value="">Escolha a máquina</option>{others.map((machine) => <option key={machine.id} value={machine.id}>{machine.name} · hoje em {machine.cell_name || 'sem célula'}</option>)}</select></label>
        <Button type="button" size="sm" variant="outline" disabled={busy || !linking} onClick={link}><Link2 className="size-3.5" aria-hidden="true" />Vincular</Button></div>}
      <div className="flex flex-wrap items-end gap-2"><label className="min-w-40 flex-1 text-xs font-medium">Nova máquina<Input aria-label={`Nome da nova máquina em ${cell.name}`} value={newMachine.name} maxLength={80} disabled={busy} onChange={(event) => setNewMachine((value) => ({ ...value, name: event.target.value }))} placeholder="Ex.: Homag 3" /></label>
        <label className="text-xs font-medium">Unidade<select aria-label={`Unidade da nova máquina em ${cell.name}`} className={control} value={newMachine.unit} disabled={busy} onChange={(event) => setNewMachine((value) => ({ ...value, unit: event.target.value }))}>{UNITS.map((unit) => <option key={unit} value={unit}>{getUnitLabel(unit)}</option>)}</select></label>
        <Button type="button" size="sm" disabled={busy || !newMachine.name.trim()} onClick={() => add(newMachine.name.trim(), newMachine.unit).then(() => setNewMachine({ name: '', unit: newMachine.unit }))}><Plus className="size-3.5" aria-hidden="true" />Cadastrar</Button></div>
    </div>}
  </section>;
}
