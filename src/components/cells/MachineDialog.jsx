import { useEffect, useMemo, useRef, useState } from 'react';
import { Factory, Gauge, Target } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { createWorkstation, updateCell, updateWorkstation } from '@/lib/cellsGoalsService';
import { effectiveMachineGoals, saveMachineGoal } from '@/lib/machineGoals';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';

export const MACHINE_SHIFTS = [['1º Turno', 'hoursShift1'], ['2º Turno', 'hoursShift2'], ['3º Turno', 'hoursShift3']];
const UNITS = [['peças', 'Peças'], ['metros', 'Metros'], ['chapas', 'Chapas'], ['capas', 'Capas']];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const round = (value) => Math.round(value * 100) / 100;
export const fmtNumber = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const cellKey = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
const control = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** Meta e capacidades vigentes da máquina por turno e o equivalente por hora
 * (valor do turno ÷ horas do turno da célula). */
export function machineCapacity(machine, cell, goals = [], date = today()) {
  const current = effectiveMachineGoals(goals, date).filter((goal) => goal.machine_id === machine?.id);
  const shifts = MACHINE_SHIFTS.map(([shift, hoursKey]) => {
    const goal = current.find((item) => item.shift === shift);
    return { shift, hours: Number(cell?.[hoursKey]) || 0, target: goal ? Number(goal.target) : null,
      capacity: goal?.capacity ? Number(goal.capacity) : null, nominal: goal?.nominal_capacity ? Number(goal.nominal_capacity) : null };
  });
  const base = shifts.find((item) => item.target != null && item.hours > 0);
  const hourly = (field) => base && base[field] != null ? round(base[field] / base.hours) : null;
  return { shifts, perHour: { target: hourly('target'), capacity: hourly('capacity'), nominal: hourly('nominal') }, configured: current.length > 0 };
}

const blank = (cellName) => ({ cell: cellName || '', name: '', unit: 'peças', station: '', active: true, nominal: '', real: '', target: '' });

/** Cadastro único de máquina: identificação, capacidade produtiva por hora (nominal
 * e real) e meta, convertidas para cada turno pelas horas da célula, com o efeito
 * direto na meta da célula. Usado pelo topo da página, pela célula e pelo modal. */
export default function MachineDialog({ open, onOpenChange, machine = null, defaultCell = '', initial = null, cells = [], machines = [], goals = [], canEdit = false, onSaved,
  createMachine = createWorkstation, updateMachine = updateWorkstation, updateCellMode = updateCell, saveGoal = saveMachineGoal }) {
  const [form, setForm] = useState(() => blank(defaultCell));
  const [useMachines, setUseMachines] = useState(false);
  const [saving, setSaving] = useState(false);
  // Valores carregados ao abrir: sem mudança neles, as metas por turno vigentes ficam como estão.
  const [loaded, setLoaded] = useState(null);
  // Máquina já criada numa tentativa anterior que falhou depois (meta ou modo da célula).
  const createdId = useRef(null);
  const cell = cells.find((item) => cellKey(item.name) === cellKey(form.cell));
  useEffect(() => {
    if (!open) return;
    createdId.current = null;
    if (machine) {
      const owner = cells.find((item) => cellKey(item.name) === cellKey(machine.cell_name));
      const { perHour } = machineCapacity(machine, owner, goals);
      const next = { cell: owner?.name || machine.cell_name || '', name: machine.name || '', unit: machine.metric_unit || 'peças', station: machine.station_name || '', active: machine.active !== false,
        nominal: perHour.nominal == null ? '' : String(perHour.nominal), real: perHour.capacity == null ? '' : String(perHour.capacity), target: perHour.target == null ? '' : String(perHour.target) };
      setForm(next);
      setLoaded(next);
    } else { setForm({ ...blank(defaultCell || cells[0]?.name), ...(initial || {}) }); setLoaded(null); }
    // Só ao abrir: edições do formulário não devem ser sobrescritas por recargas.
  }, [open, machine?.id]);
  useEffect(() => { setUseMachines(cell?.goal_mode === 'machines'); }, [cell?.id, cell?.goal_mode, open]);
  const change = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const unit = normalizeProductionUnit(form.unit, 'pieces');
  const perShift = (perHour) => MACHINE_SHIFTS.map(([, hoursKey]) => {
    const hours = Number(cell?.[hoursKey]) || 0;
    return perHour === '' || !(hours > 0) ? null : round(Number(perHour) * hours);
  });
  const capacityChanged = !loaded || ['nominal', 'real', 'target', 'unit'].some((key) => form[key] !== loaded[key]) || cellKey(form.cell) !== cellKey(loaded.cell);
  const currentShifts = machine ? machineCapacity(machine, cell, goals).shifts : [];
  const keepShifts = Boolean(machine) && !capacityChanged && currentShifts.some((item) => item.target != null);
  const uneven = keepShifts && currentShifts.some((item) => item.target != null && item.hours > 0 && Math.abs(item.target / item.hours - Number(form.target)) > 0.01);
  const preview = keepShifts
    ? { target: currentShifts.map((item) => item.target), real: currentShifts.map((item) => item.capacity), nominal: currentShifts.map((item) => item.nominal) }
    : { target: perShift(form.target), real: perShift(form.real), nominal: perShift(form.nominal) };
  // Soma por turno das outras máquinas ativas da célula (mesma unidade) + esta máquina.
  const cellTotals = useMemo(() => {
    if (!cell) return null;
    const others = machines.filter((item) => item.active !== false && item.id !== machine?.id && cellKey(item.cell_name) === cellKey(cell.name));
    const current = effectiveMachineGoals(goals, today());
    return MACHINE_SHIFTS.map(([shift], index) => {
      const fromOthers = current.filter((goal) => others.some((item) => item.id === goal.machine_id) && goal.shift === shift && normalizeProductionUnit(goal.metric_unit) === unit)
        .reduce((sum, goal) => sum + Number(goal.target), 0);
      const own = form.active ? preview.target[index] || 0 : 0;
      return round(fromOthers + own);
    });
  }, [cell, machines, machine?.id, goals, unit, form.active, preview.target]);
  const othersCount = cell ? machines.filter((item) => item.active !== false && item.id !== machine?.id && cellKey(item.cell_name) === cellKey(cell.name)).length : 0;

  async function save(event) {
    event.preventDefault();
    if (!canEdit) return;
    const name = form.name.trim();
    if (!cell || !name) return toast.error('Escolha a célula e informe o nome da máquina.');
    const numbers = { nominal: Number(form.nominal), real: Number(form.real), target: Number(form.target) };
    const anyCapacity = [form.nominal, form.real, form.target].some((value) => value !== '');
    if (anyCapacity && form.target === '') return toast.error('Informe a meta por hora (pode ser igual à capacidade real).');
    if (form.target !== '' && !(numbers.target >= 0)) return toast.error('A meta por hora não pode ser negativa.');
    if (form.nominal !== '' && !(numbers.nominal > 0)) return toast.error('A capacidade nominal precisa ser maior que zero.');
    if (form.real !== '' && !(numbers.real > 0)) return toast.error('A capacidade real precisa ser maior que zero.');
    if (form.nominal !== '' && form.real !== '' && numbers.real > numbers.nominal) return toast.error('A capacidade real não pode ser maior que a nominal.');
    if (anyCapacity && !MACHINE_SHIFTS.some(([, key]) => Number(cell[key]) > 0)) return toast.error('Cadastre as horas dos turnos da célula antes de informar a capacidade.');
    setSaving(true);
    try {
      const payload = { name, cell_name: cell.sourceName || cell.name, station_name: form.station.trim(), metric_unit: form.unit, active: form.active };
      const existingId = machine?.id || createdId.current;
      const saved = existingId ? await updateMachine(existingId, payload) : await createMachine(payload);
      const id = existingId || saved?.id;
      if (!machine && id) createdId.current = id;
      if (anyCapacity && id && capacityChanged) {
        for (const [index, [shift]] of MACHINE_SHIFTS.entries()) {
          if (preview.target[index] == null) continue;
          await saveGoal({ date: today(), shift, machine_id: id, metric_unit: unit, target: preview.target[index],
            capacity: preview.real[index] ?? '', nominal_capacity: preview.nominal[index] ?? '' });
        }
      }
      if (useMachines !== (cell.goal_mode === 'machines')) await updateCellMode(cell.id, { goal_mode: useMachines ? 'machines' : 'cell' });
      toast.success(machine ? `${name} atualizada.` : `${name} cadastrada em ${cell.name}.`);
      onOpenChange(false);
      await onSaved?.();
    } catch (error) {
      toast.error(error?.message || 'Não foi possível salvar a máquina.');
    } finally { setSaving(false); }
  }

  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)}>
    <DialogContent className="leoflow-design-dialog cells-admin-dialog max-h-[92vh] overflow-y-auto sm:max-w-[720px]">
      <DialogHeader>
        <DialogTitle className="font-bold text-foreground">{machine ? `Editar máquina ${machine.name}` : 'Nova máquina'}</DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">Escolha a célula, informe a capacidade produtiva por hora e veja na hora como fica a meta da célula em cada turno.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="space-y-5 pt-2" aria-label="Cadastro de máquina">
        <fieldset className="space-y-3" disabled={!canEdit || saving}>
          <legend className="flex items-center gap-2 text-sm font-semibold"><Factory className="size-4" aria-hidden="true" />1. Máquina e célula</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold">Célula produtiva
              <select aria-label="Célula da máquina" className={control} value={form.cell} onChange={change('cell')} required>
                <option value="">Selecione a célula</option>{cells.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></label>
            <label className="space-y-1 text-xs font-semibold">Nome da máquina
              <Input aria-label="Nome da máquina" value={form.name} onChange={change('name')} maxLength={80} placeholder="Ex.: Homag 1, Biesse 2" required /></label>
            <label className="space-y-1 text-xs font-semibold">Unidade de produção
              <select aria-label="Unidade de produção da máquina" className={control} value={form.unit} onChange={change('unit')}>{UNITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="space-y-1 text-xs font-semibold">Código do posto (opcional)
              <Input aria-label="Código do posto" value={form.station} onChange={change('station')} maxLength={40} placeholder="Ex.: 01" /></label>
          </div>
          {machine && cellKey(machine.cell_name) !== cellKey(form.cell) && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">A máquina será movida de {machine.cell_name} para {form.cell}. As metas dela acompanham a nova célula.</p>}
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"><span><strong className="block text-xs">Máquina ativa</strong><span className="text-xs text-muted-foreground">Máquina inativa não aparece na coleta e não soma na meta da célula.</span></span>
            <Switch aria-label="Máquina ativa" checked={form.active} onCheckedChange={(value) => setForm((current) => ({ ...current, active: value }))} /></label>
        </fieldset>

        <fieldset className="space-y-3" disabled={!canEdit || saving}>
          <legend className="flex items-center gap-2 text-sm font-semibold"><Gauge className="size-4" aria-hidden="true" />2. Capacidade produtiva por hora ({getUnitLabel(unit)})</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs font-semibold">Capacidade nominal/h<Input aria-label="Capacidade nominal por hora" type="number" min="0" step="any" value={form.nominal} onChange={change('nominal')} placeholder="Catálogo do fabricante" /></label>
            <label className="space-y-1 text-xs font-semibold">Capacidade real/h<Input aria-label="Capacidade real por hora" type="number" min="0" step="any" value={form.real} onChange={change('real')} placeholder="O que entrega na prática" /></label>
            <label className="space-y-1 text-xs font-semibold">Meta/h<Input aria-label="Meta por hora" type="number" min="0" step="any" value={form.target} onChange={change('target')} placeholder="Compromisso de produção" /></label>
          </div>
          {form.real !== '' && form.target === '' && <Button type="button" size="sm" variant="outline" onClick={() => setForm((value) => ({ ...value, target: value.real }))}>Usar a capacidade real como meta</Button>}
          <div className="overflow-x-auto"><table className="w-full text-left text-sm" aria-label="Valores por turno da máquina"><thead><tr className="text-xs text-muted-foreground"><th className="p-1.5 font-medium">Turno</th><th className="p-1.5 font-medium">Horas</th><th className="p-1.5 font-medium">Meta</th><th className="p-1.5 font-medium">Cap. real</th><th className="p-1.5 font-medium">Cap. nominal</th></tr></thead>
            <tbody>{MACHINE_SHIFTS.map(([shift, hoursKey], index) => <tr key={shift} className="border-t"><td className="p-1.5">{shift}</td><td className="p-1.5 tabular-nums">{fmtNumber(cell?.[hoursKey])}h</td><td className="p-1.5 tabular-nums">{fmtNumber(preview.target[index])}</td><td className="p-1.5 tabular-nums">{fmtNumber(preview.real[index])}</td><td className="p-1.5 tabular-nums">{fmtNumber(preview.nominal[index])}</td></tr>)}</tbody></table></div>
          <p className="text-xs text-muted-foreground">{keepShifts
            ? `Metas vigentes de cada turno${uneven ? ' (com ajuste por turno)' : ''}. Salvar sem mudar os valores por hora mantém essas metas; mudar um valor recalcula os três turnos a partir de hoje.`
            : 'Os valores por turno = valor por hora × horas do turno da célula. Valem a partir de hoje; o histórico fica em Metas Produtivas.'}</p>
        </fieldset>

        {cell && <fieldset className="space-y-2 rounded-lg border p-3" disabled={!canEdit || saving}>
          <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><Target className="size-4" aria-hidden="true" />3. Meta da célula {cell.name}</legend>
          <p className="text-sm" aria-label="Meta da célula com as máquinas">Soma das máquinas ({othersCount + (form.active ? 1 : 0)} ativa{othersCount + (form.active ? 1 : 0) === 1 ? '' : 's'}): {MACHINE_SHIFTS.map(([shift], index) => `${shift.replace(' Turno', '')} ${fmtNumber(cellTotals?.[index])}`).join(' · ')} {getUnitLabel(unit)}</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" aria-label="Usar a soma das máquinas como meta da célula" checked={useMachines} onChange={(event) => setUseMachines(event.target.checked)} />
            <span>Usar a soma das máquinas como meta da célula<small className="block text-xs text-muted-foreground">{useMachines ? 'A meta do turno será a soma das máquinas que produzirem; máquina sem produção fica inativa e fora da meta.' : 'A célula continua com a meta própria cadastrada em Metas Produtivas. As metas das máquinas aparecem no relatório manual e no Painel.'}</small></span></label>
        </fieldset>}

        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancelar</Button>
          {canEdit && <Button type="submit" disabled={saving}>{saving ? 'Salvando…' : machine ? 'Salvar máquina' : 'Cadastrar máquina'}</Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
