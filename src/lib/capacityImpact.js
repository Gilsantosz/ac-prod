// Leitura do painel do turno em linguagem de ação: quanto a linha passa, o que segura e o que fazer.
import { chosenLots, lineGoal, stageNeeds } from "@/lib/capacityLots";

const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

/** Gente por etapa, pela cobertura das máquinas: serve para separar "falta gente" de "falta máquina". */
export function stageStaff(board) {
  const stages = new Map();
  for (const machine of board?.machines ?? []) {
    if (!(Number(machine.scheduled_minutes) > 0)) continue;
    const row = stages.get(machine.stage_code) ?? { posts: 0, covered: 0, waiting: 0, people: 0, crew: 0 };
    const crew = Math.max(1, num(machine.crew_required) ?? 1), coverage = num(machine.coverage) ?? 0;
    if (machine.rate_source === "sem_equipe") row.waiting += 1;
    else { row.posts += 1; row.crew += crew; row.people += coverage * crew; if (coverage >= 0.999) row.covered += 1; }
    stages.set(machine.stage_code, row);
  }
  return stages;
}

/**
 * Etapas da linha com o que cada uma passa, em peças da linha, e o motivo de segurar.
 * possible = o que as máquinas passam com a equipe completa (capacidade); stageGoal = a meta da etapa em peças da linha.
 * reason: no_rate (falta a capacidade na unidade), unstaffed (ninguém), staff (gente a menos), machine (nem com a
 * equipe completa as máquinas passam o necessário), ok. goalShort: a meta da etapa é menor que o necessário.
 */
export function lineFlow(board) {
  const goal = board?.by_lot ? lineGoal(board) : null, staff = stageStaff(board);
  const stages = stageNeeds(board).filter((stage) => stage.comparable !== false && !(board?.by_lot && !(num(stage.per_piece) > 0))).map((stage) => {
    const perPiece = num(stage.per_piece) || 1, people = staff.get(stage.stage_code) ?? { posts: 0, covered: 0, waiting: 0, people: 0, crew: 0 };
    const pieces = num(stage.available) == null ? null : num(stage.available) / perPiece, possible = num(stage.nominal) == null ? null : num(stage.nominal) / perPiece;
    const stageGoal = num(stage.target) == null ? null : num(stage.target) / perPiece, reference = goal ?? possible;
    const reason = pieces == null ? "no_rate" : reference == null || pieces >= reference * 0.995 ? "ok" : possible != null && goal != null && possible < goal * 0.995 && pieces >= possible * 0.995 ? "machine" : people.people < 0.01 ? "unstaffed" : "staff";
    return { ...stage, pieces, possible, stageGoal, reason, ...people, shortBy: goal != null && pieces != null ? Math.max(0, goal - pieces) : 0,
      machineShort: goal != null && possible != null && possible < goal * 0.995, goalShort: goal != null && stageGoal != null && stageGoal < goal * 0.995 };
  });
  const known = stages.filter((stage) => stage.pieces != null);
  const line = known.length ? Math.min(...known.map((stage) => stage.pieces)) : null;
  const possibleLine = known.length ? Math.min(...known.map((stage) => stage.possible ?? Infinity)) : null;
  return { goal, stages, line, possibleLine: Number.isFinite(possibleLine) ? possibleLine : null, perCover: Number(board?.pieces_per_cover || 380), lots: chosenLots(board) };
}

/** Etapas que não entram na linha destes lotes (administrativas, sem roteiro, sem peças). */
export function stagesOutsideLine(board) {
  const inside = new Set(lineFlow(board).stages.map((stage) => stage.stage_code));
  return stageNeeds(board).filter((stage) => !inside.has(stage.stage_code));
}

/**
 * O que fazer, da etapa que mais segura para a que menos segura. `lineIfFixed` é até onde a linha vai depois de
 * resolver esta e as anteriores: resolver só uma delas não adianta enquanto houver outra mais fraca.
 */
export function lineActions(flow) {
  const held = flow.stages.filter((stage) => ["unstaffed", "staff", "machine"].includes(stage.reason)).sort((a, b) => a.pieces - b.pieces);
  let reached = flow.line ?? 0;
  const actions = held.map((stage, index) => {
    const fixed = new Set(held.slice(0, index + 1).map((item) => item.stage_code));
    // Resolver gente leva a etapa até a capacidade dela; resolver máquina (mais máquina, hora ou capacidade) leva até a meta da linha.
    const after = flow.stages.filter((item) => item.pieces != null).map((item) => (fixed.has(item.stage_code) ? item.reason === "machine" ? flow.goal ?? item.possible : item.possible ?? item.pieces : item.pieces));
    const lineIfFixed = Math.min(...after, flow.goal ?? Infinity), gain = lineIfFixed - reached;
    reached = Math.max(reached, lineIfFixed);
    // Só a gente que falta para a etapa passar a meta da linha, não a lotação completa de todos os postos.
    const share = stage.possible > 0 ? Math.min(1, (flow.goal ?? stage.possible) / stage.possible) : 1;
    return { ...stage, lineIfFixed, gain, missingPeople: stage.reason === "machine" ? 0 : Math.max(1, Math.ceil(stage.crew * share - stage.people - 0.001)) };
  });
  return { actions, reached, people: actions.reduce((sum, stage) => sum + stage.missingPeople, 0), noRate: flow.stages.filter((stage) => stage.reason === "no_rate") };
}
