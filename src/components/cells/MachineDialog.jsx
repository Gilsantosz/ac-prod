import { plainCellName } from '@/lib/cellNames';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Factory, Gauge, Target, Users } from 'lucide-react';
import { toast } from 'sonner';
import { withoutThousands } from '@/lib/brNumber';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { createWorkstation, findSameWorkstation, updateCell, updateWorkstation } from '@/lib/cellsGoalsService';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { saveWorkstationTeam, workstationTeam } from '@/lib/workstationTeam';
import WorkstationTeamField from './WorkstationTeamField';
import { Link } from 'react-router-dom';
import { effectiveMachineGoals, hoursFromCapacity, saveMachineGoal } from '@/lib/machineGoals';
import { capacityUrl } from '@/lib/capacityEngineNavigation';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';

export const MACHINE_SHIFTS = [['1º Turno', 'hoursShift1'], ['2º Turno', 'hoursShift2'], ['3º Turno', 'hoursShift3']];
const UNITS = [['peças', 'Peças'], ['metros', 'Metros'], ['chapas', 'Chapas'], ['capas', 'Capas'], ['volumes', 'Volumes']];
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
    return { shift, hours: Number(cell?.[hoursKey]) || 0, target: goal ? Number(goal.target) : null, basis: goal?.target_basis || null,
      capacity: goal?.capacity ? Number(goal.capacity) : null, nominal: goal?.nominal_capacity ? Number(goal.nominal_capacity) : null };
  });
  const base = shifts.find((item) => item.target != null && item.hours > 0);
  const hourly = (field) => base && base[field] != null ? round(base[field] / base.hours) : null;
  return { shifts, perHour: { target: hourly('target'), capacity: hourly('capacity'), nominal: hourly('nominal') }, configured: current.length > 0 };
}

const NO_TEAM_CHANGE = Object.freeze({ add: [], remove: [] });
const blank = (cellName) => ({ cell: cellName || '', name: '', unit: 'peças', station: '', active: true, nominal: '', real: '', target: '' });

/** Capacidade do turno × meta do turno: folga, falta ou o que ainda não dá para comparar. */
function Comparison({ capacity, target, nominalOnly, active }) {
  if (!active) return <span className="text-xs text-muted-foreground">—</span>;
  if (capacity == null) return <span className="text-xs text-muted-foreground">{target > 0 ? 'falta a capacidade' : '—'}</span>;
  if (!(target > 0)) return <span className="text-xs text-muted-foreground">sem meta</span>;
  const gap = capacity - target;
  return <span className="machine-gap" data-short={gap < -0.005}>{gap < -0.005 ? `faltam ${fmtNumber(-gap)}` : `folga de ${fmtNumber(gap)}`}{nominalOnly ? <small> pela nominal</small> : null}</span>;
}

/** Metas próprias vigentes da célula por turno, na unidade pedida (null sem meta). */
export function cellOwnGoals(cellGoals = [], cellName, unit) {
  return MACHINE_SHIFTS.map(([shift]) => {
    const goal = cellGoals.find((item) => cellKey(item.cell_name || item.area_name) === cellKey(cellName) && String(item.shift || '').trim() === shift
      && normalizeProductionUnit(item.metric_unit) === unit);
    return goal && Number(goal.target) > 0 ? Number(goal.target) : null;
  });
}
const shiftList = (values) => MACHINE_SHIFTS.map(([shift], index) => values[index] == null ? null : `${shift.replace(' Turno', '')} ${fmtNumber(values[index])}`).filter(Boolean).join(' · ');

/** Cadastro único de máquina ou posto de trabalho: identificação, capacidade produtiva
 * por hora (nominal e real) e meta, convertidas para cada turno pelas horas da célula
 * (que vêm da Capacidade), e o modo de somar na meta da célula. Usado pelo topo da
 * página, pela célula e pelo modal. */
export default function MachineDialog({ open, onOpenChange, machine = null, defaultCell = '', initial = null, cells = [], machines = [], goals = [], cellGoals = [], canEdit = false, onSaved,
  onEditExisting, team = null, createMachine = createWorkstation, updateMachine = updateWorkstation, updateCellMode = updateCell, saveGoal = saveMachineGoal, saveTeam = saveWorkstationTeam }) {
  const [form, setForm] = useState(() => blank(defaultCell));
  const [useMachines, setUseMachines] = useState(false);
  const [saving, setSaving] = useState(false);
  // Valores carregados ao abrir: sem mudança neles, as metas por turno vigentes ficam como estão.
  const [loaded, setLoaded] = useState(null);
  // Meta lançada por turno (a mesma da célula): não vira valor por hora arredondado.
  const [fixedTargets, setFixedTargets] = useState(null);
  const [problem, setProblem] = useState(null);
  const [teamChange, setTeamChange] = useState(NO_TEAM_CHANGE);
  // Máquina já criada numa tentativa anterior que falhou depois (meta ou modo da célula).
  const createdId = useRef(null);
  const cell = cells.find((item) => cellKey(item.name) === cellKey(form.cell));
  useEffect(() => {
    if (!open) return;
    createdId.current = null;
    setFixedTargets(null);
    setProblem(null);
    setTeamChange(NO_TEAM_CHANGE);
    if (machine) {
      const owner = cells.find((item) => cellKey(item.name) === cellKey(machine.cell_name));
      const { perHour } = machineCapacity(machine, owner, goals);
      const next = { cell: owner?.name || machine.cell_name || '', name: machine.name || '', unit: machine.metric_unit || 'peças', station: machine.station_name || '', active: machine.active !== false,
        nominal: perHour.nominal == null ? '' : String(perHour.nominal), real: perHour.capacity == null ? '' : String(perHour.capacity), target: perHour.target == null || perHour.target === 0 ? '' : String(perHour.target) };
      setForm(next);
      setLoaded(next);
    } else { setForm({ ...blank(defaultCell || cells[0]?.name), ...(initial || {}) }); setLoaded(null); }
    // Só ao abrir: edições do formulário não devem ser sobrescritas por recargas.
  }, [open, machine?.id]);
  useEffect(() => { setUseMachines(cell?.goal_mode === 'machines'); }, [cell?.id, cell?.goal_mode, open]);
  const change = (key) => (event) => { if (key === 'target') setFixedTargets(null); if (key === 'name' || key === 'cell') setProblem(null); setForm((value) => ({ ...value, [key]: event.target.type === 'number' ? withoutThousands(event.target.value) : event.target.value })); };
  const unit = normalizeProductionUnit(form.unit, 'pieces');
  const hoursOf = (owner, index) => Number(owner?.[MACHINE_SHIFTS[index][1]]) || 0;
  // Turno desligado: a meta por hora continua guardada na régua dele, para quando voltar a rodar.
  const savedHours = (index) => hoursOf(cell, index) || (hoursFromCapacity(cell) ? Number(cell.shift_hours.base?.[`shift${index + 1}`]) || 0 : 0);
  const loadedCell = loaded ? cells.find((item) => cellKey(item.name) === cellKey(loaded.cell)) : null;
  const sameHours = Boolean(loaded) && MACHINE_SHIFTS.every((_, index) => hoursOf(cell, index) === hoursOf(loadedCell, index));
  const currentShifts = machine ? machineCapacity(machine, cell, goals).shifts : [];
  // Campo sem mudança mantém o valor vigente de cada turno; campo alterado = valor por hora × horas do turno.
  const kept = (key) => Boolean(loaded) && sameHours && form.unit === loaded.unit && form[key] === loaded[key] && !(key === 'target' && fixedTargets);
  const unchanged = Boolean(loaded) && ['nominal', 'real', 'target'].every(kept);
  const shiftValues = (key, field, hoursFor) => MACHINE_SHIFTS.map((_, index) => {
    if (key === 'target' && fixedTargets) return fixedTargets[index];
    const current = currentShifts[index]?.[field];
    if (kept(key) && (current != null || form[key] === '' || unchanged)) return current ?? null;
    const hours = hoursFor(index);
    return form[key] === '' || !(hours > 0) ? null : round(Number(form[key]) * hours);
  });
  const active = MACHINE_SHIFTS.map((_, index) => hoursOf(cell, index) > 0);
  // Mesmo nome na mesma célula (maiúscula, acento e espaço não contam): avisa antes de gravar e leva ao cadastro que existe.
  const staying = team ? workstationTeam(team.operators, machine?.id || createdId.current).filter(({ operator }) => !teamChange.remove.includes(operator.id) && !teamChange.add.some((item) => item.id === operator.id)) : [];
  const teamSize = staying.length + (form.active ? teamChange.add.length : 0);
  // Posto que muda de célula leva a equipe: sem isso, a coleta da célula nova recusava quem trabalha nele.
  const moving = Boolean(machine) && Boolean(cell) && cellKey(machine.cell_name) !== cellKey(form.cell);
  // O banco só liga pessoas a posto em uso; fora de uso, a equipe fica como está até ele voltar.
  const teamPlan = !form.active ? NO_TEAM_CHANGE : moving ? { ...teamChange, add: [...staying.map(({ operator, principal }) => ({ id: operator.id, principal })), ...teamChange.add] } : teamChange;
  const twin = cell && form.name.trim() ? findSameWorkstation(machines, { name: form.name, cell_name: cell.name }, [machine?.id, createdId.current]) || problem?.existing || null : null;
  const visible = (values) => values.map((value, index) => active[index] ? value : null);
  const preview = { target: visible(shiftValues('target', 'target', (index) => hoursOf(cell, index))), real: visible(shiftValues('real', 'capacity', (index) => hoursOf(cell, index))),
    nominal: visible(shiftValues('nominal', 'nominal', (index) => hoursOf(cell, index))) };
  const capacityChanged = !unchanged;
  const keepShifts = Boolean(machine) && !capacityChanged && currentShifts.some((item) => item.target != null);
  const uneven = keepShifts && currentShifts.some((item) => item.target != null && item.hours > 0 && Math.abs(item.target / item.hours - Number(form.target)) > 0.01);
  const shortShifts = MACHINE_SHIFTS.filter((_, index) => {
    const capacity = preview.real[index] ?? preview.nominal[index], target = preview.target[index];
    return active[index] && capacity != null && target > 0 && capacity < target - 0.005;
  }).map(([shift]) => shift);
  const ownGoals = visible(cellOwnGoals(cellGoals, cell?.name, unit));
  const hasOwnGoal = ownGoals.some((value) => value != null);
  const useCellGoal = () => {
    const index = ownGoals.findIndex((value) => value != null);
    setFixedTargets(ownGoals);
    setForm((value) => ({ ...value, target: String(round(ownGoals[index] / hoursOf(cell, index))) }));
  };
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
    if (!cell || !name) return toast.error('Escolha a célula e informe a máquina ou o posto.');
    if (twin) return toast.error(`${twin.name} já está cadastrada em ${plainCellName(cell.name)}. Abra esse cadastro ou use outro nome.`);
    const numbers = { nominal: Number(form.nominal), real: Number(form.real), target: Number(form.target) };
    const anyCapacity = [form.nominal, form.real, form.target].some((value) => value !== '');
    if (form.target !== '' && !(numbers.target >= 0)) return toast.error('A meta por hora não pode ser negativa.');
    if (form.nominal !== '' && !(numbers.nominal > 0)) return toast.error('A capacidade nominal precisa ser maior que zero.');
    if (form.real !== '' && !(numbers.real > 0)) return toast.error('A capacidade real precisa ser maior que zero.');
    if (form.nominal !== '' && form.real !== '' && numbers.real > numbers.nominal) return toast.error('A capacidade real não pode ser maior que a nominal.');
    if (anyCapacity && !MACHINE_SHIFTS.some(([, key]) => Number(cell[key]) > 0)) return toast.error('Cadastre os turnos em Capacidade > Configurar antes de informar a capacidade.');
    setSaving(true);
    try {
      const payload = { name, cell_name: cell.sourceName || cell.name, station_name: form.station.trim(), metric_unit: form.unit, active: form.active };
      const existingId = machine?.id || createdId.current;
      const saved = existingId ? await updateMachine(existingId, payload) : await createMachine(payload);
      const id = existingId || saved?.id;
      if (!machine && id) createdId.current = id;
      if (anyCapacity && id && capacityChanged) {
        const targets = shiftValues('target', 'target', savedHours), reals = shiftValues('real', 'capacity', savedHours), nominals = shiftValues('nominal', 'nominal', savedHours);
        for (const [index, [shift]] of MACHINE_SHIFTS.entries()) {
          // Capacidade sem meta própria grava meta 0 (sem meta): a Capacidade usa a capacidade e compara com a meta da célula.
          const target = targets[index] ?? (reals[index] != null || nominals[index] != null ? 0 : null);
          if (target == null) continue;
          await saveGoal({ date: today(), shift, machine_id: id, metric_unit: unit, target,
            capacity: reals[index] ?? '', nominal_capacity: nominals[index] ?? '',
            target_basis: fixedTargets ? 'shift' : kept('target') ? currentShifts[index]?.basis || 'shift' : 'hour' });
        }
      }
      if (useMachines !== (cell.goal_mode === 'machines')) await updateCellMode(cell.id, { goal_mode: useMachines ? 'machines' : 'cell' });
      const teamChanged = teamPlan.add.length + teamPlan.remove.length;
      const result = teamChanged && id ? await saveTeam({ operators: team.operators, cellId: cell.id, machineId: id, ...teamPlan,
        cellOfMachine: Object.fromEntries(machines.map((item) => [item.id, cells.find((owner) => cellKey(owner.name) === cellKey(item.cell_name))?.id])) }) : { saved: [], failed: [] };
      if (result.failed.length) {
        const waiting = new Set(result.failed.map(({ operator }) => operator.id));
        setTeamChange({ add: teamPlan.add.filter((item) => waiting.has(item.id)), remove: teamPlan.remove.filter((item) => waiting.has(item)) });
        setProblem({ message: `${name} foi salva, mas a equipe ficou incompleta. ${result.failed.map(({ operator, message }) => `${operator.name}: ${message}`).join(' ')}` });
        await onSaved?.({ team: result.saved.length > 0 });
        return;
      }
      const entered = teamChange.add.length ? ` Equipe: ${teamChange.add.length} ${teamChange.add.length === 1 ? 'pessoa' : 'pessoas'}.` : '';
      toast.success(`${machine ? `${name} atualizada.` : `${name} cadastrada em ${plainCellName(cell.name)}.`}${entered}`);
      onOpenChange(false);
      await onSaved?.({ team: teamChanged > 0, cell: cell.id });
    } catch (error) {
      const message = friendlyErrorMessage(error, 'Não foi possível salvar a máquina.');
      const created = !machine && createdId.current;
      setProblem({ message: created ? `${name} já foi cadastrada, mas faltou completar: ${message} Confira e use Cadastrar de novo; não vai duplicar.` : message, existing: error?.existing || null });
      toast.error(message);
      // A máquina que já entrou aparece na lista mesmo se a pessoa fechar a janela agora.
      if (created) await onSaved?.({});
    } finally { setSaving(false); }
  }

  return <Dialog open={open} onOpenChange={(value) => !saving && onOpenChange(value)}>
    <DialogContent className="leoflow-design-dialog cells-admin-dialog max-h-[92vh] overflow-y-auto sm:max-w-[720px]">
      <DialogHeader>
        <DialogTitle className="font-bold text-foreground">{machine ? `Editar ${machine.name}` : 'Nova máquina/posto'}</DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">Cadastre uma máquina ou um posto de trabalho sem máquina. A capacidade diz o que a máquina faz; a meta, o que a fábrica precisa. A tela mostra, em cada turno, se a capacidade alcança a meta.</DialogDescription>
      </DialogHeader>
      <form onSubmit={save} className="machine-form min-w-0 pt-2" aria-label="Cadastro de máquina ou posto">
        <fieldset className="machine-section" disabled={!canEdit || saving}>
          <legend><b className="machine-step" aria-hidden="true">1</b><Factory className="size-4" aria-hidden="true" />Máquina/Posto e célula</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold">Célula produtiva
              <select aria-label="Célula da máquina" className={control} value={form.cell} onChange={change('cell')} required>
                <option value="">Selecione a célula</option>{cells.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></label>
            <label className="space-y-1 text-xs font-semibold">Máquina/Posto
              <Input aria-label="Máquina/Posto" value={form.name} onChange={change('name')} maxLength={80} placeholder="Ex.: Homag 1, Montagem de módulo" required /></label>
            <label className="space-y-1 text-xs font-semibold">Unidade de produção
              <select aria-label="Unidade de produção da máquina" className={control} value={form.unit} onChange={change('unit')}>{UNITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="space-y-1 text-xs font-semibold">Código (opcional)
              <Input aria-label="Código da máquina ou do posto" value={form.station} onChange={change('station')} maxLength={40} placeholder="Ex.: 01" /></label>
          </div>
          {twin && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-100">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1"><strong>{twin.name}</strong> já está cadastrada em {cell.name}{twin.active === false ? ', fora de uso' : ''}.</span>
            {onEditExisting && <Button type="button" size="sm" variant="outline" onClick={() => onEditExisting(machines.find((item) => item.id === twin.id) || twin, { activate: twin.active === false })}>{twin.active === false ? 'Abrir e pôr em uso' : 'Abrir este cadastro'}</Button>}
          </div>}
          {moving && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">{machine.name} sai de {machine.cell_name} e vai para {form.cell}. As metas acompanham, e na Capacidade passa a contar na etapa da nova célula.{form.active && staying.length > 0 && ` A equipe (${staying.length} ${staying.length === 1 ? 'pessoa' : 'pessoas'}) vai junto e continua liberada em ${machine.cell_name}.`}{!team && ' Peça a quem cuida dos colaboradores para liberar a equipe na nova célula.'}</p>}
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"><span><strong className="block text-xs">Em uso</strong><span className="text-xs text-muted-foreground">Fora de uso, não aparece na coleta, não soma na meta e sai do cálculo da Capacidade.</span></span>
            <Switch aria-label="Em uso" checked={form.active} onCheckedChange={(value) => setForm((current) => ({ ...current, active: value }))} /></label>
        </fieldset>

        <fieldset className="machine-section" disabled={!canEdit || saving}>
          <legend><b className="machine-step" aria-hidden="true">2</b><Gauge className="size-4" aria-hidden="true" />Capacidade da máquina por hora ({getUnitLabel(unit)})<span className="text-xs font-normal text-muted-foreground">opcional</span></legend>
          <p className="machine-explain">O que a máquina consegue fazer, não o que a fábrica precisa. É com ela que a Capacidade confere se a máquina e a equipe escalada alcançam a meta.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold">Capacidade nominal/h<Input aria-label="Capacidade nominal por hora" type="number" min="0" step="any" value={form.nominal} onChange={change('nominal')} placeholder="Catálogo do fabricante" />
              <small className="machine-hint">O máximo do catálogo, sem nenhuma parada.</small></label>
            <label className="space-y-1 text-xs font-semibold">Capacidade real/h<Input aria-label="Capacidade real por hora" type="number" min="0" step="any" value={form.real} onChange={change('real')} placeholder="O que entrega na prática" />
              <small className="machine-hint">O que ela entrega numa hora boa da rotina, já com troca de chapa, ajustes e pequenas paradas.</small></label>
          </div>
          {form.real === '' && form.nominal !== '' && <p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">Sem a capacidade real, a Capacidade usa a nominal com o desconto de eficiência do setor.</p>}
        </fieldset>

        <fieldset className="machine-section" disabled={!canEdit || saving}>
          <legend><b className="machine-step" aria-hidden="true">3</b><Target className="size-4" aria-hidden="true" />Meta do posto por hora ({getUnitLabel(unit)})<span className="text-xs font-normal text-muted-foreground">opcional</span></legend>
          <p className="machine-explain">O compromisso de produção: quanto a fábrica precisa que este posto entregue. Não muda a capacidade da máquina.</p>
          {!machine && form.target === '' && <p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">Posto sem meta própria? Deixe em branco. {hasOwnGoal ? <>Vale a meta da célula {cell.name} ({shiftList(ownGoals)} {getUnitLabel(unit)}), e o posto só entra na conta da capacidade quando tiver alguém na equipe.</> : 'Ele fica cadastrado para a coleta e a escala, e a meta pode ser informada depois.'}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold">Meta/h<Input aria-label="Meta por hora" type="number" min="0" step="any" value={form.target} onChange={change('target')} placeholder="Compromisso de produção" /></label>
            {hasOwnGoal && !useMachines && !fixedTargets && ownGoals.some((value, index) => value != null && value !== preview.target[index])
              && <div className="flex items-end"><Button type="button" size="sm" variant="outline" onClick={useCellGoal}>Usar a meta da célula ({shiftList(ownGoals)})</Button></div>}
          </div>
          <div className="overflow-x-auto"><table className="machine-compare w-full text-left text-sm" aria-label="Valores por turno da máquina"><thead><tr className="text-xs text-muted-foreground"><th className="p-1.5 font-medium">Turno</th><th className="p-1.5 font-medium">Horas</th><th className="machine-compare-nominal p-1.5 font-medium">Cap. nominal</th><th className="p-1.5 font-medium">Cap. real</th><th className="p-1.5 font-medium">Meta</th><th className="p-1.5 font-medium"><span className="machine-compare-long">Capacidade × meta</span><span className="machine-compare-short">Situação</span></th></tr></thead>
            <tbody>{MACHINE_SHIFTS.map(([shift, hoursKey], index) => <tr key={shift} className="border-t"><td className="p-1.5">{shift}</td><td className="p-1.5 tabular-nums">{active[index] || !hoursFromCapacity(cell) ? `${fmtNumber(cell?.[hoursKey])}h` : <span className="text-xs text-muted-foreground">Turno inativo</span>}</td><td className="machine-compare-nominal p-1.5 tabular-nums">{fmtNumber(preview.nominal[index])}</td><td className="p-1.5 tabular-nums">{fmtNumber(preview.real[index])}</td><td className="p-1.5 tabular-nums">{fmtNumber(preview.target[index] || null)}</td><td className="p-1.5"><Comparison capacity={preview.real[index] ?? preview.nominal[index]} nominalOnly={preview.real[index] == null && preview.nominal[index] != null} target={preview.target[index]} active={active[index]} /></td></tr>)}</tbody></table></div>
          {shortShifts.length > 0 && <p role="status" className="machine-short"><AlertTriangle className="size-4 shrink-0" aria-hidden="true" /><span>Com a equipe completa, a máquina não alcança a meta no {shortShifts.join(' e no ')}. Para bater a meta, precisa de mais uma máquina, mais horas ou uma meta revista.</span></p>}
          <p className="text-xs text-muted-foreground">{fixedTargets
            ? 'A meta é a mesma da célula em cada turno, sem arredondar por hora. Vale a partir de hoje.'
            : keepShifts
              ? `Metas vigentes de cada turno${uneven ? ' (com ajuste por turno)' : ''}. Salvar sem mudar os valores por hora mantém essas metas; mudar um valor recalcula os turnos a partir de hoje.`
              : 'Valor do turno = valor por hora × horas do turno. Vale a partir de hoje; o histórico fica em Metas Produtivas.'}
            {hoursFromCapacity(cell) && <> As horas vêm de <Link className="font-semibold text-primary underline" to={capacityUrl({ aba: 'configurar' })} onClick={() => onOpenChange(false)}>Capacidade &gt; Configurar &gt; Turnos</Link>.</>}</p>
        </fieldset>

        {cell && <fieldset className="machine-section" disabled={!canEdit || saving}>
          <legend><b className="machine-step" aria-hidden="true">4</b><Target className="size-4" aria-hidden="true" />Meta da célula {cell.name}</legend>
          <p className="text-sm">Como as {othersCount + (form.active ? 1 : 0)} máquinas/postos em uso nesta célula trabalham?</p>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="cell-goal-mode" className="mt-1" aria-label="Em sequência: vale a meta da célula" checked={!useMachines} onChange={() => setUseMachines(false)} />
            <span>Em sequência, a mesma peça passa por todos<small className="block text-xs text-muted-foreground" aria-label="Meta própria da célula">{hasOwnGoal
              ? <>Meta da célula: <strong>{shiftList(ownGoals)} {getUnitLabel(unit)}</strong>, a mesma em cada posto. Não soma.</>
              : 'A célula ainda não tem meta própria nesta unidade. Cadastre em Metas Produtivas; até lá o Painel usa a soma.'}</small></span></label>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="cell-goal-mode" className="mt-1" aria-label="Em paralelo: usar a soma das máquinas como meta da célula" checked={useMachines} onChange={() => setUseMachines(true)} />
            <span>Em paralelo, cada um faz peças diferentes<small className="block text-xs text-muted-foreground" aria-label="Meta da célula com as máquinas">Meta da célula: <strong>{shiftList(visible(cellTotals || []))} {getUnitLabel(unit)}</strong>, a soma de quem produzir no turno.</small></span></label>
          {!useMachines && othersCount > 0 && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">Na sequência, lance a produção da célula só no último posto. Se cada etapa precisa do próprio apontamento, use uma célula por etapa: a mesma peça lançada em três postos da mesma célula conta três vezes.</p>}
        </fieldset>}

        {team && cell && !form.active && <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">Posto fora de uso: ligue “Em uso” para montar a equipe dele.</p>}
        {team && cell && form.active && <fieldset className="machine-section" disabled={!canEdit || saving}>
          <legend><b className="machine-step" aria-hidden="true">5</b><Users className="size-4" aria-hidden="true" />Equipe do posto<span className="text-xs font-normal text-muted-foreground">opcional</span></legend>
          <p className="text-xs text-muted-foreground">Quem entra aqui já fica liberado na coleta desta célula e na escala da Capacidade, no turno do cadastro dele.</p>
          <WorkstationTeamField operators={team.operators} loading={team.loading} error={team.error} machineId={machine?.id || createdId.current} machineName={form.name.trim()} value={teamChange} onChange={setTeamChange} disabled={!canEdit || saving} />
        </fieldset>}

        {problem?.message && !twin && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{problem.message}</p>}
        <div className="machine-footer">
          <p aria-live="polite">{form.name.trim() && cell ? <><strong>{form.name.trim()}</strong> em {cell.name} · {form.target !== '' ? `meta ${fmtNumber(Number(form.target))} ${getUnitLabel(unit)}/h` : 'sem meta própria'}{team ? ` · ${teamSize} ${teamSize === 1 ? 'pessoa' : 'pessoas'}` : ''}{form.active ? '' : ' · fora de uso'}</> : 'Escolha a célula e dê um nome ao posto.'}</p>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancelar</Button>
          {canEdit && <Button type="submit" disabled={saving || Boolean(twin)}>{saving ? 'Salvando…' : machine ? 'Salvar' : 'Cadastrar'}</Button>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
