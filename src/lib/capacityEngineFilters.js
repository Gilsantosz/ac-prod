// Filtros do assistente da página Capacidade (matriz de habilidades e escala padrão).
// Mesmos seletores da tela Operadores: busca, célula, turno e situação.

export const EMPTY_FILTERS = Object.freeze({ search: "", cell: "all", shift: "all", situation: "all" });

export const OPERATOR_SITUATIONS = [
  { value: "all", label: "Todas as situações" },
  { value: "sem_habilidade", label: "Sem habilidade marcada" },
  { value: "autonomo", label: "Autônomos (nível 3 ou 4)" },
  { value: "em_treino", label: "Em treino ou com apoio" },
  { value: "fora_escala", label: "Fora da escala" },
];

export const MACHINE_SITUATIONS = [
  { value: "all", label: "Todas as máquinas" },
  { value: "sem_operador", label: "Sem operador" },
  { value: "com_operador", label: "Com operador" },
];

export const normalizeSearch = (value) =>
  String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export const shiftLabel = (code) => {
  const number = /^T(\d)$/.exec(String(code ?? ""))?.[1];
  return number ? `${number}º turno` : String(code ?? "");
};

export const hasActiveFilters = (filters, base = EMPTY_FILTERS) =>
  Object.keys(base).some((key) => (filters?.[key] ?? base[key]) !== base[key]);

const skillLevel = (draft, operatorId, typeKey) => Number(draft?.skills?.get?.(`${operatorId}|${typeKey}`)?.level ?? 0);

/** Células de cada operador, pelas máquinas em que está na escala (qualquer turno). */
export function operatorCells(draft) {
  const cellOf = new Map((draft?.machines ?? []).map((m) => [m.machine_id, String(m.cell_name ?? "").trim()]));
  const cells = new Map();
  for (const row of draft?.staffing ?? []) {
    const cell = cellOf.get(row.machine_id);
    if (!cell) continue;
    if (!cells.has(row.operator_id)) cells.set(row.operator_id, new Set());
    cells.get(row.operator_id).add(cell);
  }
  return cells;
}

/** Células das máquinas que entram no cálculo, em ordem alfabética. */
export function cellOptions(machines) {
  return [...new Set((machines ?? []).map((m) => String(m.cell_name ?? "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Turnos que aparecem nos turnos ativos ou nos operadores. */
export function shiftOptions(draft, operators = []) {
  const codes = new Set((draft?.shifts ?? []).filter((s) => s.active !== false).map((s) => s.code));
  for (const operator of operators) if (operator.shift_code) codes.add(operator.shift_code);
  return [...codes].sort();
}

/** Operadores que passam nos filtros da matriz de habilidades. */
export function filterOperators(operators, { filters = EMPTY_FILTERS, draft, types = [] } = {}) {
  const query = normalizeSearch(filters.search);
  const cells = operatorCells(draft);
  return (operators ?? []).filter((operator) => {
    if (query && !normalizeSearch(`${operator.name} ${operator.registration ?? ""}`).includes(query)) return false;
    if (filters.shift !== "all" && operator.shift_code !== filters.shift) return false;
    const mine = cells.get(operator.id);
    if (filters.cell !== "all" && !mine?.has(filters.cell)) return false;
    const levels = types.map((t) => skillLevel(draft, operator.id, t.key));
    switch (filters.situation) {
      case "sem_habilidade": return levels.every((level) => level === 0);
      case "autonomo": return levels.some((level) => level >= 3);
      case "em_treino": return levels.some((level) => level === 1 || level === 2);
      case "fora_escala": return !mine?.size;
      default: return true;
    }
  });
}

/** Máquinas que passam nos filtros da escala do turno escolhido. */
export function filterMachines(machines, { filters = EMPTY_FILTERS, draft, shift, operatorName = new Map() } = {}) {
  const query = normalizeSearch(filters.search);
  const rows = (draft?.staffing ?? []).filter((row) => row.shift_code === shift);
  return (machines ?? []).filter((machine) => {
    const here = rows.filter((row) => row.machine_id === machine.machine_id);
    if (filters.cell !== "all" && String(machine.cell_name ?? "").trim() !== filters.cell) return false;
    if (filters.situation === "sem_operador" && here.length) return false;
    if (filters.situation === "com_operador" && !here.length) return false;
    if (!query) return true;
    const names = here.map((row) => operatorName.get(row.operator_id) ?? "").join(" ");
    return normalizeSearch(`${machine.name} ${machine.cell_name ?? ""} ${names}`).includes(query);
  });
}

/**
 * Ordem das opções de "Adicionar operador": primeiro quem é do turno da escala,
 * do maior nível no tipo da máquina para o menor; depois os outros turnos.
 */
export function rankOperatorsForMachine(operators, { draft, machine, shift }) {
  return (operators ?? [])
    .map((operator) => ({
      operator,
      level: machine?.type_key ? skillLevel(draft, operator.id, machine.type_key) : 0,
      sameShift: !operator.shift_code || operator.shift_code === shift,
    }))
    .sort((a, b) => Number(b.sameShift) - Number(a.sameShift) || b.level - a.level || a.operator.name.localeCompare(b.operator.name, "pt-BR"));
}

/** Pessoas que a máquina precisa no turno: a da máquina, senão a do tipo, senão uma. */
export function machineCrew(machine, types = []) {
  const type = types.find((item) => item.key === machine?.type_key);
  return Math.max(1, Number(machine?.crew_required ?? type?.crew_required ?? 1) || 1);
}

/**
 * Cobertura da escala padrão por turno e por célula: postos com alguém, postos com a equipe completa,
 * pessoas escaladas e as máquinas sem ninguém. Só lê o rascunho do assistente; não muda o que é salvo.
 */
export function staffingCoverage({ draft, machines = [], shifts = [] }) {
  const ids = new Set(machines.map((machine) => machine.machine_id));
  return shifts.map((code) => {
    const rows = (draft?.staffing ?? []).filter((row) => row.shift_code === code && ids.has(row.machine_id));
    const here = new Map();
    for (const row of rows) here.set(row.machine_id, (here.get(row.machine_id) ?? 0) + (Number(row.fraction) || 1));
    const cells = new Map(), empty = [];
    let staffed = 0, complete = 0;
    for (const machine of machines) {
      const people = here.get(machine.machine_id) ?? 0, crew = machineCrew(machine, draft?.types);
      const cell = String(machine.cell_name ?? "").trim() || "Sem célula";
      const row = cells.get(cell) ?? { cell, posts: 0, staffed: 0, complete: 0, empty: [] };
      row.posts += 1;
      if (people > 0) { row.staffed += 1; staffed += 1; } else { row.empty.push(machine); empty.push(machine); }
      if (people >= crew - 0.001) { row.complete += 1; complete += 1; }
      cells.set(cell, row);
    }
    return { code, posts: machines.length, staffed, complete, empty, people: new Set(rows.map((row) => row.operator_id)).size, links: rows.length,
      cells: [...cells.values()].sort((a, b) => a.cell.localeCompare(b.cell, "pt-BR")) };
  });
}
