// Relatório da página Capacidade (PDF/XLSX/CSV) a partir do que a tela já carregou:
// painel do turno (cap_board_v1), escala do assistente (cap_setup_state_v1) e, quando
// aberto, o calendário de ausências (cap_calendar_v1). Nenhum número é recalculado
// além do que a própria tela mostra; ausências individuais (tipo, nota) não saem.
import { createReportDefinition } from "@/lib/reports/reportDefinition";
import { getWorkspaceContext, workspaceError } from "@/lib/sectorWorkspaceRuntime.mjs";
import { chosenLots, stageNeeds } from "@/lib/capacityLots";
import { RATE_SOURCES, stageLabel, summarizeBoard, unitLabel } from "@/lib/capacityEngineService";

const brDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const number = (value) => (value == null || value === "" || Number.isNaN(Number(value)) ? null : Number(value));
const byName = (a, b) => a.localeCompare(b, "pt-BR");

const MACHINE_COLUMNS = [
  { key: "date", label: "Dia", type: "date", pdf: false },
  { key: "shift", label: "Turno", type: "text", pdf: false },
  { key: "machine", label: "Máquina", type: "text", pdf: true },
  { key: "stage", label: "Etapa", type: "text", pdf: true },
  { key: "operators", label: "Operador escalado", type: "text", pdf: true },
  { key: "coverage", label: "Cobertura", type: "percentage", pdf: true },
  { key: "rate_per_hour", label: "Capacidade por hora", type: "number", pdf: false },
  { key: "rate_source", label: "Origem da capacidade", type: "text", pdf: false },
  { key: "available", label: "Capacidade disponível", type: "number", pdf: true },
  { key: "nominal", label: "Capacidade com todos presentes", type: "number", pdf: true },
  { key: "loss", label: "Perda por ausências", type: "number", pdf: true },
  { key: "bottleneck", label: "Etapa gargalo", type: "text", pdf: true },
];
const STAGE_COLUMNS = [
  { key: "stage", label: "Etapa", type: "text" },
  { key: "machines", label: "Máquinas", type: "integer" },
  { key: "unit", label: "Unidade", type: "text" },
  { key: "fraction", label: "Peças que passam pela etapa", type: "percentage" },
  { key: "available", label: "Capacidade disponível", type: "number" },
  { key: "nominal", label: "Capacidade com todos presentes", type: "number" },
  { key: "target", label: "Meta da etapa", type: "number" },
  { key: "bottleneck", label: "Gargalo", type: "text" },
];
// Só quando a conta sai dos lotes do PCP.
const NEED_COLUMNS = [
  { key: "need", label: "Necessário para os lotes", type: "number" },
  { key: "need_pieces", label: "Peças que passam pela etapa", type: "integer" },
  { key: "load", label: "Necessário ÷ meta", type: "percentage" },
  { key: "use", label: "Necessário ÷ capacidade", type: "percentage" },
];
const CALENDAR_COLUMNS = [
  { key: "date", label: "Dia", type: "date" },
  { key: "shift", label: "Turno", type: "text" },
  { key: "line", label: "Linha prevista", type: "number" },
  { key: "nominal_line", label: "Linha com todos presentes", type: "number" },
  { key: "target_line", label: "Meta da linha", type: "number" },
  { key: "gap", label: "Diferença para a meta", type: "number" },
  { key: "loss", label: "Perda por ausências", type: "number" },
];

/** Quem está na escala da máquina naquele dia e turno (a ausência aparece na cobertura). */
function scheduledOperators(setup, machineId, shiftCode, date) {
  const names = new Map((setup?.operators ?? []).map((o) => [o.id, o.name]));
  return [...new Set((setup?.staffing ?? [])
    .filter((s) => s.machine_id === machineId && s.shift_code === shiftCode
      && (!s.valid_from || s.valid_from <= date) && (!s.valid_until || s.valid_until >= date))
    .map((s) => names.get(s.operator_id))
    .filter(Boolean))]
    .sort(byName)
    .join(", ");
}

export function createCapacityEngineReport({ board, setup, calendar = null, date, shiftCode, generatedBy = "", generatedAt } = {}) {
  const current = getWorkspaceContext();
  const captured = setup?.workspace;
  if (!current?.id || !captured || captured.id !== current.id || captured.generation !== current.generation)
    throw workspaceError("O setor mudou. Atualize a página antes de exportar.");
  if (setup.permissions?.view !== true) throw new Error("Seu perfil não tem permissão para exportar a capacidade deste setor.");
  if (!board || !Array.isArray(board.machines)) throw new Error("Aguarde o cálculo do turno antes de exportar.");

  const day = board.date || date;
  const shift = board.shift_code || shiftCode;
  const summary = summarizeBoard(board);

  const machineRows = summary.machines.map((m) => {
    const available = number(m.available_capacity);
    const nominal = number(m.nominal_capacity);
    return {
      date: day,
      shift,
      machine: m.machine_name,
      stage: stageLabel(m.stage_code),
      operators: scheduledOperators(setup, m.machine_id, shift, day) || "Sem operador na escala",
      coverage: number(m.coverage),
      rate_per_hour: number(m.rate_per_hour),
      rate_source: RATE_SOURCES[m.rate_source] ?? m.rate_source ?? "",
      available,
      nominal,
      loss: available != null && nominal != null ? Math.max(0, nominal - available) : null,
      bottleneck: board.bottleneck && m.stage_code === board.bottleneck ? "Sim" : "Não",
    };
  });
  const byLot = board.by_lot === true;
  const lots = byLot ? chosenLots(board).map((lot) => lot.code) : [];
  const stageRows = stageNeeds(board).map((s) => ({
    stage: stageLabel(s.stage_code),
    machines: number(s.machines),
    unit: unitLabel(s.unit),
    ...(byLot ? { need: s.need, need_pieces: s.needPieces == null ? null : Math.round(s.needPieces), load: s.load, use: s.use } : { fraction: number(s.fraction ?? 1) }),
    available: number(s.available),
    nominal: number(s.nominal),
    target: number(s.target),
    bottleneck: board.bottleneck && s.stage_code === board.bottleneck ? "Sim" : "Não",
  }));

  const days = Array.isArray(calendar?.days) ? calendar.days : null;
  const calendarRows = (days ?? []).map((d) => {
    const line = number(d.line_capacity);
    const nominalLine = number(d.nominal_line);
    const target = number(d.target_line);
    return {
      date: d.date,
      shift: d.shift_code,
      line,
      nominal_line: nominalLine,
      target_line: target,
      gap: line != null && target != null ? line - target : null,
      loss: line != null && nominalLine != null ? Math.max(0, nominalLine - line) : null,
    };
  });

  const tables = [
    { id: "machines", title: "Máquinas do turno", sheet: "data", primary: true, columns: MACHINE_COLUMNS.map((c) => ({ ...c })), rows: machineRows },
    { id: "stages", title: "Etapas do roteiro", sheet: "analysis", columns: STAGE_COLUMNS.flatMap((c) => (byLot && c.key === "fraction" ? NEED_COLUMNS : [c])).map((c) => ({ ...c })), rows: stageRows },
  ];
  if (days)
    tables.push({
      id: "calendar",
      title: `Linha prevista × meta por dia (${brDate(calendar.from)} a ${brDate(calendar.to)})`,
      sheet: "analysis",
      columns: CALENDAR_COLUMNS.map((c) => ({ ...c })),
      rows: calendarRows,
    });

  return createReportDefinition({
    id: "capacidade",
    title: "Capacidade",
    subtitle: `Painel do turno ${shift} de ${brDate(day)}`,
    generatedAt: generatedAt || new Date().toISOString(),
    generatedBy,
    period: { from: day, to: day },
    filters: {
      Setor: current.name || captured.id,
      Dia: brDate(day),
      Turno: shift,
      ...(byLot ? { "Lotes no cálculo": lots.join(", ") } : {}),
      Gargalo: board.bottleneck ? stageLabel(board.bottleneck) : "Sem gargalo calculado",
      Calendário: days ? `${brDate(calendar.from)} a ${brDate(calendar.to)}` : "Não incluído (abra a aba Calendário de ausências)",
    },
    summary: [
      { key: "line", label: "Linha do turno (peças)", value: summary.lineCapacity, format: "integer" },
      { key: "covers", label: "Capas previstas", value: number(board.line_covers), format: "number" },
      { key: "loss", label: "Perda por ausências (peças)", value: summary.loss, format: "integer" },
      { key: "uncovered", label: "Máquinas descobertas", value: summary.uncovered.length, format: "integer" },
      { key: "machines", label: "Máquinas no turno", value: summary.machines.length, format: "integer" },
    ],
    tables,
    metadata: {
      source: days ? "cap_board_v1 + cap_setup_state_v1 + cap_calendar_v1" : "cap_board_v1 + cap_setup_state_v1",
      methodology: [
        "Capacidade = capacidade real da máquina (cadastro) × horas produtivas × cobertura de pessoas. Sem a real, vale a nominal ou a taxa do tipo com o desconto de eficiência. A meta é o alvo e não entra no ritmo.",
        "A linha do turno é a etapa mais fraca do roteiro: melhorar uma etapa que não é gargalo não aumenta a produção.",
        ...(byLot ? ["Necessário = o que a etapa precisa entregar para a meta da Embalagem passar, pelo roteiro das peças dos lotes. A meta cadastrada não muda."] : []),
        "Perda por ausências = linha com todos presentes − linha prevista com as ausências lançadas.",
        "Operador escalado segue a escala do assistente para o dia e o turno; a ausência aparece na cobertura da máquina.",
        "O calendário traz só a linha e a meta por dia e turno, sem o tipo ou o motivo das ausências.",
      ],
    },
  });
}
