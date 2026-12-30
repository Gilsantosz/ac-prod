// PDF/Excel da montagem do turno pelo motor de relatórios: a escala do dia (definitiva) ou a simulação.
// Mesmo cuidado do relatório da Capacidade: confere o setor aberto e não leva o tipo da ausência.
import { createReportDefinition } from "@/lib/reports/reportDefinition";
import { getWorkspaceContext, workspaceError } from "@/lib/sectorWorkspaceRuntime.mjs";
import { EXTRA, levelFor } from "@/lib/capacitySimulation";
import { stageLabel } from "@/lib/capacityEngineService";
import { assemblyCoverage, assemblyStages, shiftName } from "@/lib/shiftAssembly";

const brDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const SOURCE = { escala: "Na escala", remanejado: "Remanejado hoje", simulado: "Mudança simulada", extra: "Pessoa a mais (simulada)" };

// Uma linha por pessoa: cabe no PDF sem cortar nomes e serve de folha de montagem do turno.
const POST_COLUMNS = [
  { key: "stage", label: "Etapa", type: "text" },
  { key: "post", label: "Posto", type: "text" },
  { key: "person", label: "Pessoa", type: "text" },
  { key: "situation", label: "Situação", type: "text" },
  { key: "coverage", label: "Cobertura do posto", type: "percentage" },
];
const STAGE_COLUMNS = [
  { key: "stage", label: "Etapa", type: "text" },
  { key: "today", label: "Escala do dia (peças)", type: "integer" },
  { key: "pieces", label: "Com a montagem (peças)", type: "integer" },
  { key: "goal", label: "Meta da linha", type: "integer" },
  { key: "situation", label: "Situação", type: "text" },
];
const CHANGE_COLUMNS = [
  { key: "person", label: "Pessoa", type: "text" },
  { key: "from", label: "Sai de", type: "text" },
  { key: "to", label: "Vai para", type: "text" },
  { key: "level", label: "Nível no posto", type: "text" },
];
const SITUATION = { ok: "Passa a meta", staff: "Falta gente", unstaffed: "Ninguém no posto", machine: "Falta capacidade de máquina", no_rate: "Sem capacidade cadastrada" };

/**
 * kind: "simulada" (com as mudanças) ou "definitiva" (a escala do dia, sem as mudanças da tela).
 * assembly, board e flow são os da montagem escolhida; flowToday é o do painel, para comparar.
 */
export function createShiftAssemblyReport({ kind = "definitiva", setup, board, base, assembly, flow, flowToday, changes = [], names, machineNames, generatedBy = "", generatedAt } = {}) {
  const current = getWorkspaceContext();
  const captured = setup?.workspace;
  if (!current?.id || !captured || captured.id !== current.id || captured.generation !== current.generation)
    throw workspaceError("O setor mudou. Atualize a página antes de exportar.");
  if (setup.permissions?.view !== true) throw new Error("Seu perfil não tem permissão para exportar a capacidade deste setor.");
  if (!board?.machines) throw new Error("Aguarde o cálculo do turno antes de exportar.");
  const simulated = kind === "simulada";
  const machine = new Map(board.machines.map((item) => [item.machine_id, item]));
  const who = (entry) => (String(entry.person).startsWith(EXTRA) ? "Pessoa a mais" : `${names.get(entry.person) ?? "Pessoa"}${entry.fraction < 0.999 ? ` (${Math.round(entry.fraction * 100)}% do turno)` : ""}`);
  const posts = [];
  for (const code of assemblyStages(board)) {
    for (const [id, list] of assembly.slots) {
      const item = machine.get(id);
      if (item?.stage_code !== code) continue;
      const row = { stage: stageLabel(code), post: item.machine_name, coverage: num(item.coverage) };
      const crew = Math.max(1, num(item.crew_required) ?? 1), people = list.reduce((sum, entry) => sum + entry.fraction, 0);
      for (const entry of list) posts.push({ ...row, person: who(entry), situation: SOURCE[entry.source] ?? "Na escala" });
      for (const entry of assembly.absent.filter((other) => other.machine === id)) posts.push({ ...row, person: names.get(entry.person) ?? "Pessoa", situation: "Ausente hoje" });
      for (let missing = Math.ceil(crew - people - 0.001); missing > 0; missing -= 1) posts.push({ ...row, person: "—", situation: "Vaga sem ninguém" });
    }
  }
  for (const entry of assembly.free) posts.push({ stage: "—", post: "Sem posto hoje", person: names.get(entry.person) ?? "Pessoa", situation: "Disponível no turno", coverage: null });
  const today = new Map(flowToday.stages.map((stage) => [stage.stage_code, stage]));
  const stages = flow.stages.map((stage) => ({ stage: stageLabel(stage.stage_code), today: today.get(stage.stage_code)?.pieces == null ? null : Math.round(today.get(stage.stage_code).pieces),
    pieces: stage.pieces == null ? null : Math.round(stage.pieces), goal: flow.goal == null ? null : Math.round(flow.goal), situation: SITUATION[stage.reason] ?? "" }));
  const coverage = assemblyCoverage(board), weakest = flow.stages.filter((stage) => stage.pieces != null).sort((a, b) => a.pieces - b.pieces)[0];
  const placed = [...assembly.slots.values()].flat().filter((entry) => !String(entry.person).startsWith(EXTRA)).length;
  const tables = [{ id: "posts", title: "Quem está em cada posto", primary: true, sheet: "data", columns: POST_COLUMNS.map((column) => ({ ...column })), rows: posts },
    { id: "stages", title: "Peças que cada etapa passa no turno", sheet: "analysis", pdfSection: true,
      columns: STAGE_COLUMNS.filter((column) => simulated || column.key !== "today").map((column) => ({ ...column, ...(simulated || column.key !== "pieces" ? {} : { label: "Peças no turno" }) })), rows: stages }];
  if (simulated) tables.splice(1, 0, { id: "changes", title: "Mudanças da simulação", sheet: "analysis", pdfSection: true, columns: CHANGE_COLUMNS.map((column) => ({ ...column })),
    rows: changes.map((change) => {
      const level = change.person === EXTRA || !change.to ? null : levelFor(base, change.person, base.machines.find((item) => item.id === change.to));
      return { person: change.person === EXTRA ? "Pessoa a mais" : names.get(change.person) ?? "Pessoa", from: change.from ? machineNames.get(change.from) : change.person === EXTRA ? "Reposição" : "Sem posto",
        to: change.to ? machineNames.get(change.to) : "Sem posto", level: level == null ? "" : level ? `Nível ${level}` : "Sem nível" };
    }) });
  return createReportDefinition({
    id: simulated ? "montagem-turno-simulada" : "montagem-turno",
    title: simulated ? "Montagem do turno (simulação)" : "Montagem do turno",
    subtitle: `${shiftName(board.shift_code)} de ${brDate(board.date)}${simulated ? " · simulação, nada foi gravado" : " · escala do dia"}`,
    generatedAt: generatedAt || new Date().toISOString(),
    generatedBy,
    period: { from: board.date, to: board.date },
    filters: { Setor: current.name || captured.id, Dia: brDate(board.date), Turno: shiftName(board.shift_code), Montagem: simulated ? `Simulada (${changes.length} ${changes.length === 1 ? "mudança" : "mudanças"})` : "Definitiva: escala do dia" },
    summary: [
      { key: "line", label: "Linha do turno (peças)", value: flow.line == null ? null : Math.round(flow.line), format: "integer" },
      ...(simulated ? [{ key: "today", label: "Linha com a escala do dia", value: flowToday.line == null ? null : Math.round(flowToday.line), format: "integer" }] : []),
      { key: "covered", label: "Postos com a equipe completa", value: coverage.covered, format: "integer" },
      { key: "empty", label: "Postos sem ninguém", value: coverage.empty.length, format: "integer" },
      { key: "people", label: "Pessoas nos postos", value: placed, format: "integer" },
      { key: "absent", label: "Ausentes no turno", value: new Set(assembly.absent.map((entry) => entry.person)).size, format: "integer" },
    ],
    tables,
    metadata: {
      source: "cap_board + cap_shift_plan_v1 (escala, ausentes e remanejamentos do dia)",
      methodology: [
        `Gargalo: ${weakest ? stageLabel(weakest.stage_code) : "sem etapa com capacidade para comparar"}. A linha é a etapa mais fraca do roteiro.`,
        "Cobertura = pessoas no posto ÷ equipe da máquina. Capacidade disponível = capacidade com todos presentes × cobertura.",
        simulated ? "Simulação: as mudanças não foram gravadas na escala nem na coleta. Para valer, aplique as trocas no painel do turno." : "Definitiva: escala padrão do dia com as ausências confirmadas e os remanejamentos já gravados.",
        "O tipo e o motivo das ausências não saem neste relatório.",
      ],
    },
  });
}
