import { plainCellName } from '@/lib/cellNames';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { allocationPlanningPreview, planningShiftLabel, savedPlanningWarnings } from "@/lib/peopleAllocationPlanning";
import { Save, Loader2, X, Check } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { capacityUrl } from "@/lib/capacityEngineNavigation";
import { simulatePeopleScenario } from "@/lib/peopleScenarios";
import { Notice, PeopleStatus } from "./PeopleShared";
import PeopleMultiSelect from './PeopleMultiSelect';
import PeopleAbsenceFields from './PeopleAbsenceFields';
import { formTimeBank } from './peopleTimeBank';
import "./peopleAbsences.css";
import { buildPeopleBulkRecords, matchingScheduleAllocations } from '@/lib/peopleBulkRecords';
import PeopleVacationPreview, {
  VacationPeriodProposal,
} from "./PeopleVacationPreview";
import {
  civilDate,
  fmtNumber,
  localInstantInput,
  inputInstant,
  personForEmployment,
  timeBankHoursLabel,
} from "./peoplePresentation";

const PeopleResourceSelector = lazy(() => import('./PeopleResourceSelector'));

const titles = {
  employee: "Colaborador",
  employment: "Vínculo laboral",
  allocation: "Alocação",
  schedule: "Jornada individual",
  vacation_period: "Período aquisitivo",
  vacation: "Planejamento de férias",
  absence: "Ausência",
  capacity_model: "Modelo de capacidade",
  scenario: "Cenário de capacidade",
  employer: "Empregador / estabelecimento",
  skill: "Competência",
  employee_skill: "Habilitação",
};
/** Aviso depois de gravar: diz o quê e de quem, porque a lista pode estar filtrada em outro período. */
export function savedMessage(entity, { payload = {}, name = "", bulk = 0, editing = false } = {}) {
  if (bulk > 1) return `${titles[entity]}: ${bulk} registros salvos.`;
  if (entity === "absence") {
    const day = value => value ? localInstantInput(value).slice(0, 10).split("-").reverse().join("/") : null;
    const from = day(payload.starts_at), to = day(payload.ends_at);
    const bank = Number(payload.time_bank_minutes) > 0 ? ` Banco de horas: ${timeBankHoursLabel(payload.time_bank_minutes)} abatidas.` : "";
    return `Ausência ${editing ? "atualizada" : "registrada"}${name ? `: ${name}` : ""}${from ? `, ${from}${to && to !== from ? ` a ${to}` : ""}` : ""}.${bank}`;
  }
  return `${titles[entity]}${name ? ` · ${name}` : ""}: cadastro salvo.`;
}
const createDefaults = {
  employee: {
    name: "",
    corporate_id: "",
    employer_id: "",
    operator_id: "",
    profile_id: "",
    active: true,
  },
  employer: {
    name: "",
    establishment_name: "",
    corporate_registration: "",
    timezone: "America/Sao_Paulo",
    calendar_id: "",
    collective_agreement: "",
    validated: false,
  },
  skill: { name: "", critical: false },
  employee_skill: {
    employee_id: "",
    skill_id: "",
    valid_from: "",
    valid_until: "",
    validation_status: "pending",
    source: "",
  },
  employment: {
    employee_id: "",
    admission_date: "",
    termination_date: "",
    status: "active",
    regime: "",
    employer_id: "",
    calendar_id: "",
    collective_agreement: "",
    rules_version: "",
    validation_status: "pending",
  },
  allocation: {
    allocation_percent: 100,
    machine_id: '',
    employment_id: "",
    cell_id: "",
    shift: "",
    valid_from: "",
    valid_until: "",
  },
  schedule: {
    employment_id: "",
    work_date: "",
    starts_at: "",
    ends_at: "",
    cell_id: "",
    allocation_id: "",
    shift: "",
    break_start_at: "",
    break_end_at: "",
  },
  vacation_period: {
    employment_id: "",
    acquisition_start: "",
    acquisition_end: "",
    concession_end: "",
    entitlement_days: "",
    validation_status: "pending",
    source: "",
    rules_version: "",
  },
  vacation: {
    employment_id: "",
    period_id: "",
    start_date: "",
    end_date: "",
    status: "draft",
    notice_date: "",
    payment_date: "",
    consent_split: false,
    abono_days: 0,
    abono_request_date: "",
    source: "manual",
  },
  absence: {
    employment_id: "",
    type: "falta",
    starts_at: "",
    ends_at: "",
    status: "confirmed",
    expected_return_at: "",
    actual_return_at: "",
  },
  capacity_model: {
    machine_id: '',
    planning_active: true,
    goal_distribution: 'collective',
    cell_id: "",
    shift: "",
    metric_unit: "",
    model_type: "linear",
    rate_per_labor_hour: "",
    nominal_capacity: "",
    min_staff: "",
    team_curve: [],
    resource_capacity: "",
    material_capacity: "",
    valid_from: "",
    valid_until: "",
    validation_status: "pending",
    calibration_source: "",
    calibration_date: "",
    calibration_sample: "",
    blocking_coverage: false,
    required_skill_ids: [],
  },
  scenario: { name: "", assumptions: {}, justification: "", status: "draft", planning_active: true },
};
const instantFields = new Set([
  "starts_at",
  "ends_at",
  "expected_return_at",
  "actual_return_at",
  "break_start_at",
  "break_end_at",
]);
const numericFields = new Set([
  "entitlement_days",
  "abono_days",
  "rate_per_labor_hour",
  "nominal_capacity",
  "min_staff",
  "resource_capacity",
  "material_capacity",
  "calibration_sample",
]);

export default function PeopleRecordEditor({
  entity,
  record,
  preset = {},
  workspace,
  filters,
  cardSuggestion = null,
  onClose,
}) {
  const data = workspace.data || {};
  const [engineCells, setEngineCells] = useState(() => new Set());
  useEffect(() => {
    if (entity !== "allocation") return undefined;
    const controller = new AbortController();
    // Sem o motor (ou sem permissão para lê-lo), nenhuma célula fica de fora.
    import("@/lib/capacityEngineService")
      .then(({ fetchCapacitySetupState }) => fetchCapacitySetupState({ signal: controller.signal }))
      .then((state) => setEngineCells(new Set((state?.machines ?? [])
        .filter((machine) => machine.configured && machine.active !== false)
        .map((machine) => String(machine.cell_name ?? "").trim()).filter(Boolean))))
      .catch(() => {});
    return () => controller.abort();
  }, [entity]);
  const [form, setForm] = useState(() => {
    const initial = { ...createDefaults[entity], ...preset, ...record };
    if ("shift" in initial) initial.shift = planningShiftLabel(initial.shift);
    if (entity === "allocation") {
      initial.allocation_percent = Number(record?.allocation_fraction ?? 1) * 100;
    }
    if (entity === "schedule" && record?.break_intervals?.[0]) {
      initial.break_start_at =
        record.break_intervals[0].starts_at ?? record.break_intervals[0].start;
      initial.break_end_at =
        record.break_intervals[0].ends_at ?? record.break_intervals[0].end;
    }
    for (const key of instantFields)
      if (initial[key]) initial[key] = localInstantInput(initial[key]);
    if (entity === "absence" && Number(record?.time_bank_minutes) > 0) {
      initial.time_bank = true;
      // Horas iguais às da sugestão continuam acompanhando o horário; as digitadas à mão ficam como estão.
      const saved = Number(record.time_bank_minutes);
      initial.time_bank_hours = formTimeBank(initial, data).suggested?.minutes === saved ? "" : timeBankHoursLabel(saved).replace(" h", "");
    }
    if (initial.team_curve)
      initial.team_curve = JSON.stringify(initial.team_curve, null, 2);
    if (entity === "scenario") {
      initial.extra_hours = initial.assumptions?.extra_hours ?? "";
      initial.vacation_id = initial.assumptions?.vacation_id ?? "";
      initial.proposed_start_date =
        initial.assumptions?.proposed_start_date ?? "";
      const extra = initial.assumptions?.additional_schedules?.[0];
      initial.extra_allocation_id = extra?.allocation_id || "";
      initial.extra_work_date = extra?.work_date || "";
      initial.extra_starts_at = extra?.starts_at
        ? localInstantInput(extra.starts_at)
        : "";
      initial.extra_ends_at = extra?.ends_at
        ? localInstantInput(extra.ends_at)
        : "";
    }
    return initial;
  });
  const [error, setError] = useState("");
  const [bulk, setBulk] = useState(false);
  const [employmentIds, setEmploymentIds] = useState([]);
  const [allocationIds, setAllocationIds] = useState({});
  const [savedWarnings, setSavedWarnings] = useState(null);
  const preview = useMemo(() => entity === "allocation" ? allocationPlanningPreview(data, form, bulk ? employmentIds : [form.employment_id], record?.id) : [], [entity, data, form, bulk, employmentIds, record?.id]);
  const [saving, setSaving] = useState(false);
  // "Salvar e registrar outra" (só ausência nova): mantém o modal aberto e limpa o colaborador e as datas.
  const registerAnother = useRef(false);
  const [savedNote, setSavedNote] = useState("");
  const busy = saving || workspace.isSaving;
  const field = (key, value) =>
    setForm((previous) => {
      const allocation =
        entity === "schedule" && key === "allocation_id"
          ? data.allocations?.find((item) => item.id === value)
          : null;
      return {
        ...previous,
        [key]: value,
        ...(['allocation', 'capacity_model'].includes(entity) && key === 'cell_id' && value !== previous.cell_id ? { machine_id: '' } : {}),
        ...(entity === "vacation" && key === "employment_id"
          ? { period_id: "" }
          : {}),
        ...(entity === "schedule" && key === "employment_id"
          ? { allocation_id: "" }
          : {}),
        ...(allocation
          ? { cell_id: allocation.cell_id, shift: planningShiftLabel(allocation.shift) }
          : {}),
        ...(entity==='capacity_model'&&key==='cell_id'&&!record&&plainCellName(getWorkspaceContext()?.cells?.find(cell=>cell.id===value)?.name)==='Embalagem'&&!previous.rate_per_labor_hour
          ? {model_type:'team_curve',min_staff:9,team_curve:JSON.stringify([{staff:9,capacity:''}])}:{}),
      };
    });
  const input = (key, label, type = "text", required = false, help = "") => (
    <div className="space-y-1.5">
      <Label htmlFor={`person-${key}`}>
        {label}
        {required ? " *" : ""}
      </Label>
      <Input
        id={`person-${key}`}
        type={type}
        required={required}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "any" : undefined}
        value={form[key] ?? ""}
        onChange={(event) => field(key, event.target.value)}
        disabled={busy}
      />
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
  const select = (key, label, options, required = false, help = "") => (
    <div className="space-y-1.5">
      <Label htmlFor={`person-${key}`}>
        {label}
        {required ? " *" : ""}
      </Label>
      <select
        className="people-field"
        id={`person-${key}`}
        required={required}
        value={form[key] ?? ""}
        onChange={(event) => field(key, event.target.value)}
        disabled={busy}
      >
        <option value="">
          {required ? "Selecione" : "Pendente / não informado"}
        </option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
  const checkbox = (key, label) => (
    <label className="flex items-start gap-2 text-sm">
      <input
        className="mt-0.5 size-4 accent-blue-600"
        type="checkbox"
        checked={Boolean(form[key])}
        onChange={(event) => field(key, event.target.checked)}
        disabled={busy}
      />
      <span>{label}</span>
    </label>
  );
  const employmentOptions = (data.employments || []).map((item) => {
    const person = personForEmployment(data, item.id);
    return [item.id, `${person.name}${person.person?.corporate_id ? ` · ${person.person.corporate_id}` : ''} · ${item.admission_date ? civilDate(item.admission_date) : 'Admissão pendente'}`];
  });
  const cells = data.cells || getWorkspaceContext()?.cells || [];
  // Células com máquinas configuradas na página Capacidade: a escala delas é feita lá (e espelhada nas alocações).
  const selectedCellName = cells.find((item) => item.id === form.cell_id)?.name?.trim();
  const engineCell = entity === "allocation" && !record?.id && !!selectedCellName && engineCells.has(selectedCellName);
  const employment = () =>
    select("employment_id", "Colaborador e vínculo", employmentOptions, true);
  const cell = () =>
    select(
      "cell_id",
      "Célula",
      cells.map((item) => [item.id, item.name]),
      true,
    );
  const shift = () =>
    select(
      "shift",
      "Turno",
      ["1º Turno", "2º Turno", "3º Turno"].map((value) => [value, value]),
      true,
    );
  const validation = () =>
    select(
      "validation_status",
      "Validação do cadastro",
      [
        ["pending", "Pendente de validação"],
        ["validated", "Validado pelo responsável"],
      ],
      true,
      "Marque validado somente após conferir a fonte e as regras aplicáveis.",
    );
  const days =
    form.start_date && form.end_date
      ? Math.round(
          (Date.parse(`${form.end_date}T12:00Z`) -
            Date.parse(`${form.start_date}T12:00Z`)) /
            86400000,
        ) + 1
      : null;
  async function submit(event) {
    event.preventDefault();
    const another = registerAnother.current;
    registerAnother.current = false;
    if (savedWarnings || busy) return;
    if (engineCell) {
      setError(`A escala da célula ${selectedCellName} é feita na página Capacidade.`);
      return;
    }
    registerAnother.current = another;
    setError("");
    setSavedNote("");
    setSaving(true);
    try {
      const payload = Object.fromEntries(
        Object.keys(createDefaults[entity]).map((key) => [key, form[key]]),
      );
      if (record?.id) payload.id = record.id;
      if (entity === "allocation") {
        const percent = Number(form.allocation_percent);
        if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error("Informe uma participação maior que 0 e até 100% por vínculo.");
        if (form.valid_until && form.valid_until < form.valid_from) throw new Error("O último dia precisa ser igual ou posterior ao início.");
        payload.allocation_fraction = percent / 100;
        delete payload.allocation_percent;
      }
      if (["allocation", "capacity_model"].includes(entity))
        payload.machine_id = form.machine_id || null;
      for (const key of Object.keys(payload)) {
        if (instantFields.has(key)) payload[key] = inputInstant(payload[key]);
        else if (numericFields.has(key))
          payload[key] =
            payload[key] === "" || payload[key] == null
              ? null
              : Number(payload[key]);
        else if (payload[key] === "") payload[key] = null;
      }
      if (entity === "vacation") {
        if (!days || days < 1)
          throw new Error(
            "O último dia de gozo precisa ser igual ou posterior ao início.",
          );
      }
      if (entity === "absence") {
        if (!payload.employment_id && !form.person)
          throw new Error("Escolha o colaborador na lista ou digite o nome de quem não está nela.");
        if (payload.ends_at && payload.ends_at <= payload.starts_at)
          throw new Error("O fim da ausência precisa ser posterior ao início.");
        if (payload.type !== "afastamento" && !payload.ends_at)
          throw new Error("Informe o fim da falta ou falta parcial.");
        // O campo só vai quando é banco de horas ou quando deixou de ser: a ausência comum não muda em nada.
        if (form.time_bank && payload.type !== "afastamento") {
          const bank = formTimeBank(form, data);
          if (bank.error) throw new Error(bank.error);
          payload.time_bank_minutes = bank.minutes;
        } else if (Number(record?.time_bank_minutes) > 0) payload.time_bank_minutes = null;
      }
      if (entity === "schedule") {
        if (payload.ends_at <= payload.starts_at)
          throw new Error(
            "O fim da jornada precisa ser posterior ao início, inclusive em turnos que cruzam a meia-noite.",
          );
        if (Boolean(payload.break_start_at) !== Boolean(payload.break_end_at))
          throw new Error("Informe o início e o fim da pausa.");
        payload.break_intervals = [
          ...(payload.break_start_at
            ? [{ starts_at: payload.break_start_at, ends_at: payload.break_end_at }]
            : []),
          ...(record?.break_intervals || []).slice(1).map((item) => ({
            starts_at: item.starts_at ?? item.start,
            ends_at: item.ends_at ?? item.end,
          })),
        ];
        payload.break_minutes = payload.break_intervals.reduce(
          (total, item) =>
            total + (Date.parse(item.ends_at) - Date.parse(item.starts_at)) / 60000,
          0,
        );
        delete payload.break_start_at;
        delete payload.break_end_at;
      }
      if (entity === "capacity_model") {
        payload.team_curve = JSON.parse(form.team_curve || "[]");
        if (!Array.isArray(payload.team_curve))
          throw new Error(
            "A curva deve ser uma lista de composições de equipe.",
          );
        payload.required_skill_ids = form.required_skill_ids || [];
      }
      if (entity === "scenario") {
        payload.assumptions = {
          ...record?.assumptions,
          extra_hours:
            form.extra_hours === "" ? null : Number(form.extra_hours),
          vacation_id: form.vacation_id || null,
          proposed_start_date: form.proposed_start_date || null,
        };
        delete payload.extra_hours;
        delete payload.vacation_id;
        delete payload.proposed_start_date;
        payload.status = "draft";
        if (form.extra_allocation_id) {
          payload.assumptions.additional_schedules = [
            {
              allocation_id: form.extra_allocation_id,
              work_date: form.extra_work_date,
              starts_at: inputInstant(form.extra_starts_at),
              ends_at: inputInstant(form.extra_ends_at),
              break_minutes: 0,
              break_intervals: [],
            },
          ];
        }
        const simulation = simulatePeopleScenario(
          data,
          filters || { from: data.from, to: data.to },
          payload.assumptions,
        );
        payload.results = simulation.results;
        payload.input_versions = simulation.input_versions;
      }
      // Fora da lista (sem vínculo ou sem cadastro): pessoa, vínculo e ausência são gravados juntos no servidor.
      const anyone = entity === "absence" && !payload.employment_id && form.person;
      if (anyone) delete payload.employment_id;
      const result = await workspace.command(anyone ? { entity, operation: 'save_anyone', payload: { person: form.person, absence: payload } } : {
        entity,
        operation: bulk ? 'bulk_create' : 'save',
        payload: bulk ? { records: buildPeopleBulkRecords({ entity, payload, employmentIds, allocationIds, data }) } : payload,
        expectedRevision: record?.revision,
      });
      const personId = payload.employee_id || data.employments?.find((row) => row.id === payload.employment_id)?.employee_id;
      toast.success(savedMessage(entity, { payload, bulk: bulk ? employmentIds.length || allocationIds.length : 0, editing: Boolean(record?.id),
        name: data.employees?.find((row) => row.id === personId)?.name || result?.person?.name || payload.name || "" }));
      const warnings = savedPlanningWarnings(result);
      if (warnings.length) setSavedWarnings(warnings);
      else if (entity === "absence" && !record?.id && registerAnother.current) {
        setForm(previous => ({ ...createDefaults.absence, type: previous.type, status: previous.status, time_bank: previous.time_bank }));
        setSavedNote("Ausência salva. Preencha a próxima.");
      } else onClose();
    } catch (failure) {
      setError(
        (form.time_bank && failure?.cause?.message === "HR_FORBIDDEN_FIELD" && "O lançamento por banco de horas ainda não está disponível neste servidor. Registre como falta por enquanto.") ||
          failure.message ||
          "Não foi possível salvar. Seus dados continuam no formulário.",
      );
    } finally {
      registerAnother.current = false;
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className={`leoflow-design-dialog people-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto${entity === "absence" ? " people-absence-dialog" : ""}`}>
        <DialogHeader>
          <DialogTitle className="people-dialog-title">
            <VisualIcon kind={entity} name={titles[entity]} className="size-10" />
            {savedWarnings ? "Cadastro concluído" : entity === "absence" ? (record?.id ? "Editar ausência" : "Registrar ausência") : `${record?.id ? "Editar" : "Novo"} ${titles[entity]?.toLowerCase()}`}
          </DialogTitle>
          <DialogDescription>
            {savedWarnings ? 'As alocações foram salvas. Você pode continuar o planejamento da produção.' : entity === 'absence' ? `Setor ${getWorkspaceContext()?.name || 'ativo'} · horários de Brasília · campos com * são obrigatórios.` : 'Cadastro do setor ativo. Campos pendentes permanecem desconhecidos até validação. Horários em Brasília.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          {!savedWarnings && <>
          {!record?.id && ['allocation', 'schedule'].includes(entity) && <label className="flex items-center gap-3 rounded-xl border p-3 font-medium"><input type="checkbox" className="size-4 accent-blue-600" checked={bulk} disabled={busy || !!savedWarnings} onChange={event => { setBulk(event.target.checked); if (!employmentIds.length && form.employment_id) setEmploymentIds([form.employment_id]); setError(''); }} />Selecionar vários colaboradores</label>}
          <fieldset disabled={busy || !!savedWarnings} className="people-form-grid">
            {bulk && <PeopleMultiSelect options={employmentOptions.filter(([id]) => !['terminated', 'cancelled'].includes(data.employments.find(row => row.id === id)?.status)).map(([id, label]) => ({ id, label }))} value={employmentIds} onChange={setEmploymentIds} disabled={busy} label="Colaboradores e vínculos" />}
            {entity === "employee" && (
              <>
                {input("name", "Nome completo", "text", true)}
                {input(
                  "corporate_id",
                  "Identificador corporativo de RH",
                  "text",
                  false,
                  "É separado da matrícula usada no acesso operacional.",
                )}
                {select(
                  "employer_id",
                  "Empregador / estabelecimento",
                  (data.employers || []).map((item) => [item.id, item.name]),
                  Boolean(form.corporate_id),
                  "O identificador de RH é único no empregador escolhido.",
                )}
                {select(
                  "operator_id",
                  "Operador vinculado (opcional)",
                  (data.operators || []).map((item) => [item.id, item.name]),
                  false,
                  "Vínculo pelo UUID do cadastro operacional. Não altera login nem senha.",
                )}
                {select(
                  "profile_id",
                  "Usuário administrativo vinculado (opcional)",
                  (data.profiles || []).map((item) => [item.id, item.name]),
                )}
                {checkbox("active", "Colaborador ativo")}
              </>
            )}
            {entity === "employment" && (
              <>
                {select(
                  "employee_id",
                  "Colaborador",
                  (data.employees || []).map((item) => [item.id, item.name]),
                  true,
                )}
                {input("admission_date", "Admissão", "date")}
                {input("termination_date", "Desligamento", "date")}
                {select(
                  "status",
                  "Situação",
                  [
                    ["active", "Ativo"],
                    ["inactive", "Encerrado"],
                  ],
                  true,
                )}
                {select("regime", "Regime", [
                  ["clt", "CLT"],
                  ["other", "Outro regime"],
                ])}
                {select(
                  "employer_id",
                  "Empregador / estabelecimento",
                  (data.employers || []).map((item) => [item.id, item.name]),
                )}
                {select(
                  "calendar_id",
                  "Calendário aplicável",
                  (data.calendars || []).map((item) => [item.id, item.name]),
                )}
                {input(
                  "collective_agreement",
                  "Instrumento coletivo aplicável",
                )}
                {input("rules_version", "Versão das regras / fonte")}
                {validation()}
              </>
            )}
            {entity === "allocation" && (
              <>
                {!bulk && employment()}
                {cell()}
                {engineCell && (
                  <div role="status" className="sm:col-span-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
                    A célula {selectedCellName} tem máquinas na página Capacidade: a escala dessas pessoas é feita lá e vira alocação automaticamente.{" "}
                    <a className="font-semibold underline" href={capacityUrl({ aba: "configurar", sector: getWorkspaceContext()?.id })}>Abrir a escala na Capacidade</a>
                  </div>
                )}
                <Suspense fallback={<p role="status" className="text-xs">Carregando seleção de máquina…</p>}><PeopleResourceSelector workspace={workspace} cellId={form.cell_id} value={form.machine_id} onChange={value => field('machine_id', value)} /></Suspense>
                {shift()}
                {input("valid_from", "Vigente desde", "date", true)}
                {input("valid_until", "Último dia de vigência", "date")}
                <div className="space-y-1.5"><Label htmlFor="allocation-percent">Participação no turno (%)</Label><Input id="allocation-percent" type="number" min="0.01" max="100" step="0.01" required value={form.allocation_percent} onChange={event => field('allocation_percent', event.target.value)} /><p className="text-xs text-muted-foreground">100% para o turno inteiro. Use uma parcela quando a pessoa dividir o turno entre recursos.</p></div>
                <div className="sm:col-span-2 rounded-xl border p-3 text-sm">
                  <p>Você pode alocar a equipe antes de cadastrar jornadas. A alocação organiza o planejamento; as jornadas confirmam os horários e as horas disponíveis.</p>
                  {preview.length > 0 && <div role="status" className="mt-3"><p className="font-medium">Sobreposição no planejamento · pode salvar</p><ul className="mt-2 list-disc pl-5">{preview.slice(0, 6).map(row => <li key={row.employee_id}>{row.name}: {row.percentage}% no turno. Já consta em {row.assignments.join('; ')}.</li>)}</ul>{preview.length > 6 && <p>Mais {preview.length - 6} colaboradores com vínculos simultâneos.</p>}<p className="mt-2">Confira a vigência ou a participação dos vínculos existentes. O mesmo colaborador não vira duas pessoas na equipe.</p></div>}
                </div>
              </>
            )}
            {entity === "schedule" && (
              <>
                {!bulk && employment()}
                {!bulk && select(
                  "allocation_id",
                  "Alocação vigente",
                  (data.allocations || [])
                    .filter((item) => item.employment_id === form.employment_id)
                    .map((item) => [
                      item.id,
                      `${item.cell_name || cells.find((cellItem) => cellItem.id === item.cell_id)?.name || "Célula pendente"} · ${item.shift} · ${civilDate(item.valid_from)}`,
                    ]),
                  true,
                )}
                {input("work_date", "Data operacional", "date", true)}
                {cell()}
                {shift()}
                {input(
                  "starts_at",
                  "Início da jornada",
                  "datetime-local",
                  true,
                )}
                {input("ends_at", "Fim da jornada", "datetime-local", true)}
                {input("break_start_at", "Início da pausa", "datetime-local")}
                {input("break_end_at", "Fim da pausa", "datetime-local")}
                {bulk && <section className="space-y-3 sm:col-span-2" aria-label="Alocações por colaborador">
                  <p className="text-sm text-muted-foreground">A data, os horários e as pausas serão aplicados a todos. Confira a alocação de cada colaborador.</p>
                  {employmentIds.map(id => {
                    const options = matchingScheduleAllocations(data, id, form);
                    const selected = options.some(row => row.id === allocationIds[id]) ? allocationIds[id] : options.length === 1 ? options[0].id : '';
                    return <label key={id} className="block space-y-1 text-sm"><span>{personForEmployment(data, id).name} · Alocação vigente</span><select className="people-field" required value={selected} onChange={event => setAllocationIds(previous => ({ ...previous, [id]: event.target.value }))}><option value="">{options.length ? 'Selecione a alocação' : 'Sem alocação nesta data, célula e turno'}</option>{options.map(row => <option key={row.id} value={row.id}>{row.machine_name || (row.machine_id ? `Recurso ${row.machine_id}` : 'Capacidade compartilhada da célula')} · {civilDate(row.valid_from)}</option>)}</select></label>;
                  })}
                </section>}
              </>
            )}
            {entity === "vacation_period" && (
              <>
                {employment()}
                {!record?.id && (
                  <VacationPeriodProposal
                    key={form.employment_id}
                    employment={data.employments?.find(
                      (item) => item.id === form.employment_id,
                    )}
                    disabled={busy}
                    onApply={(proposal) =>
                      setForm((previous) => ({ ...previous, ...proposal }))
                    }
                  />
                )}
                {input("acquisition_start", "Início aquisitivo", "date", true)}
                {input("acquisition_end", "Fim aquisitivo", "date", true)}
                {input("concession_end", "Último dia concessivo", "date", true)}
                {input(
                  "entitlement_days",
                  "Direito validado (dias)",
                  "number",
                  false,
                  "Em branco é desconhecido. Zero permanece zero.",
                )}
                {validation()}
                {input(
                  "source",
                  "Fonte do direito / conferência",
                  "text",
                  form.validation_status === "validated",
                )}
                {input(
                  "rules_version",
                  "Versão das regras",
                  "text",
                  form.validation_status === "validated",
                )}
              </>
            )}
            {entity === "vacation" && (
              <>
                {employment()}
                {select(
                  "period_id",
                  "Período aquisitivo",
                  (data.vacation_periods || [])
                    .filter((item) => item.employment_id === form.employment_id)
                    .map((item) => [
                      item.id,
                      `${civilDate(item.acquisition_start)} a ${civilDate(item.acquisition_end)} · saldo ${fmtNumber(item.available_days)}`,
                    ]),
                  true,
                )}
                {input("start_date", "Primeiro dia de gozo", "date", true)}
                {input(
                  "end_date",
                  "Último dia de gozo (inclusivo)",
                  "date",
                  true,
                )}
                {input("notice_date", "Data do aviso escrito", "date")}
                {input("payment_date", "Data do pagamento confirmado", "date")}
                {input("abono_days", "Dias solicitados em abono", "number")}
                {input(
                  "abono_request_date",
                  "Data da solicitação de abono",
                  "date",
                )}
                {checkbox(
                  "consent_split",
                  "Concordância com o fracionamento registrada",
                )}
              </>
            )}
            {entity === "absence" && <PeopleAbsenceFields form={form} field={field} busy={busy} data={data} locked={Boolean(record?.id)} cardSuggestion={cardSuggestion} record={record} />}
            {entity === "capacity_model" && (
              <>
                {cell()}
                <Suspense fallback={<p role="status" className="text-xs">Carregando seleção de máquina…</p>}><PeopleResourceSelector workspace={workspace} cellId={form.cell_id} value={form.machine_id} onChange={value => field('machine_id', value)} /></Suspense>
                {shift()}
                {select('goal_distribution','Distribuição da meta',[['collective','Meta coletiva da célula'],['equal','Dividir igualmente entre os participantes']],true)}
                {select(
                  "metric_unit",
                  "Unidade de produção",
                  [
                    ["pieces", "Peças"],
                    ["sheets", "Chapas"],
                    ["meters", "Metros"],
                  ],
                  true,
                )}
                {select(
                  "model_type",
                  "Modelo produtivo",
                  [
                    ["linear", "Taxa por hora de trabalho (pessoa-h)"],
                    ["team_curve", "Produção conjunta por composição da equipe"],
                  ],
                  true,
                )}
                {input(
                  "nominal_capacity",
                  "Capacidade nominal de referência",
                  "number",
                )}
                {input("min_staff", "Equipe mínima", "number")}
                {form.model_type === "linear" &&
                  input(
                    "rate_per_labor_hour",
                    "Produção por hora de trabalho (pessoa-h)",
                    "number",
                  )}
                {input("resource_capacity", "Limite do recurso", "number")}
                {input("material_capacity", "Limite de material", "number")}
                {input("valid_from", "Vigente desde", "date", true)}
                {input("valid_until", "Último dia de vigência", "date")}
                {validation()}
                {input(
                  "calibration_source",
                  "Fonte da calibração",
                  "text",
                  form.validation_status === "validated",
                )}
                {input("calibration_date", "Data da calibração", "date")}
                {input("calibration_sample", "Tamanho da amostra", "number")}
                {data.config?.planning_controls_enabled===true&&checkbox('planning_active','Participar do planejamento')}
                {checkbox(
                  "blocking_coverage",
                  "Exigir cobertura suficiente na aprovação de férias",
                )}
                <div className="space-y-2 sm:col-span-2">
                  <Label>Competências indispensáveis</Label>
                  <div className="flex flex-wrap gap-3">
                    {(data.skills || []).map((item) => (
                      <label
                        key={item.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-blue-600"
                          checked={(form.required_skill_ids || []).includes(
                            item.id,
                          )}
                          onChange={(event) =>
                            field(
                              "required_skill_ids",
                              event.target.checked
                                ? [...(form.required_skill_ids || []), item.id]
                                : (form.required_skill_ids || []).filter(
                                    (id) => id !== item.id,
                                  ),
                            )
                          }
                        />
                        {item.name}
                      </label>
                    ))}
                  </div>
                  {!data.skills?.length && (
                    <p className="text-xs text-muted-foreground">
                      Cadastre competências na configuração de pessoas. Uma
                      autorização de acesso não comprova habilitação.
                    </p>
                  )}
                </div>
                {form.model_type === "team_curve" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Produção por hora da equipe inteira</Label>
                    {(() => {
                      let points=[];try{points=JSON.parse(form.team_curve || '[]');}catch{/* Saved invalid legacy input remains a validation error at submission. */}
                      const update=(next)=>field('team_curve',JSON.stringify(next));
                      return <div className="space-y-2">{points.map((point,index)=><div className="flex items-end gap-2" key={index}>
                        <label className="flex-1 text-xs">Pessoas na equipe<input className="people-field" aria-label={`Pessoas na equipe ${index+1}`} type="number" min="1" step="1" required value={point.staff} onChange={e=>update(points.map((p,i)=>i===index?{...p,staff:e.target.value===''?'':Number(e.target.value)}:p))}/></label>
                        <label className="flex-1 text-xs">Unidades por hora da equipe<input className="people-field" aria-label={`Unidades por hora da equipe ${index+1}`} type="number" min="0" step="any" required value={point.capacity} onChange={e=>update(points.map((p,i)=>i===index?{...p,capacity:e.target.value===''?'':Number(e.target.value)}:p))}/></label>
                        <Button type="button" size="sm" variant="outline" aria-label={`Remover composição ${index+1}`} onClick={()=>update(points.filter((_,i)=>i!==index))}>Remover</Button>
                      </div>)}<Button type="button" size="sm" variant="outline" onClick={()=>update([...points,{staff:'',capacity:''}])}>Adicionar composição de equipe</Button></div>;
                    })()}
                    <p className="text-xs text-muted-foreground">
                      Registre uma taxa para cada composição medida. Em Embalagem, a referência inicial é uma equipe de nove pessoas. O cálculo considera as jornadas simultâneas; não divide as peças entre os membros nem extrapola produtividade individual.
                    </p>
                  </div>
                )}
              </>
            )}
            {entity === "scenario" && (
              <>
                {data.config?.planning_controls_enabled===true&&checkbox('planning_active','Participar do planejamento')}
                {input("name", "Nome do cenário", "text", true)}
                {input("justification", "Justificativa (opcional)", "text", false)}
                {select(
                  "vacation_id",
                  "Férias ainda planejadas",
                  (data.vacations || [])
                    .filter((item) => item.status === "draft")
                    .map((item) => [
                      item.id,
                      `${personForEmployment(data, item.employment_id).name} · ${civilDate(item.start_date)}`,
                    ]),
                )}
                {input(
                  "proposed_start_date",
                  "Início proposto para simulação",
                  "date",
                )}
                {input(
                  "extra_hours",
                  "Horas adicionais propostas",
                  "number",
                  false,
                  "Proposta sem autorização de jornada ou horas extras.",
                )}
                {select(
                  "extra_allocation_id",
                  "Alocação para jornada adicional",
                  (data.allocations || []).map((a) => [
                    a.id,
                    `${personForEmployment(data, a.employment_id).name} · ${a.cell_name} · ${a.shift}`,
                  ]),
                )}
                {input(
                  "extra_work_date",
                  "Data operacional da jornada adicional",
                  "date",
                )}
                {input(
                  "extra_starts_at",
                  "Início da jornada adicional",
                  "datetime-local",
                )}
                {input(
                  "extra_ends_at",
                  "Fim da jornada adicional",
                  "datetime-local",
                )}
              </>
            )}
          </fieldset>
          {entity === "employee" && (
            <Notice
              title="Identidade sem acesso ao sistema"
              text="Este cadastro cria a identidade laboral. Não cria login, senha nem altera as credenciais do operador."
            />
          )}
          <fieldset disabled={busy || !!savedWarnings} className="people-form-grid">
            {entity === "employer" && (
              <>
                {input("name", "Empregador", "text", true)}
                {input("establishment_name", "Estabelecimento")}
                {input("corporate_registration", "Registro empresarial (CNPJ)")}
                {input("timezone", "Fuso IANA", "text", true)}
                {select(
                  "calendar_id",
                  "Calendário aplicável",
                  (data.calendars || []).map((item) => [item.id, item.name]),
                )}
                {input(
                  "collective_agreement",
                  "Instrumento coletivo aplicável",
                )}
                {checkbox(
                  "validated",
                  "Cadastro conferido e validado pelo responsável",
                )}
              </>
            )}
            {entity === "skill" && (
              <>
                {input("name", "Nome da competência", "text", true)}
                {checkbox("critical", "Competência crítica para a operação")}
              </>
            )}
            {entity === "employee_skill" && (
              <>
                {select(
                  "employee_id",
                  "Colaborador",
                  (data.employees || []).map((item) => [item.id, item.name]),
                  true,
                )}
                {select(
                  "skill_id",
                  "Competência",
                  (data.skills || []).map((item) => [item.id, item.name]),
                  true,
                )}
                {input("valid_from", "Habilitado desde", "date", true)}
                {input("valid_until", "Validade da habilitação", "date")}
                {validation()}
                {input(
                  "source",
                  "Fonte da habilitação / treinamento",
                  "text",
                  true,
                )}
              </>
            )}
          </fieldset>
          {entity === "schedule" && record?.break_intervals?.length > 1 && (
            <Notice
              title="Pausas adicionais preservadas"
              text="Este formulário edita a primeira pausa. Os demais intervalos já registrados permanecem preservados no salvamento."
            />
          )}
          {entity === "vacation" && (
            <PeopleVacationPreview
              data={data}
              form={form}
              record={record}
              filters={filters}
              disabled={busy}
              onUseDates={(suggestion) =>
                setForm((previous) => ({
                  ...previous,
                  start_date: suggestion.startDate,
                  end_date: suggestion.endDate,
                }))
              }
            />
          )}
          {entity === "scenario" && (
            <Notice
              title="Simulação em rascunho"
              text="O cenário não altera férias, ausências, metas ou alocações oficiais. As hipóteses e a versão da base serão preservadas para comparação."
            />
          )}
          {entity === "capacity_model" && (
            <Notice
              title="Referências separadas"
              text="A capacidade nominal não altera a meta vigente. A previsão exige um modelo validado, escala e competências suficientes."
            />
          )}
          </>}
          {savedWarnings && <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"><p className="font-semibold">Cadastro salvo com aviso de planejamento</p><p className="mt-2">Há alocações simultâneas acima de 100% do turno. Em “Conferir alocações no período”, você pode ajustar as vigências e a participação dos vínculos. As horas disponíveis continuam dependendo das jornadas confirmadas.</p></div>}
          {savedNote && <p role="status" className="people-absence-form-saved">{savedNote}</p>}
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
            >
              {error}
            </div>
          )}
          <DialogFooter className="people-dialog-actions gap-2">
            <Button
              type="button"
              variant={savedWarnings ? "default" : "outline"}
              disabled={busy}
              onClick={onClose}
            >
              {savedWarnings ? <Check className="size-4" aria-hidden="true" /> : <X className="size-4" aria-hidden="true" />}{savedWarnings ? "Concluir" : "Cancelar"}
            </Button>
            {!savedWarnings && <Button className="people-button people-absence-save" type="submit" disabled={busy} onClick={() => { registerAnother.current = false; }}>
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Salvar{" "}
              {entity === "vacation" &&
              record?.status &&
              record.status !== "draft"
                ? "alterações"
                : entity === "vacation" || entity === "scenario"
                  ? "rascunho"
                  : entity === "absence"
                    ? "ausência"
                    : "cadastro"}
            </Button>}
            {!savedWarnings && entity === "absence" && !record?.id && <Button type="submit" variant="outline" className="people-absence-another" disabled={busy} onClick={() => { registerAnother.current = true; }}>
              Salvar e registrar outra
            </Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PeopleTransitionDialog({
  record,
  entity,
  workspace,
  onClose,
  options,
}) {
  const [status, setStatus] = useState(options[0]?.[0] || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = saving || workspace.isSaving;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="leoflow-design-dialog people-dialog sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="people-dialog-title"><VisualIcon kind={entity} name={titles[entity]} className="size-10" />Alterar situação</DialogTitle>
          <DialogDescription>
            A transição será validada pelo servidor sobre a versão atual do
            registro.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          Situação atual: <PeopleStatus status={record.status} />
        </p>
        <Label htmlFor="people-new-status">Nova situação</Label>
        <select
          id="people-new-status"
          className="people-field"
          value={status}
          disabled={busy}
          onChange={(event) => setStatus(event.target.value)}
        >
          {options.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <DialogFooter className="people-dialog-actions gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            <X className="size-4" aria-hidden="true" />Cancelar
          </Button>
          <Button
            className="people-button"
            disabled={busy || !status}
            onClick={async () => {
              setSaving(true);
              setError("");
              try {
                await workspace.command({
                  entity,
                  operation: "transition",
                  payload: { id: record.id, status },
                  expectedRevision: record.revision,
                });
                onClose();
              } catch (failure) {
                setError(
                  failure.message || "Não foi possível alterar a situação.",
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" aria-hidden="true" />}Confirmar
            alteração
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
