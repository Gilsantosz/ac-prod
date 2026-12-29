import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { withoutThousands } from '@/lib/brNumber';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Loader2, Pencil, Save, Search, UserPlus, UsersRound, X } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { effectiveMachineGoals, fetchMachineGoals } from "@/lib/machineGoals";
import { cellsCatalogUrl } from "@/lib/capacityEngineNavigation";
import { Button } from "@/components/ui/button";
import {
  DEFAULT_BREAK_MINUTES,
  DEFAULT_DSDQ_MINUTES,
  DEFAULT_SHIFTS,
  SHIFT_CODES,
  SKILL_LEVELS,
  UNITS,
  buildSetupDraft,
  buildSetupItems,
  newId,
  saveCapacitySetup,
  shiftWorkMinutes,
  todayIso,
  validateSetupDraft,
  formatNumber,
} from "@/lib/capacityEngineService";
import {
  EMPTY_FILTERS,
  MACHINE_SITUATIONS,
  OPERATOR_SITUATIONS,
  cellOptions,
  filterMachines,
  filterOperators,
  hasActiveFilters,
  machineCrew,
  operatorCells,
  shiftLabel,
  shiftOptions,
  staffingCoverage,
} from "@/lib/capacityEngineFilters";
import CollectionNoticeSettings from "./CollectionNoticeSettings";
import OperatorPicker from "./OperatorPicker";

const STEPS = [
  { key: "turnos", label: "Turnos" },
  { key: "tipos", label: "Tipos de máquina" },
  { key: "maquinas", label: "Máquinas e postos" },
  { key: "habilidades", label: "Habilidades" },
  { key: "escala", label: "Escala padrão" },
  { key: "resumo", label: "Conferir e salvar" },
];
const WEEKDAYS = [
  [1, "Seg"], [2, "Ter"], [3, "Qua"], [4, "Qui"], [5, "Sex"], [6, "Sáb"], [7, "Dom"],
];
const field = "h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const SOURCE_LABELS = {
  operator_machine_assignments: "vínculo de máquina",
  hr_allocations: "alocação do RH",
  operators: "máquina principal",
};

/** initialStep e initialShift: outras telas abrem o assistente no passo e no turno em que está o problema. */
export default function CapacitySetupWizard({ state, onSaved, initialStep, initialShift }) {
  const [draft, setDraft] = useState(() => buildSetupDraft(state));
  const [step, setStep] = useState(() => Math.max(0, STEPS.findIndex((item) => item.key === initialStep)));
  const [saving, setSaving] = useState(false);
  // Os filtros ficam no assistente: voltar a um passo mantém o recorte escolhido.
  const [skillFilters, setSkillFilters] = useState(EMPTY_FILTERS);
  const [staffFilters, setStaffFilters] = useState(() => ({ ...EMPTY_FILTERS, shift: (draft.shifts.find((s) => s.active && s.code === initialShift) ?? draft.shifts.find((s) => s.active))?.code ?? "T1" }));
  const request = useRef({ fingerprint: null, id: null });
  const operators = state.operators ?? [];
  const operatorName = useMemo(() => new Map(operators.map((o) => [o.id, o.name])), [operators]);
  const includedMachines = draft.machines.filter((m) => m.included);
  const usedTypeKeys = new Set(includedMachines.map((m) => m.type_key));
  const usedTypes = draft.types.filter((t) => usedTypeKeys.has(t.key));
  const problems = validateSetupDraft(draft);
  const canEdit = state.permissions?.configure === true;

  const update = (fn) => setDraft((current) => fn(structuredCloneDraft(current)));

  async function save() {
    if (problems.length) {
      toast.error(problems[0]);
      return;
    }
    const items = buildSetupItems(draft, { staffing: state.staffing, today: todayIso() });
    const fingerprint = JSON.stringify([state.workspace?.id, state.workspace?.generation, items.map(({ entity, operation, expected_revision, payload }) => [entity, operation, expected_revision, { ...payload, id: undefined }])]);
    if (request.current.fingerprint !== fingerprint) request.current = { fingerprint, id: newId() };
    setSaving(true);
    try {
      const result = await saveCapacitySetup({ items, requestId: request.current.id, workspace: state.workspace });
      request.current = { fingerprint: null, id: null };
      toast.success(`Configuração salva (${result.count} itens).`);
      onSaved?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 pb-24" aria-label="Assistente de configuração da capacidade">
      <ol className="flex flex-wrap gap-2" aria-label="Passos">
        {STEPS.map((s, index) => (
          <li key={s.key}>
            <button
              type="button"
              onClick={() => setStep(index)}
              aria-current={index === step ? "step" : undefined}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${index === step ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
            >
              <span className="font-semibold tabular-nums">{index + 1}</span>
              {s.label}
            </button>
          </li>
        ))}
      </ol>

      {!canEdit && (
        <p role="note" className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          Você pode conferir a configuração, mas só quem configura pessoas no setor pode salvar.
        </p>
      )}

      <div className="rounded-lg border border-border bg-card p-4">
        {step === 0 && <ShiftsStep draft={draft} update={update} />}
        {step === 1 && <TypesStep draft={draft} update={update} usedTypeKeys={usedTypeKeys} />}
        {step === 2 && <MachinesStep draft={draft} update={update} />}
        {step === 3 && <SkillsStep draft={draft} update={update} operators={operators} types={usedTypes} machines={includedMachines} filters={skillFilters} setFilters={setSkillFilters} />}
        {step === 4 && <StaffingStep draft={draft} update={update} operators={operators} machines={includedMachines} operatorName={operatorName} filters={staffFilters} setFilters={setStaffFilters} />}
        {step === 5 && <SummaryStep draft={draft} problems={problems} types={usedTypes} machines={includedMachines}
          onStaff={(code) => { setStaffFilters({ ...EMPTY_FILTERS, shift: code, situation: "sem_operador" }); setStep(4); }} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
          <ChevronLeft className="size-4" />Voltar
        </Button>
        <div className="flex gap-2">
          {step < STEPS.length - 1 && (
            <Button variant="outline" onClick={() => setStep((s) => s + 1)}>
              Próximo<ChevronRight className="size-4" />
            </Button>
          )}
          <Button onClick={save} disabled={!canEdit || saving || problems.length > 0}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            Salvar configuração
          </Button>
        </div>
      </div>
    </section>
  );
}

function structuredCloneDraft(draft) {
  return {
    ...draft,
    settings: { ...draft.settings },
    shifts: draft.shifts.map((s) => ({ ...s })),
    types: draft.types.map((t) => ({ ...t })),
    machines: draft.machines.map((m) => ({ ...m })),
    staffing: draft.staffing.map((s) => ({ ...s })),
    skills: new Map(draft.skills),
  };
}

function StepIntro({ title, children }) {
  return (
    <div className="mb-3">
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

// Mesma barra de filtros da tela Operadores: busca, célula, turno e situação.
function FilterBar({ noun, filters, setFilters, placeholder, cells, shifts, allShifts, situations }) {
  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));
  return (
    <div className="capacity-filters" role="search" aria-label={`Filtros de ${noun}`}>
      <div className="capacity-filter-search">
        <Search aria-hidden="true" />
        <input type="search" aria-label={`Buscar ${noun}`} placeholder={placeholder} value={filters.search} onChange={set("search")} />
      </div>
      <select aria-label={`Filtrar ${noun} por célula`} value={filters.cell} onChange={set("cell")}>
        <option value="all">Todas as células</option>
        {cells.map((cell) => <option key={cell} value={cell}>{cell}</option>)}
      </select>
      <select aria-label={allShifts ? `Filtrar ${noun} por turno` : "Turno da escala"} value={filters.shift} onChange={set("shift")}>
        {allShifts && <option value="all">Todos os turnos</option>}
        {shifts.map((code) => <option key={code} value={code}>{shiftLabel(code)}</option>)}
      </select>
      <select aria-label={`Filtrar ${noun} por situação`} value={filters.situation} onChange={set("situation")}>
        {situations.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
    </div>
  );
}

function FilterSummary({ shown, total, noun, active, onClear }) {
  return (
    <div className="capacity-filter-summary">
      <span role="status">Mostrando {shown} de {total} {noun}</span>
      {active && <button type="button" onClick={onClear}>Limpar filtros</button>}
    </div>
  );
}

function ShiftsStep({ draft, update }) {
  const free = SHIFT_CODES.filter((code) => !draft.shifts.some((s) => s.code === code));
  return (
    <div>
      <StepIntro title="Turnos">
        Início, fim, refeição e DS/DQ de cada turno. Refeição e DS/DQ saem do tempo produtivo; na jornada do colaborador só a
        refeição vira intervalo. Este é o horário de todo o sistema: ao salvar, as células, as metas por hora das máquinas, o Painel,
        a Central e os apontamentos passam a usar estas horas. Turno desligado fica fora de todos eles.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">Turno</th><th className="p-2">Início</th><th className="p-2">Fim</th><th className="p-2">Refeição (min)</th><th className="p-2">DS e DQ (min)</th><th className="p-2">Dias</th><th className="p-2">Produtivo</th><th className="p-2">Ativo</th></tr>
          </thead>
          <tbody>
            {draft.shifts.map((shift, index) => (
              <tr key={shift.code} className="border-t border-border">
                <td className="p-2 font-semibold">{shift.code}</td>
                <td className="p-2"><input aria-label={`Início do ${shift.code}`} type="time" className={field} value={shift.starts} onChange={(e) => update((d) => { d.shifts[index].starts = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`Fim do ${shift.code}`} type="time" className={field} value={shift.ends} onChange={(e) => update((d) => { d.shifts[index].ends = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`Refeição do ${shift.code}`} type="number" min="0" max="240" className={`${field} w-20`} value={shift.break_minutes} onChange={(e) => update((d) => { d.shifts[index].break_minutes = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`DS e DQ do ${shift.code}`} type="number" min="0" max="240" className={`${field} w-20`} value={shift.dsdq_minutes} onChange={(e) => update((d) => { d.shifts[index].dsdq_minutes = e.target.value; return d; })} /></td>
                <td className="p-2">
                  <div className="flex flex-wrap gap-1">
                    {WEEKDAYS.map(([day, label]) => {
                      const on = shift.weekdays.includes(day);
                      return (
                        <button key={day} type="button" aria-pressed={on} aria-label={`${label} no ${shift.code}`}
                          className={`rounded px-1.5 py-0.5 text-xs ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                          onClick={() => update((d) => { const w = new Set(d.shifts[index].weekdays); on ? w.delete(day) : w.add(day); d.shifts[index].weekdays = [...w].sort(); return d; })}>
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="p-2 tabular-nums">{formatNumber(shiftWorkMinutes(shift) / 60, 2)} h</td>
                <td className="p-2"><input aria-label={`${shift.code} ativo`} type="checkbox" checked={shift.active} onChange={(e) => update((d) => { d.shifts[index].active = e.target.checked; return d; })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {free.length > 0 && (
        <Button variant="outline" className="mt-3" onClick={() => update((d) => { d.shifts.push({ id: null, code: free[0], name: `${free[0].slice(1)}º turno`, starts: DEFAULT_SHIFTS[free[0]]?.starts ?? "21:45", ends: DEFAULT_SHIFTS[free[0]]?.ends ?? "06:30", break_minutes: DEFAULT_BREAK_MINUTES, dsdq_minutes: DEFAULT_DSDQ_MINUTES, weekdays: [1, 2, 3, 4, 5], active: true, revision: 0 }); return d; })}>
          Adicionar {free[0]}
        </Button>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="block text-muted-foreground">Peças por capa</span>
          <input type="number" min="1" className={`${field} w-full`} value={draft.settings.pieces_per_cover} onChange={(e) => update((d) => { d.settings.pieces_per_cover = e.target.value; return d; })} />
        </label>
        <label className="text-sm">
          <span className="block text-muted-foreground">Eficiência padrão (0 a 1)</span>
          <input type="number" min="0.1" max="1" step="0.01" className={`${field} w-full`} value={draft.settings.default_efficiency} onChange={(e) => update((d) => { d.settings.default_efficiency = e.target.value; return d; })} />
        </label>
      </div>
      <CollectionNoticeSettings
        enabled={draft.settings.show_own_absences_in_collection}
        notice={draft.settings.collection_notice}
        field={field}
        onChange={({ enabled, notice }) => update((d) => { d.settings.show_own_absences_in_collection = enabled; d.settings.collection_notice = notice; return d; })}
      />
    </div>
  );
}

function TypesStep({ draft, update, usedTypeKeys }) {
  return (
    <div>
      <StepIntro title="Tipos de máquina">
        Um tipo por etapa do roteiro. A taxa do tipo só vale para máquina sem capacidade no cadastro, e leva o desconto de eficiência. A meta nunca entra como capacidade.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">Nome</th><th className="p-2">Ordem</th><th className="p-2">Unidade</th><th className="p-2">Taxa do tipo (/h)</th><th className="p-2">Pessoas por máquina</th><th className="p-2">Máquinas</th></tr>
          </thead>
          <tbody>
            {draft.types.map((type, index) => (
              <tr key={type.key} className="border-t border-border">
                <td className="p-2"><input aria-label="Nome do tipo" className={`${field} w-48`} value={type.name} onChange={(e) => update((d) => { d.types[index].name = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`Ordem de ${type.name}`} type="number" min="0" className={`${field} w-16`} value={type.stage_order} onChange={(e) => update((d) => { d.types[index].stage_order = e.target.value; return d; })} /></td>
                <td className="p-2">
                  <select aria-label={`Unidade de ${type.name}`} className={field} value={type.unit} onChange={(e) => update((d) => { d.types[index].unit = e.target.value; return d; })}>
                    {UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                  </select>
                </td>
                <td className="p-2"><input aria-label={`Taxa de ${type.name}`} type="number" min="0" step="any" placeholder="sem taxa" className={`${field} w-28`} value={type.rate_per_hour ?? ""} onChange={(e) => update((d) => { d.types[index].rate_per_hour = withoutThousands(e.target.value); return d; })} /></td>
                <td className="p-2"><input aria-label={`Pessoas por máquina em ${type.name}`} type="number" min="1" max="20" className={`${field} w-16`} value={type.crew_required} onChange={(e) => update((d) => { d.types[index].crew_required = e.target.value; return d; })} /></td>
                <td className="p-2 tabular-nums text-muted-foreground">{draft.machines.filter((m) => m.included && m.type_key === type.key).length}{!usedTypeKeys.has(type.key) && " (sem uso)"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="outline" className="mt-3" onClick={() => update((d) => { d.types.push({ key: `new:${newId()}`, id: null, name: `Novo tipo ${d.types.length + 1}`, stage_code: "", stage_order: d.types.length + 1, unit: "pecas", rate_per_hour: null, crew_required: 1, revision: 0 }); return d; })}>
        Adicionar tipo
      </Button>
    </div>
  );
}

const SHIFT_NAMES = { T1: "1º Turno", T2: "2º Turno", T3: "3º Turno" };
/**
 * Capacidade por hora que o motor usa para a máquina, na mesma ordem do banco: a do cadastro (real, depois nominal) no
 * primeiro turno ativo que tiver; a taxa própria antiga; a taxa do tipo. null = sem capacidade.
 */
export function machineRate(machine, type, goals, shifts) {
  for (const shift of shifts.filter((item) => item.active !== false)) {
    const goal = goals.find((item) => item.machine_id === machine.machine_id && item.shift === SHIFT_NAMES[shift.code]);
    const hours = shiftWorkMinutes(shift) / 60;
    if (!goal || !(hours > 0)) continue;
    if (Number(goal.capacity) > 0) return { value: Number(goal.capacity) / hours, source: "capacidade real" };
    if (Number(goal.nominal_capacity) > 0) return { value: Number(goal.nominal_capacity) / hours, source: "nominal × eficiência" };
  }
  if (Number(machine.rate_per_hour) > 0) return { value: Number(machine.rate_per_hour), source: "taxa própria antiga" };
  if (Number(type?.rate_per_hour) > 0) return { value: Number(type.rate_per_hour), source: "taxa do tipo × eficiência" };
  return null;
}

function MachinesStep({ draft, update }) {
  const goals = useQuery({ queryKey: ["capacity-engine", "setup-machine-goals"], queryFn: ({ signal }) => fetchMachineGoals({ signal }), staleTime: 60000, retry: false });
  const current = useMemo(() => effectiveMachineGoals(goals.data ?? [], todayIso()), [goals.data]);
  return (
    <div>
      <StepIntro title="Máquinas e postos">
        O cadastro fica na aba Células, máquinas e metas; o que é cadastrado lá entra aqui sozinho. Marque quem entra no cálculo. A capacidade de cada máquina é a do cadastro dela (capacidade real); para mudar, edite a máquina. Pessoas herdam do tipo; só preencha o que for diferente.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">No cálculo</th><th className="p-2">Máquina/Posto</th><th className="p-2">Célula</th><th className="p-2">Tipo</th><th className="p-2">Capacidade (/h)</th><th className="p-2">Pessoas</th></tr>
          </thead>
          <tbody>
            {draft.machines.map((machine, index) => {
              const type = draft.types.find((t) => t.key === machine.type_key);
              return (
                <tr key={machine.machine_id} className="border-t border-border">
                  <td className="p-2"><input aria-label={`Incluir ${machine.name} (${machine.cell_name})`} type="checkbox" checked={machine.included} onChange={(e) => update((d) => { d.machines[index].included = e.target.checked; return d; })} /></td>
                  <td className="p-2 font-medium">{machine.name}</td>
                  <td className="p-2 text-muted-foreground">{machine.cell_name}</td>
                  <td className="p-2">
                    <select aria-label={`Tipo de ${machine.name} (${machine.cell_name})`} className={field} value={machine.type_key ?? ""} onChange={(e) => update((d) => { d.machines[index].type_key = e.target.value || null; return d; })}>
                      <option value="">Escolha…</option>
                      {draft.types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                    </select>
                  </td>
                  <td className="p-2">{(() => {
                    const rate = goals.isPending ? undefined : machineRate(machine, type, current, draft.shifts);
                    return <span className="flex items-center gap-2"><span className="tabular-nums">{rate === undefined ? "…" : rate ? <><strong>{formatNumber(rate.value, 1)}</strong><small className="block text-xs text-muted-foreground">{rate.source}</small></> : <span className="text-xs font-semibold text-violet-700 dark:text-violet-300">sem capacidade</span>}</span>
                      <Link className="inline-flex items-center gap-1 text-xs font-semibold text-primary underline-offset-2 hover:underline" to={cellsCatalogUrl(new URLSearchParams({ cell: machine.cell_name }).toString())} aria-label={`Editar a capacidade de ${machine.name} no cadastro`}><Pencil className="size-3" aria-hidden="true" />editar</Link></span>;
                  })()}</td>
                  <td className="p-2"><input aria-label={`Pessoas em ${machine.name}`} type="number" min="1" max="20" placeholder={String(type?.crew_required ?? 1)} className={`${field} w-16`} value={machine.crew_required ?? ""} onChange={(e) => update((d) => { d.machines[index].crew_required = e.target.value; return d; })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SkillsStep({ draft, update, operators, types, machines, filters, setFilters }) {
  const shown = useMemo(() => filterOperators(operators, { filters, draft, types }), [operators, filters, draft, types]);
  const cellsOf = useMemo(() => operatorCells(draft), [draft]);
  const levelOf = (operatorId, typeKey) => draft.skills.get(`${operatorId}|${typeKey}`)?.level ?? 0;
  const cycle = (operatorId, typeKey) =>
    update((d) => {
      const key = `${operatorId}|${typeKey}`;
      const cell = d.skills.get(key) ?? { level: 0, id: null, revision: 0, saved: null };
      d.skills.set(key, { ...cell, level: (cell.level + 1) % 5 });
      return d;
    });
  return (
    <div>
      <StepIntro title="Matriz de habilidades">
        Toque na célula para avançar o nível: 0 não opera, 1 em treino, 2 opera com apoio, 3 autônomo, 4 ensina. É ela que diz quem cobre quem.
      </StepIntro>
      <FilterBar noun="operadores" filters={filters} setFilters={setFilters} placeholder="Buscar por nome ou matrícula..."
        cells={cellOptions(machines)} shifts={shiftOptions(draft, operators)} allShifts situations={OPERATOR_SITUATIONS} />
      <FilterSummary shown={shown.length} total={operators.length} noun="operadores" active={hasActiveFilters(filters)} onClear={() => setFilters(EMPTY_FILTERS)} />
      {!types.length ? (
        <p className="text-sm text-muted-foreground">Inclua máquinas no cálculo para montar a matriz.</p>
      ) : (
        <div className="max-h-[60vh] overflow-auto">
          <table className="text-sm">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground">
              <tr><th className="p-2">Operador</th>{types.map((t) => <th key={t.key} className="p-2 text-center">{t.name}</th>)}</tr>
            </thead>
            <tbody>
              {!shown.length && (
                <tr><td colSpan={types.length + 1} className="p-4 text-center text-muted-foreground">Nenhum operador com esses filtros.</td></tr>
              )}
              {shown.map((operator) => (
                <tr key={operator.id} className="border-t border-border">
                  <td className="p-2 whitespace-nowrap">
                    {operator.name}<span className="ml-1 text-xs text-muted-foreground">{operator.shift_code ?? ""}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[operator.registration && `Matrícula ${operator.registration}`, [...(cellsOf.get(operator.id) ?? [])].join(", ") || "Fora da escala"].filter(Boolean).join(" · ")}
                    </span>
                  </td>
                  {types.map((t) => {
                    const level = levelOf(operator.id, t.key);
                    return (
                      <td key={t.key} className="p-1 text-center">
                        <button type="button" onClick={() => cycle(operator.id, t.key)}
                          aria-label={`${operator.name} em ${t.name}: nível ${level}, ${SKILL_LEVELS[level].label}`}
                          title={SKILL_LEVELS[level].label}
                          className={`size-8 rounded-md text-sm font-semibold tabular-nums ${level >= 3 ? "bg-primary text-primary-foreground" : level === 2 ? "bg-primary/40 text-foreground" : level === 1 ? "bg-muted text-foreground" : "bg-transparent text-muted-foreground border border-border"}`}>
                          {level}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              {draft.shifts.filter((s) => s.active).map((shift) => (
                <tr key={shift.code} className="border-t border-border text-muted-foreground">
                  <td className="p-2">Nível 3+ no {shift.code}</td>
                  {types.map((t) => (
                    <td key={t.key} className="p-2 text-center tabular-nums">
                      {operators.filter((o) => o.shift_code === shift.code && levelOf(o.id, t.key) >= 3).length}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

/** Põe os operadores na máquina no turno; quem já estava em outra máquina do turno muda para esta. */
function assignOperators(draft, { operatorIds, machineId, shift }) {
  for (const operatorId of operatorIds) {
    draft.staffing = draft.staffing.filter((s) => !(s.shift_code === shift && s.operator_id === operatorId && !s.id));
    const saved = draft.staffing.find((s) => s.shift_code === shift && s.operator_id === operatorId && s.id);
    if (saved) { saved.machine_id = machineId; saved.dirty = true; }
    else draft.staffing.push({ key: `n:${newId()}`, id: null, operator_id: operatorId, machine_id: machineId, shift_code: shift, fraction: 1, source: null, revision: 0 });
  }
  return draft;
}

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

/** Anel de cobertura: parte dos postos do turno com alguém escalado. */
function CoverageRing({ value, tone }) {
  const length = 2 * Math.PI * 20;
  return (
    <svg viewBox="0 0 48 48" className="staff-ring" data-tone={tone} aria-hidden="true">
      <circle cx="24" cy="24" r="20" className="staff-ring-track" />
      <circle cx="24" cy="24" r="20" className="staff-ring-value" strokeDasharray={`${(value / 100) * length} ${length}`} transform="rotate(-90 24 24)" />
      <text x="24" y="28" textAnchor="middle">{value}%</text>
    </svg>
  );
}

/** Uma máquina da escala: quem está nela, se a equipe está completa e o seletor para escalar mais gente. */
function StaffPost({ machine, crew, here, operators, draft, shift, machineOf, operatorName, update }) {
  const people = here.reduce((sum, { row }) => sum + (Number(row.fraction) || 1), 0);
  const state = !here.length ? "empty" : people < crew - 0.001 ? "short" : "ok";
  const pill = state === "empty" ? "Sem ninguém" : state === "short" ? `${formatNumber(people)} de ${crew}` : crew > 1 ? `Equipe de ${crew}` : "Com operador";
  return (
    <div className="staff-post" data-state={state}>
      <header><strong>{machine.name}</strong><span className="staff-pill" data-state={state}>{pill}</span></header>
      <ul className="staff-people">
        {here.map(({ row, index }) => {
          const name = operatorName.get(row.operator_id) ?? "Operador";
          return (
            <li key={row.key}>
              <span className="staff-person-name">{name}</span>
              <i className="staff-avatar" aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</i>
              {row.source && !row.id && <small>{SOURCE_LABELS[row.source] ?? "proposta"}</small>}
              <button type="button" className="staff-remove" aria-label={`Tirar ${name} de ${machine.name}`}
                onClick={() => update((d) => { d.staffing.splice(index, 1); return d; })}><X aria-hidden="true" /></button>
            </li>
          );
        })}
        {!here.length && <li className="staff-empty"><AlertTriangle aria-hidden="true" /><span>Sem operador neste turno</span><small>Entra com capacidade zero até alguém ser escalado.</small></li>}
      </ul>
      <OperatorPicker key={shift} operators={operators} draft={draft} machine={machine} shift={shift} machineOf={machineOf}
        onAdd={(operatorIds) => update((d) => assignOperators(d, { operatorIds, machineId: machine.machine_id, shift }))} />
    </div>
  );
}

function StaffingStep({ draft, update, operators, machines, operatorName, filters, setFilters }) {
  const shifts = draft.shifts.filter((s) => s.active).map((s) => s.code);
  const shift = shifts.includes(filters.shift) ? filters.shift : shifts[0] ?? "T1";
  const rows = draft.staffing.map((row, index) => ({ row, index })).filter(({ row }) => row.shift_code === shift);
  // Máquina de cada operador neste turno: escolher quem já está em outra máquina muda a pessoa de lugar.
  const machineOf = useMemo(() => {
    const byId = new Map(draft.machines.map((m) => [m.machine_id, m]));
    return new Map(draft.staffing.filter((s) => s.shift_code === shift && byId.has(s.machine_id)).map((s) => [s.operator_id, byId.get(s.machine_id)]));
  }, [draft, shift]);
  const coverage = useMemo(() => staffingCoverage({ draft, machines, shifts: shifts.length ? shifts : ["T1"] }), [draft, machines, shifts.join()]);
  const current = coverage.find((item) => item.code === shift) ?? coverage[0];
  const shown = filterMachines(machines, { filters, draft, shift, operatorName });
  const cells = new Map();
  for (const machine of shown) { const cell = String(machine.cell_name ?? "").trim() || "Sem célula"; cells.set(cell, [...(cells.get(cell) ?? []), machine]); }
  const groups = [...cells].sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
  const freePeople = operators.filter((o) => o.shift_code === shift && !machineOf.has(o.id)).length;
  return (
    <div className="staff-step">
      <StepIntro title="Escala padrão">
        Quem trabalha em qual máquina em cada turno. Vale todos os dias do turno; faltas e férias entram depois, por cima dela.
      </StepIntro>
      <div className="staff-shifts" role="group" aria-label="Cobertura da escala por turno">
        {coverage.map((item) => {
          const value = pct(item.staffed, item.posts), tone = item.empty.length ? (value < 50 ? "danger" : "warning") : "ok";
          return (
            <button key={item.code} type="button" className="staff-shift" data-tone={tone} aria-pressed={item.code === shift}
              onClick={() => setFilters((f) => ({ ...f, shift: item.code }))} aria-label={`${shiftLabel(item.code)}: ${item.staffed} de ${item.posts} máquinas com operador`}>
              <CoverageRing value={value} tone={tone} />
              <span className="staff-shift-text"><strong>{shiftLabel(item.code)}</strong>
                <small>{item.staffed} de {item.posts} máquinas com operador · {item.people} {item.people === 1 ? "pessoa" : "pessoas"}</small>
                {item.empty.length ? <em data-tone={tone}>{item.empty.length} sem ninguém</em> : <em data-tone="ok">Todas com operador</em>}</span>
            </button>
          );
        })}
      </div>
      <FilterBar noun="máquinas" filters={{ ...filters, shift }} setFilters={setFilters} placeholder="Buscar máquina, célula ou operador..."
        cells={cellOptions(machines)} shifts={shifts.length ? shifts : ["T1"]} situations={MACHINE_SITUATIONS} />
      <FilterSummary shown={shown.length} total={machines.length} noun="máquinas" active={hasActiveFilters({ ...filters, shift: "all" })}
        onClear={() => setFilters((current) => ({ ...EMPTY_FILTERS, shift: current.shift }))} />
      {freePeople > 0 && <p className="staff-note"><UsersRound aria-hidden="true" />{freePeople} {freePeople === 1 ? "pessoa do turno ainda não tem máquina" : "pessoas do turno ainda não têm máquina"} na escala do {shiftLabel(shift)}. Use “Adicionar operadores” na máquina.</p>}
      {!shown.length && <div className="staff-none"><Search aria-hidden="true" /><strong>Nenhuma máquina com esses filtros.</strong><span>Troque a célula, a situação ou limpe a busca.</span></div>}
      {groups.map(([cell, list]) => {
        const summary = current?.cells.find((item) => item.cell === cell);
        const value = pct(summary?.staffed ?? 0, summary?.posts ?? 0), empty = summary?.empty.length ?? 0;
        return (
          <section key={cell} className="staff-cell" aria-label={`Célula ${cell}`} data-tone={empty ? "warning" : "ok"}>
            <header>
              <VisualIcon category="cell" name={cell} className="size-9 rounded-xl" />
              <div className="staff-cell-title"><h4>{cell}</h4><p>{summary?.staffed ?? 0} de {summary?.posts ?? 0} máquinas com operador{empty ? ` · ${empty} sem ninguém` : ""}</p></div>
              <span className="staff-bar" aria-hidden="true"><i style={{ width: `${value}%` }} /></span>
            </header>
            <div className="staff-posts">
              {list.map((machine) => (
                <StaffPost key={machine.machine_id} machine={machine} crew={machineCrew(machine, draft.types)} here={rows.filter(({ row }) => row.machine_id === machine.machine_id)}
                  operators={operators} draft={draft} shift={shift} machineOf={machineOf} operatorName={operatorName} update={update} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function SummaryStep({ draft, problems, types, machines, onStaff }) {
  const shifts = draft.shifts.filter((s) => s.active);
  const coverage = staffingCoverage({ draft, machines, shifts: shifts.map((s) => s.code) });
  const links = draft.staffing.filter((s) => machines.some((m) => m.machine_id === s.machine_id));
  const outside = draft.machines.length - machines.length;
  const metric = (label, value, caption, tone, visual) => (
    <div className="capacity-metric" data-tone={tone}>
      <dt><VisualIcon {...visual} name={visual.name ?? label} className="capacity-metric-icon" />{label}</dt>
      <dd><span className="capacity-metric-value">{value}</span><span className="capacity-metric-caption">{caption}</span></dd>
    </div>
  );
  return (
    <div className="review-step">
      <StepIntro title="Conferir e salvar">
        Tudo é gravado de uma vez. Depois de salvar, o painel do turno mostra a linha do turno normal com estes dados.
      </StepIntro>
      {problems.length > 0 ? (
        <div role="alert" className="review-banner" data-tone="danger"><AlertTriangle aria-hidden="true" />
          <div><strong>{problems.length === 1 ? "Falta corrigir 1 item antes de salvar" : `Faltam corrigir ${problems.length} itens antes de salvar`}</strong>
            <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div></div>
      ) : (
        <div className="review-banner" data-tone="ok"><CheckCircle2 aria-hidden="true" />
          <div><strong>Pronto para salvar.</strong><p>Turnos, tipos, máquinas, habilidades e escala conferidos. Máquina sem operador não impede salvar: ela entra com capacidade zero.</p></div></div>
      )}
      <dl className="capacity-metrics review-metrics">
        {metric("Turnos ativos", shifts.map((s) => s.code).join(", ") || "—", shifts.map((s) => `${s.code} ${s.starts}–${s.ends}`).join(" · ") || "Ative um turno", shifts.length ? "neutral" : "danger", { kind: "schedule" })}
        {metric("Tipos de máquina", types.length, "usados pelas máquinas do cálculo", "neutral", { category: "management", kind: "lots" })}
        {metric("Máquinas no cálculo", machines.length, outside ? `${outside} fora do cálculo` : "todas as máquinas do setor", machines.length ? "neutral" : "danger", { category: "management", kind: "oee" })}
        {metric("Vínculos de escala", links.length, `${new Set(links.map((s) => s.operator_id)).size} pessoas em ${shifts.length} ${shifts.length === 1 ? "turno" : "turnos"}`, links.length ? "ok" : "warning", { category: "management", kind: "coverage" })}
      </dl>
      <div className="review-shifts">
        {coverage.map((item) => {
          const shift = shifts.find((s) => s.code === item.code), value = pct(item.staffed, item.posts), tone = item.empty.length ? (value < 50 ? "danger" : "warning") : "ok";
          return (
            <section key={item.code} className="review-shift" data-tone={tone} aria-label={`Escala do ${shiftLabel(item.code)}`}>
              <header>
                <CoverageRing value={value} tone={tone} />
                <div><h4>{shiftLabel(item.code)} <small>{shift?.starts}–{shift?.ends}</small></h4>
                  <p>{item.staffed} de {item.posts} máquinas com operador · {item.complete} com a equipe completa · {item.people} {item.people === 1 ? "pessoa" : "pessoas"}</p></div>
                {item.empty.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => onStaff?.(item.code)}><UserPlus className="size-4" aria-hidden="true" />Escalar no {item.code}</Button>}
              </header>
              <ul className="review-cells">
                {item.cells.map((cell) => (
                  <li key={cell.cell} data-tone={cell.empty.length ? "warning" : "ok"}>
                    <span className="review-cell-name">{cell.cell}</span>
                    <span className="staff-bar" aria-hidden="true"><i style={{ width: `${pct(cell.staffed, cell.posts)}%` }} /></span>
                    <b>{cell.staffed}/{cell.posts}</b>
                  </li>
                ))}
              </ul>
              {item.empty.length > 0 ? (
                <div className="review-empty">
                  <p><AlertTriangle aria-hidden="true" />{item.empty.length === 1 ? "1 máquina sem operador na escala" : `${item.empty.length} máquinas sem operador na escala`}. Elas entram com capacidade zero até alguém ser escalado.</p>
                  <ul>{item.empty.slice(0, 12).map((m) => <li key={m.machine_id}>{m.name}<small>{m.cell_name}</small></li>)}{item.empty.length > 12 && <li>+{item.empty.length - 12}</li>}</ul>
                </div>
              ) : <p className="review-ok"><CheckCircle2 aria-hidden="true" />Todas as máquinas têm operador neste turno.</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
