// Simulação de pessoas na linha: quem troca de posto, quem cobre uma ausência e quantas pessoas a mais equilibram a fábrica.
//
// Nada aqui grava. O número mostrado vem sempre do banco (cap_simulate_v1, a mesma conta do painel do turno);
// a conta local só escolhe quais trocas valem a pena, para a sugestão automática não consultar o banco a cada tentativa.
import { ABSENCE_BY_KIND, SKILL_LEVELS, formatNumber, stageLabel, zonedIso, addDaysIso, readOtherSector } from "@/lib/capacityEngineService";
import { lineGoal } from "@/lib/capacityLots";

const num = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
/** Nível a partir do qual a pessoa opera a máquina (2 = com apoio). */
export const MIN_LEVEL = 2;
export const EXTRA = "extra";
const MAX_CHANGES = 60;

// ---------------------------------------------------------------- equilíbrio
/** Etapas que entram na linha, com quantas peças da linha cada uma passa no turno. */
export function lineStages(stages = []) {
  return stages.filter((stage) => stage.comparable !== false && num(stage.line_equivalent) != null)
    .map((stage) => ({ stage_code: stage.stage_code, pieces: num(stage.line_equivalent) }));
}

/** Etapas da linha que não têm meta na unidade delas: não dá para saber quanto passam. */
export const stagesWithoutRate = (stages = []) => stages.filter((stage) => stage.comparable !== false && num(stage.line_equivalent) == null).map((stage) => stage.stage_code);

/**
 * Equilíbrio = etapa mais fraca ÷ média das etapas. 100% quando todas passam a mesma quantidade.
 * O que passa da meta não conta: sobra acima da meta não precisa ser corrigida nem puxa a média para cima.
 */
export function lineBalance(stages, goal = null) {
  const rows = lineStages(stages);
  if (!rows.length) return { index: null, line: null, weakest: null, rows };
  const capped = rows.map((row) => Math.max(0, goal > 0 ? Math.min(row.pieces, goal) : row.pieces));
  const average = capped.reduce((sum, value) => sum + value, 0) / capped.length;
  const weakest = rows.reduce((low, row) => (row.pieces < low.pieces ? row : low));
  return { index: average > 0 ? Math.min(...capped) / average : 0, line: weakest.pieces, weakest: weakest.stage_code, rows };
}

// ---------------------------------------------------------------- pessoas e máquinas do turno
// Ausências confirmadas que cruzam a janela do turno.
function shiftAbsences({ absences = [], template, date, timeZone = "America/Sao_Paulo" }) {
  if (!template) return [];
  const starts = String(template.starts).slice(0, 5), ends = String(template.ends).slice(0, 5);
  const from = new Date(zonedIso(date, starts, timeZone)), to = new Date(zonedIso(ends <= starts ? addDaysIso(date, 1) : date, ends, timeZone));
  return absences.filter((absence) => absence.status === "confirmada" && new Date(absence.starts_at) < to && new Date(absence.ends_at) > from);
}

/** Quem tem ausência confirmada dentro do turno. */
export const absentOperators = (input) => new Set(shiftAbsences(input).map((absence) => absence.operator_id));

/**
 * Tipo da ausência de cada pessoa no turno, como o calendário mostra (falta, atestado, férias…).
 * Sem permissão para o detalhe, o calendário manda só "ausencia": a tela diz "ausência registrada", sem inventar o tipo.
 */
export function absenceKinds(input) {
  const kinds = new Map();
  for (const absence of shiftAbsences(input)) if (!kinds.has(absence.operator_id) || kinds.get(absence.operator_id) === "ausencia") kinds.set(absence.operator_id, absence.kind ?? "ausencia");
  return kinds;
}

/** Retrato do turno para simular: máquinas do painel, pessoas do setor com posto, nível e ausência. */
export function simulationBase({ board, setup, absent = new Set() }) {
  const { date, shift_code: shift } = board;
  const stageOf = new Map((board.stages ?? []).map((stage) => [stage.stage_code, stage]));
  const staffing = (setup?.staffing ?? []).filter((row) => row.shift_code === shift && row.valid_from <= date && (!row.valid_until || row.valid_until >= date));
  const machines = (board.machines ?? []).filter((machine) => Number(machine.scheduled_minutes) > 0).map((machine) => {
    const stage = stageOf.get(machine.stage_code);
    const crew = Math.max(1, num(machine.crew_required) ?? 1);
    const here = staffing.filter((row) => row.machine_id === machine.machine_id && !absent.has(row.operator_id)).reduce((sum, row) => sum + (num(row.fraction) ?? 1), 0);
    const coverage = num(machine.coverage) ?? 0;
    return { id: machine.machine_id, name: machine.machine_name, stage: machine.stage_code, type: machine.machine_type_id, crew, minutes: Number(machine.scheduled_minutes),
      nominal: num(machine.nominal_capacity), perPiece: stage?.comparable === false ? null : num(stage?.per_piece) || 1,
      // Coberta de verdade segundo o banco (já com os remanejamentos do dia); acima disso, só interessa saber se sobra gente.
      people: coverage < 1 ? coverage * crew : Math.max(crew, here) };
  });
  const onBoard = new Set(machines.map((machine) => machine.id));
  const stageOfType = new Map((setup?.machine_types ?? []).map((type) => [type.id, type.stage_code]));
  const levels = new Map(), stageLevels = new Map();
  for (const skill of setup?.skills ?? []) {
    const level = skill.valid_until && skill.valid_until < date ? Math.min(2, Number(skill.level)) : Number(skill.level);
    const key = `${skill.operator_id}|${skill.machine_id ? `m:${skill.machine_id}` : skill.machine_type_id}`;
    levels.set(key, Math.max(levels.get(key) ?? 0, level));
    const stageKey = `${skill.operator_id}|${stageOfType.get(skill.machine_type_id)}`;
    stageLevels.set(stageKey, Math.max(stageLevels.get(stageKey) ?? 0, level));
  }
  const people = (setup?.operators ?? []).map((operator) => {
    const posts = staffing.filter((row) => row.operator_id === operator.id && onBoard.has(row.machine_id));
    return { id: operator.id, name: operator.name, absent: absent.has(operator.id), machineId: posts[0]?.machine_id ?? null, fraction: num(posts[0]?.fraction) ?? 1, split: posts.length > 1,
      sameShift: posts.length > 0 || operator.shift_code === shift };
  }).filter((person) => person.sameShift);
  return { date, shift, machines, people, levels, stageLevels, goal: board.by_lot ? lineGoal(board) : null,
    fractions: board.by_lot ? Object.fromEntries((board.stages ?? []).filter((stage) => num(stage.per_piece) != null).map((stage) => [stage.stage_code, Number(stage.per_piece)])) : {} };
}

/** Nível na máquina. Em outro setor vale o nível que a pessoa tem na mesma etapa do setor dela. */
export function levelFor(base, personId, machine) {
  const own = Math.max(base.levels.get(`${personId}|${machine?.type}`) ?? 0, base.levels.get(`${personId}|m:${machine?.id}`) ?? 0);
  if (own || !machine?.sector || base.people.find((person) => person.id === personId)?.sector === machine.sector) return own;
  return base.stageLevels.get(`${personId}|${machine.stageCode}`) ?? 0;
}

// ---------------------------------------------------------------- vários setores
/** Meta da linha do setor: a dos lotes ou, sem lotes, a da última etapa. */
export const sectorGoal = (sector) => sector.base.goal ?? lineGoal(sector.board);
const SCALE = 1000;

/**
 * Junta os setores numa conta só para sugerir trocas. Cada etapa passa a valer a fração da meta do próprio setor
 * (1000 = meta cheia): é o que permite comparar um setor de 1.600 peças com outro de 300.
 */
export function joinSectors(sectors) {
  if (sectors.length === 1) return sectors[0].base;
  const machines = [], people = new Map(), levels = new Map(), stageLevels = new Map();
  for (const sector of sectors) {
    const goal = sectorGoal(sector);
    for (const machine of sector.base.machines) machines.push({ ...machine, sector: sector.id, stageCode: machine.stage, stage: `${sector.id}|${machine.stage}`,
      perPiece: machine.perPiece == null || !(goal > 0) ? null : machine.perPiece * goal / SCALE });
    for (const person of sector.base.people) {
      const other = people.get(person.id);
      // Quem está nos dois setores fica no que tem posto; com posto nos dois, não entra em troca automática.
      if (!other) people.set(person.id, { ...person, sector: sector.id });
      else if (other.machineId && person.machineId) other.split = true;
      else if (person.machineId) people.set(person.id, { ...person, sector: sector.id });
    }
    for (const [key, value] of sector.base.levels) levels.set(key, value);
    for (const [key, value] of sector.base.stageLevels) stageLevels.set(key, Math.max(stageLevels.get(key) ?? 0, value));
  }
  return { date: sectors[0].base.date, shift: sectors[0].base.shift, machines, people: [...people.values()], levels, stageLevels, goal: SCALE };
}

/** Equilíbrio entre setores: quanto da própria meta cada um atende; o menor dividido pela média. */
export function sectorBalance(rows) {
  const known = rows.filter((row) => row.line != null && row.goal > 0).map((row) => ({ ...row, share: Math.min(1, Math.max(0, row.line / row.goal)) }));
  if (known.length < 2) return { index: null, weakest: null, rows: known };
  const average = known.reduce((sum, row) => sum + row.share, 0) / known.length;
  const weakest = known.reduce((low, row) => (row.share < low.share ? row : low));
  return { index: average > 0 ? weakest.share / average : 0, weakest: weakest.share < 1 ? weakest.id : null, rows: known };
}

/** Painel, cadastro e ausências de outro setor no mesmo dia e turno. */
export async function fetchSectorSnapshot({ sector, date, shift, lotsReady, signal }) {
  const read = (name, params) => readOtherSector({ sector, name, params, signal });
  const setup = await read("cap_setup_state_v1");
  if (setup?.sector_id !== sector) throw new Error("O servidor não confirmou o setor pedido.");
  if (!setup.configured) return { setup, board: null, calendar: null };
  const board = { p_date: date, p_shift_code: shift };
  const [data, calendar] = await Promise.all([read(lotsReady ? "cap_board_v2" : "cap_board_v1", lotsReady ? { ...board, p_batches: null } : board), read("cap_calendar_v1", { p_from: date, p_to: date })]);
  return { setup, board: data, calendar };
}

// ---------------------------------------------------------------- mudanças simuladas
// Mudança: { id, person: id | "extra", from: máquina | null, to: máquina | null, fraction }. Sem "to" = a pessoa sai (falta).
let sequence = 0;
export function makeChange(base, personId, toMachineId) {
  sequence += 1;
  if (personId === EXTRA) return { id: `s${sequence}`, person: EXTRA, from: null, to: toMachineId, fraction: 1 };
  const person = base.people.find((item) => item.id === personId);
  // Quem está ausente já não conta no posto: não há de onde tirar.
  return { id: `s${sequence}`, person: personId, from: person?.absent ? null : person?.machineId ?? null, to: toMachineId, fraction: person?.fraction ?? 1 };
}

/** Eventos de cap_simulate_v1 para um setor. Pessoa a mais entra sem origem; quem falta, ou vai para outro setor, sai sem destino. */
export function simulationEvents(base, changes) {
  const minutes = new Map(base.machines.map((machine) => [machine.id, machine.minutes]));
  return changes.flatMap((change) => {
    const from = minutes.has(change.from) ? change.from : null, to = minutes.has(change.to) ? change.to : null;
    if (!from && !to) return [];
    return [{ type: "move", work_date: base.date, shift_code: base.shift, ...(change.person === EXTRA ? {} : { operator_id: change.person }),
      ...(from ? { from_machine_id: from } : {}), ...(to ? { to_machine_id: to } : {}), minutes: Math.max(1, Math.round(minutes.get(to ?? from) * change.fraction)) }];
  });
}

export async function simulateShift({ sector, base, changes, signal }) {
  const data = await readOtherSector({ sector, name: "cap_simulate_v1", signal,
    params: { p_from: base.date, p_to: base.date, p_events: simulationEvents(base, changes), p_fractions: base.fractions } });
  const day = (data?.days ?? []).find((row) => row.shift_code === base.shift);
  if (!day) throw new Error("O turno não está programado neste dia.");
  return { before: day.before, after: day.after };
}

// ---------------------------------------------------------------- sugestão automática
/** Pessoas em cada posto depois das mudanças (fração de quem divide o turno entre postos). */
export function headcount(base, changes = []) {
  const count = new Map(base.machines.map((machine) => [machine.id, machine.people]));
  for (const change of changes) {
    if (change.from) count.set(change.from, Math.max(0, (count.get(change.from) ?? 0) - change.fraction));
    if (change.to) count.set(change.to, (count.get(change.to) ?? 0) + change.fraction);
  }
  return count;
}

/** Peças da linha que cada etapa passa com as mudanças (só etapas com meta e que trabalham nestes lotes). */
export function estimateStages(base, changes = []) {
  const count = headcount(base, changes);
  const stages = new Map();
  for (const machine of base.machines) {
    if (machine.nominal == null || machine.perPiece == null) continue;
    const available = machine.nominal * Math.min(1, (count.get(machine.id) ?? 0) / machine.crew);
    stages.set(machine.stage, (stages.get(machine.stage) ?? 0) + available / machine.perPiece);
  }
  return stages;
}

// Etapa mais fraca primeiro; empatou, a segunda mais fraca. Acima da meta não melhora nada.
const profile = (base, changes) => [...estimateStages(base, changes).values()].map((value) => (base.goal > 0 ? Math.min(value, base.goal) : value)).sort((a, b) => a - b);
function compareProfiles(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (Math.abs(difference) > 0.5) return difference;
  }
  return 0;
}

const usedPeople = (changes) => new Set(changes.map((change) => change.person));
const uncovered = (base, count) => base.machines.filter((machine) => machine.nominal != null && machine.perPiece != null && (count.get(machine.id) ?? 0) < machine.crew - 0.001);

// Quem está numa etapa da linha sem meta não entra na sugestão: tirar essa pessoa abre um buraco que a conta não enxerga.
function hiddenCost(base, person) {
  const from = base.machines.find((machine) => machine.id === person.machineId);
  return Boolean(from) && from.nominal == null && (base.fractions[from.stage] > 0 || !Object.keys(base.fractions).length);
}

/** Melhor pessoa do turno para um posto: a que mais ajuda a linha; empate vai para o maior nível e para quem está livre. */
export function bestPersonFor(base, changes, machineIds) {
  const used = usedPeople(changes), current = profile(base, changes);
  let best = null;
  for (const machineId of machineIds) {
    const machine = base.machines.find((item) => item.id === machineId);
    for (const person of base.people) {
      if (person.absent || person.split || used.has(person.id) || person.machineId === machineId) continue;
      if (hiddenCost(base, person)) continue;
      const level = levelFor(base, person.id, machine);
      if (level < MIN_LEVEL) continue;
      const change = makeChange(base, person.id, machineId);
      const next = profile(base, [...changes, change]);
      if (compareProfiles(next, current) <= 0) continue;
      const option = { change, next, level, free: !person.machineId };
      const order = best ? compareProfiles(option.next, best.next) || option.level - best.level || Number(option.free) - Number(best.free) : 1;
      if (order > 0) best = option;
    }
  }
  return best;
}

/** Trocas entre as pessoas do turno que deixam a linha mais equilibrada, uma de cada vez, sempre pela etapa mais fraca. */
export function suggestChanges(base, start = []) {
  let changes = [...start];
  const stuck = new Set();
  while (changes.length < MAX_CHANGES) {
    const stages = [...estimateStages(base, changes)].filter(([code, value]) => !stuck.has(code) && !(base.goal > 0 && value >= base.goal - 0.5)).sort((a, b) => a[1] - b[1]);
    if (!stages.length) break;
    const [weakest] = stages[0];
    const count = headcount(base, changes);
    const option = bestPersonFor(base, changes, uncovered(base, count).filter((machine) => machine.stage === weakest).map((machine) => machine.id));
    if (option) changes = [...changes, option.change];
    else stuck.add(weakest);
  }
  return changes;
}

/** Pessoas que ainda faltam em cada etapa para a linha chegar à meta (sem meta, para todos os postos terem gente). */
export function missingPeople(base, changes = []) {
  const count = headcount(base, changes), values = estimateStages(base, changes);
  const needs = [];
  for (const [stage, value] of values) {
    let pieces = value;
    const machines = [];
    for (const machine of uncovered(base, count).filter((item) => item.stage === stage).sort((a, b) => b.nominal - a.nominal)) {
      if (base.goal > 0 && pieces >= base.goal - 0.5) break;
      const missing = Math.ceil(machine.crew - (count.get(machine.id) ?? 0) - 0.001);
      machines.push({ id: machine.id, name: machine.name, people: missing });
      pieces += machine.nominal * (1 - Math.min(1, (count.get(machine.id) ?? 0) / machine.crew)) / machine.perPiece;
    }
    if (machines.length) needs.push({ stage_code: stage, people: machines.reduce((sum, item) => sum + item.people, 0), machines, reaches: !(base.goal > 0) || pieces >= base.goal - 0.5 });
  }
  return needs;
}

export const extraChanges = (base, needs) => needs.flatMap((need) => need.machines.flatMap((machine) => Array.from({ length: machine.people }, () => makeChange(base, EXTRA, machine.id))));

// ---------------------------------------------------------------- motivo de cada troca
/** Etapa que menos passa (só as que entram na conta). */
function weakestOf(stages) {
  let low = null;
  for (const [code, value] of stages) if (!low || value < low.pieces) low = { code, pieces: value };
  return low;
}

/**
 * Por que cada troca do plano: qual posto não entrega e por quê (ausência registrada, ninguém na escala, gente a menos),
 * o quanto a etapa passa, e por que esta pessoa (nível no posto, estava sem posto, sai de onde sobra gente ou de uma etapa folgada).
 * Só usa o que a tela recebeu: a escala do turno, quem tem ausência confirmada e, se o calendário mandou, o tipo dela.
 */
export function explainChanges(base, changes, { staffing = [], kinds = new Map() } = {}) {
  const machines = new Map(base.machines.map((machine) => [machine.id, machine]));
  const people = new Map(base.people.map((person) => [person.id, person]));
  const goal = base.goal > 0 ? base.goal : null;
  return changes.map((change, index) => {
    const done = changes.slice(0, index), next = [...done, change];
    const count = headcount(base, done), before = estimateStages(base, done), after = estimateStages(base, next);
    const post = machines.get(change.to), from = change.from ? machines.get(change.from) : null;
    const scheduled = staffing.filter((row) => row.machine_id === change.to);
    const absentees = scheduled.filter((row) => people.get(row.operator_id)?.absent)
      .map((row) => ({ id: row.operator_id, name: people.get(row.operator_id)?.name ?? "Pessoa", kind: kinds.get(row.operator_id) ?? null }));
    const here = count.get(change.to) ?? 0, weakest = weakestOf(before);
    const level = change.person === EXTRA ? null : levelFor(base, change.person, post);
    // Quem mais poderia ir para o posto: do turno, presente, sem dividir postos e com nível para operar.
    const used = new Set(done.map((item) => item.person));
    const candidates = base.people.filter((person) => !person.absent && !person.split && !used.has(person.id) && person.machineId !== change.to && levelFor(base, person.id, post) >= MIN_LEVEL).length;
    let origin = null;
    if (from) {
      const present = count.get(from.id) ?? 0;
      origin = { id: from.id, name: from.name, stage: from.stage, people: present, crew: from.crew, spare: present - change.fraction >= from.crew - 0.001,
        piecesAfter: after.get(from.stage) ?? null, ok: goal != null && (after.get(from.stage) ?? 0) >= goal - 0.5 };
    }
    return {
      change,
      cause: absentees.length ? "absent" : scheduled.length ? "short" : "unstaffed",
      absentees,
      post: { id: change.to, name: post?.name ?? "Posto", stage: post?.stage ?? null, crew: post?.crew ?? 1, scheduled: scheduled.length, people: here, peopleAfter: here + change.fraction },
      stage: { code: post?.stage ?? null, pieces: before.get(post?.stage) ?? null, piecesAfter: after.get(post?.stage) ?? null, goal, weakest: weakest?.code === post?.stage,
        afterPrevious: done.some((item) => machines.get(item.to)?.stage === post?.stage) },
      person: { id: change.person, name: people.get(change.person)?.name ?? null, level, free: !from, origin, candidates },
      weakest,
    };
  });
}

const count = (value, one, many) => `${formatNumber(value, value % 1 ? 1 : 0)} ${Math.abs(value - 1) < 0.001 ? one : many}`;
const join = (items) => items.join(", ").replace(/, ([^,]*)$/, " e $1");
const shiftLabel = (code) => (/^T(\d)$/.test(String(code)) ? `${String(code).slice(1)}º turno` : String(code ?? "turno"));

/** As frases do motivo de uma troca: o posto (e a etapa) que não entrega e a pessoa escolhida. */
export function reasonText(reason, { shift } = {}) {
  const { post, stage, person, absentees } = reason;
  let why;
  if (reason.cause === "absent") {
    const who = absentees.map((item) => (ABSENCE_BY_KIND[item.kind] ? `${item.name} (${ABSENCE_BY_KIND[item.kind].label.toLowerCase()})` : item.name));
    why = `${join(who)} ${who.length === 1 ? "está ausente neste turno (ausência lançada no calendário) e é" : "estão ausentes neste turno (ausências lançadas no calendário) e são"} da escala de ${post.name}.`;
  } else if (reason.cause === "unstaffed") why = `Ninguém da escala padrão do ${shiftLabel(shift)} trabalha em ${post.name}.`;
  else why = `A escala tem ${count(post.scheduled, "pessoa", "pessoas")} para ${count(post.crew, "vaga", "vagas")} em ${post.name}.`;
  const name = stageLabel(stage.code);
  const lead = stage.afterPrevious ? ` Depois da troca anterior, ${name}` : ` ${name}`;
  const pieces = stage.pieces == null ? "" : stage.goal != null
    ? `${lead} passa ${formatNumber(stage.pieces)} de ${formatNumber(stage.goal)} peças${stage.weakest ? " e é a etapa mais fraca da linha" : ""}.`
    : `${lead} passa ${formatNumber(stage.pieces)} peças${stage.weakest ? ", a menor da linha" : ""}.`;
  const after = ` Com a troca, ${post.name} fica com ${count(post.peopleAfter, "pessoa", "pessoas")} de ${post.crew}.`;
  const level = person.level == null ? "" : `Nível ${person.level} em ${post.name} (${(SKILL_LEVELS.find((item) => item.level === person.level)?.label ?? "").toLowerCase()}).`;
  const { origin } = person;
  const from = !origin ? " Estava sem posto hoje: a troca não tira ninguém de outra etapa."
    : origin.spare ? ` Sai de ${origin.name}, que tem ${count(origin.people, "pessoa", "pessoas")} para ${count(origin.crew, "vaga", "vagas")}: ${stageLabel(origin.stage)} não perde produção.`
      : origin.piecesAfter == null ? ` Sai de ${origin.name} (${stageLabel(origin.stage)}).`
        : origin.ok ? ` Sai de ${origin.name}: ${stageLabel(origin.stage)} continua passando a meta, com ${formatNumber(origin.piecesAfter)} peças.`
          : ` Sai de ${origin.name}: ${stageLabel(origin.stage)} ainda passa ${formatNumber(origin.piecesAfter)} peças${stage.pieces != null && origin.piecesAfter > stage.pieces ? `, mais que ${name} hoje (${formatNumber(stage.pieces)})` : ""}.`;
  const among = person.candidates > 1 ? ` Entre ${person.candidates} pessoas do turno com nível para o posto, é a que mais ajuda a linha sem abrir outro buraco.` : "";
  return { post: `${why}${pieces}${after}`, person: `${level}${from}${among}`.trim() };
}

// ---------------------------------------------------------------- painel com as mudanças
/**
 * O painel do turno como ficaria com as mudanças, para as mesmas leituras do painel (lineFlow, lineActions).
 * Cobertura = pessoas ÷ equipe, capacidade disponível = capacidade com todos × cobertura (a mesma conta do banco).
 * Com a resposta de cap_simulate_v1 (afterStages), as etapas usam o número do banco.
 */
export function simulatedBoard(board, base, changes = [], afterStages = null) {
  if (!board || !changes.length) return board;
  const count = headcount(base, changes), byId = new Map(base.machines.map((machine) => [machine.id, machine]));
  const delta = new Map();
  const machines = (board.machines ?? []).map((machine) => {
    const item = byId.get(machine.machine_id);
    if (!item) return machine;
    const people = count.get(item.id) ?? 0;
    if (Math.abs(people - item.people) < 0.001) return machine;
    const coverage = Math.min(1, people / item.crew), nominal = num(machine.nominal_capacity);
    if (nominal == null) return { ...machine, coverage };
    const available = Math.round(nominal * coverage * 10) / 10;
    delta.set(machine.stage_code, (delta.get(machine.stage_code) ?? 0) + available - (num(machine.available_capacity) ?? 0));
    return { ...machine, coverage, available_capacity: available };
  });
  const fromDb = afterStages ? new Map(afterStages.map((stage) => [stage.stage_code, stage])) : null;
  const stages = (board.stages ?? []).map((stage) => {
    const db = fromDb?.get(stage.stage_code);
    if (db) return { ...stage, available: num(db.available), line_equivalent: num(db.line_equivalent) };
    const change = delta.get(stage.stage_code);
    if (!change) return stage;
    const available = Math.max(0, (num(stage.available) ?? 0) + change);
    const per = Math.max(0.000001, num(stage.fraction) ?? num(stage.per_piece) ?? 1);
    return { ...stage, available, line_equivalent: num(stage.line_equivalent) == null ? null : Math.round(available / per * 10) / 10 };
  });
  const weakest = weakestOf(stages.filter((stage) => stage.comparable !== false && num(stage.line_equivalent) != null).map((stage) => [stage.stage_code, Number(stage.line_equivalent)]));
  return { ...board, machines, stages, bottleneck: weakest?.code ?? null, line_capacity: weakest?.pieces ?? null, simulated: true };
}
