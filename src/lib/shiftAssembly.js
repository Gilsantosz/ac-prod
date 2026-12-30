// Montagem do turno: quem está em cada posto, com a escala do dia (definitiva) ou com as mudanças simuladas.
// Nada aqui grava. A conta da linha continua sendo a do painel (simulatedBoard + lineFlow).
import { EXTRA } from "@/lib/capacitySimulation";
import { formatNumber, stageLabel } from "@/lib/capacityEngineService";

const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const brDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
export const shiftName = (code) => (/^T(\d)$/.test(String(code)) ? `${String(code).slice(1)}º turno` : String(code ?? ""));

/**
 * Quem está em cada posto no turno: escala padrão mais os remanejamentos já gravados no dia.
 * Quem tem ausência confirmada fica à parte, no posto de onde faltou; quem não tem posto hoje fica livre.
 */
export function shiftAssembly(base, { staffing = [], moves = [] } = {}) {
  const people = new Map(base.people.map((person) => [person.id, person]));
  const slots = new Map(base.machines.map((machine) => [machine.id, []]));
  const absent = [];
  for (const row of staffing) {
    const person = people.get(row.operator_id);
    if (!person || !slots.has(row.machine_id)) continue;
    const entry = { person: row.operator_id, fraction: num(row.fraction) ?? 1, source: "escala" };
    if (person.absent) absent.push({ ...entry, machine: row.machine_id });
    else slots.get(row.machine_id).push(entry);
  }
  for (const move of moves) {
    if (people.get(move.operator_id)?.absent) continue;
    const from = slots.get(move.from_machine_id);
    if (from) slots.set(move.from_machine_id, from.filter((entry) => entry.person !== move.operator_id));
    slots.get(move.to_machine_id)?.push({ person: move.operator_id, fraction: 1, source: "remanejado" });
  }
  const placed = new Set([...slots.values()].flat().map((entry) => entry.person));
  for (const row of absent) placed.add(row.person);
  const free = base.people.filter((person) => !person.absent && !placed.has(person.id)).map((person) => ({ person: person.id, fraction: 1, source: "livre" }));
  return { slots, free, absent };
}

/** A montagem com as mudanças, na ordem em que foram feitas. Pessoa a mais entra com id próprio. */
export function applyChanges(assembly, changes = []) {
  const slots = new Map([...assembly.slots].map(([id, list]) => [id, [...list]]));
  let free = [...assembly.free];
  for (const change of changes) {
    const person = change.person === EXTRA ? `${EXTRA}:${change.id}` : change.person;
    let entry = null;
    if (change.from && slots.has(change.from)) {
      const list = slots.get(change.from), at = list.findIndex((item) => item.person === person);
      if (at >= 0) [entry] = list.splice(at, 1);
    } else {
      const at = free.findIndex((item) => item.person === person);
      if (at >= 0) [entry] = free.splice(at, 1);
    }
    entry = { person, fraction: change.fraction ?? entry?.fraction ?? 1, source: change.person === EXTRA ? "extra" : "simulado", origin: entry?.origin ?? entry?.source ?? "livre" };
    if (change.to && slots.has(change.to)) slots.get(change.to).push(entry);
    else if (change.person !== EXTRA) free = [...free, { ...entry, source: "livre" }];
  }
  return { slots, free, absent: assembly.absent };
}

/** Etapas na ordem do roteiro do painel, só as que têm posto programado no turno. */
export function assemblyStages(board) {
  const scheduled = new Set((board?.machines ?? []).filter((machine) => Number(machine.scheduled_minutes) > 0).map((machine) => machine.stage_code));
  const ordered = (board?.stages ?? []).map((stage) => stage.stage_code).filter((code) => scheduled.has(code));
  return [...new Set([...ordered, ...scheduled])];
}

/** Postos do turno com gente: cobertos = equipe completa; vazios = ninguém. */
export function assemblyCoverage(board) {
  const posts = (board?.machines ?? []).filter((machine) => Number(machine.scheduled_minutes) > 0 && machine.rate_source !== "sem_equipe");
  return {
    posts: posts.length,
    covered: posts.filter((machine) => (num(machine.coverage) ?? 0) >= 0.999).length,
    empty: posts.filter((machine) => !((num(machine.coverage) ?? 0) > 0.001)),
  };
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const nameList = (items) => items.join(", ").replace(/, ([^,]*)$/, " e $1");

/**
 * Texto da montagem no padrão das mensagens do LeoFlow (título em negrito, linhas com ▪️), para enviar no WhatsApp.
 * O tipo da ausência não sai: no texto vai só quem falta, como no relatório da Capacidade.
 */
export function assemblyText({ sectorName, board, flowBefore, flowAfter, assembly, changes = [], names, machineNames, simulated, generatedAt = new Date() }) {
  const lines = [`🏭 *MONTAGEM DO TURNO* · ${sectorName} · ${brDate(board.date)} · ${shiftName(board.shift_code)}`];
  lines.push(simulated ? "_Simulação: nada foi gravado na escala_" : "_Escala do dia, com ausências e remanejamentos já lançados_");
  const goal = flowAfter.goal ?? flowBefore.goal;
  const line = (flow) => (flow.line == null ? "sem conta" : `${formatNumber(flow.line)} peças`);
  const weakest = (flow) => flow.stages.filter((stage) => stage.pieces != null).sort((a, b) => a.pieces - b.pieces)[0];
  const changedLine = simulated && Math.abs((flowAfter.line ?? 0) - (flowBefore.line ?? 0)) >= 0.5;
  lines.push("", `📊 Linha: ${changedLine ? `${flowBefore.line == null ? "sem conta" : formatNumber(flowBefore.line)} → ${line(flowAfter)}` : line(flowAfter)}${goal ? ` (meta ${formatNumber(goal)})` : ""}`
    + `${weakest(flowAfter) ? ` · gargalo ${stageLabel(weakest(flowAfter).stage_code)}` : ""}`);
  const moved = changes.filter((change) => change.to || change.person !== EXTRA);
  if (simulated && moved.length) {
    lines.push("", "🔁 *MUDANÇAS*");
    for (const change of moved) lines.push(`▪️ ${change.person === EXTRA ? "Pessoa a mais" : names.get(change.person) ?? "Pessoa"}: ${change.from ? machineNames.get(change.from) : change.person === EXTRA ? "reposição" : "sem posto"} → ${change.to ? machineNames.get(change.to) : "sem posto"}`);
  }
  lines.push("", "👥 *POSTOS*");
  const stageOf = new Map((board.machines ?? []).map((machine) => [machine.machine_id, machine]));
  const flowStage = new Map(flowAfter.stages.map((stage) => [stage.stage_code, stage]));
  for (const code of assemblyStages(board)) {
    const posts = [...assembly.slots].filter(([id]) => stageOf.get(id)?.stage_code === code), stage = flowStage.get(code);
    if (!posts.length) continue;
    lines.push(`*${stageLabel(code)}*${stage?.pieces != null ? ` · passa ${formatNumber(stage.pieces)} peças` : ""}`);
    for (const [id, list] of posts) {
      const crew = Math.max(1, num(stageOf.get(id)?.crew_required) ?? 1), people = list.reduce((sum, entry) => sum + entry.fraction, 0);
      const who = list.map((entry) => (String(entry.person).startsWith(EXTRA) ? "pessoa a mais" : names.get(entry.person) ?? "Pessoa"));
      lines.push(`${people + 0.001 >= crew ? "🟢" : people > 0.001 ? "🟡" : "🔴"} ${machineNames.get(id)}: ${who.length ? nameList(who) : "ninguém"}${crew > 1 || people + 0.001 < crew ? ` (${formatNumber(people, people % 1 ? 1 : 0)} de ${crew})` : ""}`);
    }
  }
  if (assembly.absent.length) lines.push("", `🚫 Ausentes: ${nameList([...new Set(assembly.absent.map((entry) => names.get(entry.person) ?? "Pessoa"))])}`);
  if (assembly.free.length) lines.push(`🙋 Sem posto: ${nameList(assembly.free.map((entry) => names.get(entry.person) ?? "Pessoa"))}`);
  const missing = flowAfter.stages.filter((stage) => stage.reason === "unstaffed" || stage.reason === "staff");
  if (missing.length) lines.push("", `⚠️ Falta gente em ${nameList(missing.map((stage) => stageLabel(stage.stage_code)))}`);
  lines.push("", `_Gerado pelo LeoFlow em ${generatedAt.toLocaleDateString("pt-BR")} às ${generatedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}_`);
  return lines.join("\n");
}

export const peopleLabel = (count) => plural(count, "pessoa", "pessoas");
