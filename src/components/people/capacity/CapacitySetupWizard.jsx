import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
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

const STEPS = [
  { key: "turnos", label: "Turnos" },
  { key: "tipos", label: "Tipos de máquina" },
  { key: "maquinas", label: "Máquinas" },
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

export default function CapacitySetupWizard({ state, onSaved }) {
  const [draft, setDraft] = useState(() => buildSetupDraft(state));
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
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
        {step === 3 && <SkillsStep draft={draft} update={update} operators={operators} types={usedTypes} />}
        {step === 4 && <StaffingStep draft={draft} update={update} operators={operators} machines={includedMachines} operatorName={operatorName} />}
        {step === 5 && <SummaryStep draft={draft} problems={problems} types={usedTypes} machines={includedMachines} />}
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

function ShiftsStep({ draft, update }) {
  const free = SHIFT_CODES.filter((code) => !draft.shifts.some((s) => s.code === code));
  return (
    <div>
      <StepIntro title="Turnos">
        Início, fim e pausa de cada turno. O horário veio do cadastro dos operadores; confira antes de seguir.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">Turno</th><th className="p-2">Início</th><th className="p-2">Fim</th><th className="p-2">Pausa (min)</th><th className="p-2">Dias</th><th className="p-2">Produtivo</th><th className="p-2">Ativo</th></tr>
          </thead>
          <tbody>
            {draft.shifts.map((shift, index) => (
              <tr key={shift.code} className="border-t border-border">
                <td className="p-2 font-semibold">{shift.code}</td>
                <td className="p-2"><input aria-label={`Início do ${shift.code}`} type="time" className={field} value={shift.starts} onChange={(e) => update((d) => { d.shifts[index].starts = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`Fim do ${shift.code}`} type="time" className={field} value={shift.ends} onChange={(e) => update((d) => { d.shifts[index].ends = e.target.value; return d; })} /></td>
                <td className="p-2"><input aria-label={`Pausa do ${shift.code}`} type="number" min="0" max="240" className={`${field} w-20`} value={shift.break_minutes} onChange={(e) => update((d) => { d.shifts[index].break_minutes = e.target.value; return d; })} /></td>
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
        <Button variant="outline" className="mt-3" onClick={() => update((d) => { d.shifts.push({ id: null, code: free[0], name: `${free[0].slice(1)}º turno`, starts: "22:30", ends: "06:00", break_minutes: 45, weekdays: [1, 2, 3, 4, 5], active: true, revision: 0 }); return d; })}>
          Adicionar {free[0]}
        </Button>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-sm">
          <span className="block text-muted-foreground">Peças por capa</span>
          <input type="number" min="1" className={`${field} w-full`} value={draft.settings.pieces_per_cover} onChange={(e) => update((d) => { d.settings.pieces_per_cover = e.target.value; return d; })} />
        </label>
        <label className="text-sm">
          <span className="block text-muted-foreground">Eficiência padrão (0 a 1)</span>
          <input type="number" min="0.1" max="1" step="0.01" className={`${field} w-full`} value={draft.settings.default_efficiency} onChange={(e) => update((d) => { d.settings.default_efficiency = e.target.value; return d; })} />
        </label>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={draft.settings.show_own_absences_in_collection} onChange={(e) => update((d) => { d.settings.show_own_absences_in_collection = e.target.checked; return d; })} />
          Mostrar ao operador as próprias ausências na coleta
        </label>
      </div>
    </div>
  );
}

function TypesStep({ draft, update, usedTypeKeys }) {
  return (
    <div>
      <StepIntro title="Tipos de máquina">
        Um tipo por etapa do roteiro. A taxa por hora só vale em dia sem meta de turno cadastrada; com meta, o motor usa a meta.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">Nome</th><th className="p-2">Ordem</th><th className="p-2">Unidade</th><th className="p-2">Taxa reserva (/h)</th><th className="p-2">Pessoas por máquina</th><th className="p-2">Máquinas</th></tr>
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
                <td className="p-2"><input aria-label={`Taxa de ${type.name}`} type="number" min="0" step="any" placeholder="pela meta" className={`${field} w-28`} value={type.rate_per_hour ?? ""} onChange={(e) => update((d) => { d.types[index].rate_per_hour = e.target.value; return d; })} /></td>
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

function MachinesStep({ draft, update }) {
  return (
    <div>
      <StepIntro title="Máquinas">
        Marque as máquinas que entram no cálculo. Cada uma herda taxa e pessoas do tipo; só preencha o que for diferente.
      </StepIntro>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="p-2">No cálculo</th><th className="p-2">Máquina</th><th className="p-2">Célula</th><th className="p-2">Tipo</th><th className="p-2">Taxa própria (/h)</th><th className="p-2">Pessoas</th></tr>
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
                  <td className="p-2"><input aria-label={`Taxa de ${machine.name}`} type="number" min="0" step="any" placeholder={type?.rate_per_hour ? String(type.rate_per_hour) : "do tipo"} className={`${field} w-24`} value={machine.rate_per_hour ?? ""} onChange={(e) => update((d) => { d.machines[index].rate_per_hour = e.target.value; return d; })} /></td>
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

function SkillsStep({ draft, update, operators, types }) {
  const [filter, setFilter] = useState("");
  const shown = operators.filter((o) => !filter || o.name.toLowerCase().includes(filter.toLowerCase()));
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
      <input aria-label="Filtrar operadores" placeholder="Filtrar por nome" className={`${field} mb-3 w-64`} value={filter} onChange={(e) => setFilter(e.target.value)} />
      {!types.length ? (
        <p className="text-sm text-muted-foreground">Inclua máquinas no cálculo para montar a matriz.</p>
      ) : (
        <div className="max-h-[60vh] overflow-auto">
          <table className="text-sm">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground">
              <tr><th className="p-2">Operador</th>{types.map((t) => <th key={t.key} className="p-2 text-center">{t.name}</th>)}</tr>
            </thead>
            <tbody>
              {shown.map((operator) => (
                <tr key={operator.id} className="border-t border-border">
                  <td className="p-2 whitespace-nowrap">{operator.name}<span className="ml-1 text-xs text-muted-foreground">{operator.shift_code ?? ""}</span></td>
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

function StaffingStep({ draft, update, operators, machines, operatorName }) {
  const shifts = draft.shifts.filter((s) => s.active).map((s) => s.code);
  const [shift, setShift] = useState(shifts[0] ?? "T1");
  const rows = draft.staffing.map((row, index) => ({ row, index })).filter(({ row }) => row.shift_code === shift);
  const staffedOperators = new Set(rows.map(({ row }) => row.operator_id));
  return (
    <div>
      <StepIntro title="Escala padrão">
        Quem trabalha em qual máquina em cada turno. Vale todos os dias do turno; faltas e férias entram depois, por cima dela. Máquina sem ninguém fica em vermelho.
      </StepIntro>
      <div className="mb-3 flex gap-2" role="group" aria-label="Turno da escala">
        {shifts.map((code) => (
          <Button key={code} variant={code === shift ? "default" : "outline"} size="sm" onClick={() => setShift(code)}>{code}</Button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {machines.map((machine) => {
          const here = rows.filter(({ row }) => row.machine_id === machine.machine_id);
          return (
            <div key={machine.machine_id} className={`rounded-md border p-3 ${here.length ? "border-border" : "border-destructive/60 bg-destructive/5"}`}>
              <p className="font-medium">{machine.name} <span className="text-xs text-muted-foreground">{machine.cell_name}</span></p>
              <ul className="mt-2 space-y-1">
                {here.map(({ row, index }) => (
                  <li key={row.key} className="flex items-center justify-between gap-2 text-sm">
                    <span>{operatorName.get(row.operator_id) ?? "Operador"}{row.source && !row.id && <span className="ml-1 text-xs text-muted-foreground">({SOURCE_LABELS[row.source] ?? "proposta"})</span>}</span>
                    <button type="button" className="text-xs text-muted-foreground underline" aria-label={`Tirar ${operatorName.get(row.operator_id)} de ${machine.name}`}
                      onClick={() => update((d) => { d.staffing.splice(index, 1); return d; })}>tirar</button>
                  </li>
                ))}
                {!here.length && <li className="text-sm text-destructive">Sem operador neste turno</li>}
              </ul>
              <select aria-label={`Adicionar operador em ${machine.name} (${machine.cell_name})`} className={`${field} mt-2 w-full`} value=""
                onChange={(e) => {
                  const operatorId = e.target.value;
                  if (!operatorId) return;
                  update((d) => {
                    d.staffing = d.staffing.filter((s) => !(s.shift_code === shift && s.operator_id === operatorId && !s.id));
                    const saved = d.staffing.find((s) => s.shift_code === shift && s.operator_id === operatorId && s.id);
                    if (saved) { saved.machine_id = machine.machine_id; saved.dirty = true; }
                    else d.staffing.push({ key: `n:${newId()}`, id: null, operator_id: operatorId, machine_id: machine.machine_id, shift_code: shift, fraction: 1, source: null, revision: 0 });
                    return d;
                  });
                }}>
                <option value="">Adicionar operador…</option>
                {operators.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}{staffedOperators.has(o.id) ? " (mover)" : ""}</option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SummaryStep({ draft, problems, types, machines }) {
  const staffed = new Set(draft.staffing.map((s) => `${s.shift_code}|${s.machine_id}`));
  return (
    <div className="space-y-3">
      <StepIntro title="Conferir e salvar">
        Tudo é gravado de uma vez. Depois de salvar, o painel do turno mostra a linha do turno normal com estes dados.
      </StepIntro>
      {problems.length > 0 ? (
        <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm text-foreground"><Check className="size-4 text-primary" />Pronto para salvar.</p>
      )}
      <dl className="grid gap-2 text-sm sm:grid-cols-4">
        <div><dt className="text-muted-foreground">Turnos ativos</dt><dd className="text-lg font-semibold">{draft.shifts.filter((s) => s.active).map((s) => s.code).join(", ") || "—"}</dd></div>
        <div><dt className="text-muted-foreground">Tipos de máquina</dt><dd className="text-lg font-semibold">{types.length}</dd></div>
        <div><dt className="text-muted-foreground">Máquinas no cálculo</dt><dd className="text-lg font-semibold">{machines.length}</dd></div>
        <div><dt className="text-muted-foreground">Vínculos de escala</dt><dd className="text-lg font-semibold">{draft.staffing.filter((s) => machines.some((m) => m.machine_id === s.machine_id)).length}</dd></div>
      </dl>
      {draft.shifts.filter((s) => s.active).map((shift) => {
        const empty = machines.filter((m) => !staffed.has(`${shift.code}|${m.machine_id}`));
        return empty.length ? (
          <p key={shift.code} className="text-sm text-muted-foreground">
            {shift.code}: {empty.length} máquina(s) sem operador na escala ({empty.slice(0, 6).map((m) => m.name).join(", ")}{empty.length > 6 ? "…" : ""}). Elas entram com capacidade zero até alguém ser escalado.
          </p>
        ) : null;
      })}
    </div>
  );
}
