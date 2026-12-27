// Motor de capacidade (cap_*): leituras e escrita do assistente e do painel do turno.
// Todo número vem do banco (cap_board_v1); aqui só montamos pedidos e propostas para o líder revisar.
import { normalizeCollectionNotice } from "@/lib/collectionNotices";
import { peopleCommandRequest } from "./peopleCommandTransport";
import { supabase } from "@/lib/supabaseClient";
import { READ_SECTOR_HEADER, getWorkspaceContext, workspaceError } from "@/lib/sectorWorkspaceRuntime.mjs";

export const CAPACITY_QUERY_TIMEOUT_MS = 20000;
export const CAPACITY_RELEASE_VERSION = "20261211_capacity_engine_setup_state_v2";
export const CAPACITY_RELEASE_MIGRATION = 20261211160000;
// Calendário de ausências precisa da etapa 3 (cópia das ausências antigas e linha do dia com meta).
export const CAPACITY_CALENDAR_VERSION = "20261211_capacity_engine_absences_v3";
export const CAPACITY_CALENDAR_MIGRATION = 20261211200000;
// Capacidade calculada pelos lotes do PCP (etapa 6).
export const CAPACITY_LOTS_MIGRATION = 20261224213000;
/** Plano automático do turno: escala, ausentes e trocas do dia numa leitura só. */
export const CAPACITY_PLAN_MIGRATION = 20261226120000;
export const SHIFT_CODES = ["T1", "T2", "T3"];
export const UNITS = [
  { value: "pecas", label: "peças" },
  { value: "metros", label: "metros" },
  { value: "chapas", label: "chapas" },
];
export const SKILL_LEVELS = [
  { level: 0, short: "0", label: "Não opera" },
  { level: 1, short: "1", label: "Em treino" },
  { level: 2, short: "2", label: "Opera com apoio" },
  { level: 3, short: "3", label: "Autônomo" },
  { level: 4, short: "4", label: "Ensina" },
];
export const DEFAULT_BREAK_MINUTES = 45;
// DS e DQ (Diálogo de Segurança e de Qualidade): 15 min por dia, trabalhados mas fora da produção.
export const DEFAULT_DSDQ_MINUTES = 15;
export const MEAL_BREAK_KIND = "refeicao";
export const DSDQ_BREAK_KIND = "ds_dq";

/**
 * Pausas guardadas no turno da Capacidade, separadas em refeição e DS/DQ. Pausa sem tipo
 * (cadastro anterior) conta como refeição. As duas saem do tempo produtivo; só a refeição
 * é intervalo na jornada do colaborador.
 */
export function splitShiftBreaks(breaks = []) {
  let meal = 0, dsdq = 0;
  for (const row of breaks || []) {
    const minutes = Number(row?.minutes || 0);
    if (row?.kind === DSDQ_BREAK_KIND) dsdq += minutes;
    else meal += minutes;
  }
  return { meal, dsdq };
}
export const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5];
// Jornada oficial (vigência 16/12/2026): proposta para quem ainda não cadastrou os turnos.
export const DEFAULT_SHIFTS = {
  T1: { starts: "06:00", ends: "14:45" },
  T2: { starts: "14:15", ends: "23:00" },
  T3: { starts: "21:45", ends: "06:30" },
};

// Etapas conhecidas do roteiro do LSM, na ordem em que a peça passa. Célula fora da lista vai para o fim.
const KNOWN_STAGES = [
  { match: /corte|seccion|nesting/, stage_code: "corte", stage_order: 1, name: "Corte" },
  { match: /bordo|borda|colad|colagem/, stage_code: "colagem", stage_order: 2, name: "Coladeira de borda" },
  { match: /fura/, stage_code: "furacao", stage_order: 3, name: "Furação" },
  { match: /usinag|cnc/, stage_code: "usinagem", stage_order: 4, name: "Usinagem CNC" },
  { match: /^marcenaria/, stage_code: "marcenaria", stage_order: 5, name: "Marcenaria" },
  { match: /separa/, stage_code: "separacao", stage_order: 6, name: "Separação" },
  { match: /^montagem/, stage_code: "montagem_de_modulo", stage_order: 7, name: "Montagem de módulo" },
  { match: /embala/, stage_code: "embalagem", stage_order: 8, name: "Embalagem" },
];

export function normalizeKey(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function stageCodeFor(text) {
  const code = normalizeKey(text).replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return code.length >= 2 ? code : "etapa";
}

// Um tipo por célula com máquinas (o líder renomeia, junta ou separa no assistente).
export function proposeMachineTypes(machines = []) {
  const byCell = new Map();
  for (const machine of machines) {
    const cell = String(machine.cell_name ?? "").trim() || "Sem célula";
    if (!byCell.has(cell)) byCell.set(cell, []);
    byCell.get(cell).push(machine);
  }
  const types = [...byCell.entries()].map(([cell, list], index) => {
    const known = KNOWN_STAGES.find((stage) => stage.match.test(normalizeKey(cell)));
    const units = list.map((m) => m.unit).filter(Boolean);
    const unit = mostCommon(units) ?? "pecas";
    return {
      key: `cell:${cell}`,
      id: null,
      name: known?.name ?? cell,
      stage_code: known?.stage_code ?? stageCodeFor(cell),
      stage_order: known?.stage_order ?? 10 + index,
      unit,
      rate_per_hour: null,
      crew_required: 1,
      cell_name: cell,
      revision: 0,
    };
  });
  return types.sort((a, b) => a.stage_order - b.stage_order || a.name.localeCompare(b.name, "pt-BR"));
}

function mostCommon(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (best === null || count > counts.get(best)) best = value;
  return best;
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// Rascunho do assistente a partir do que o banco devolveu: o que já existe vem como está; o resto vem da proposta.
export function buildSetupDraft(state) {
  const settings = state?.settings ?? null;
  const machines = state?.machines ?? [];
  const savedTypes = state?.machine_types ?? [];
  const proposedShifts = new Map((state?.proposal?.shift_templates ?? []).map((s) => [s.code, s]));
  const savedShifts = state?.shift_templates ?? [];

  const shifts = savedShifts.length
    ? savedShifts.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        starts: String(t.starts).slice(0, 5),
        ends: String(t.ends).slice(0, 5),
        break_minutes: splitShiftBreaks(t.breaks).meal,
        dsdq_minutes: splitShiftBreaks(t.breaks).dsdq,
        weekdays: t.weekdays ?? DEFAULT_WEEKDAYS,
        active: t.active !== false,
        revision: t.revision ?? 0,
      }))
    : ["T1", "T2"].map((code) => ({
        id: null,
        code,
        name: `${code.slice(1)}º turno`,
        starts: proposedShifts.get(code)?.starts ?? DEFAULT_SHIFTS[code].starts,
        ends: proposedShifts.get(code)?.ends ?? DEFAULT_SHIFTS[code].ends,
        break_minutes: DEFAULT_BREAK_MINUTES,
        dsdq_minutes: DEFAULT_DSDQ_MINUTES,
        weekdays: DEFAULT_WEEKDAYS,
        active: true,
        revision: 0,
      }));

  const types = savedTypes.length
    ? savedTypes.map((t) => ({ ...t, key: `id:${t.id}`, rate_per_hour: t.rate_per_hour ?? null }))
    : proposeMachineTypes(machines);

  const typeKeyForMachine = (machine) => {
    if (machine.machine_type_id) return `id:${machine.machine_type_id}`;
    if (savedTypes.length) return null;
    const cell = String(machine.cell_name ?? "").trim() || "Sem célula";
    return `cell:${cell}`;
  };

  const draftMachines = machines.map((m) => ({
    machine_id: m.machine_id,
    name: m.name,
    cell_name: m.cell_name,
    included: m.configured ? m.active !== false : !savedTypes.length,
    type_key: typeKeyForMachine(m),
    rate_per_hour: m.rate_per_hour ?? null,
    crew_required: m.crew_required ?? null,
    shift_codes: m.shift_codes ?? null,
    configured: Boolean(m.configured),
    revision: m.revision ?? 0,
  }));

  const savedStaffing = state?.staffing ?? [];
  const staffing = savedStaffing.length
    ? savedStaffing.map((s) => ({ ...s, key: `id:${s.id}` }))
    : (state?.proposal?.staffing ?? []).map((s) => ({
        key: `p:${s.operator_id}:${s.shift_code}`,
        id: null,
        operator_id: s.operator_id,
        machine_id: s.machine_id,
        shift_code: s.shift_code,
        fraction: 1,
        source: s.source,
        revision: 0,
      }));

  // Matriz: o que foi salvo; sem nada salvo, quem já trabalha numa máquina entra como autônomo (3) no tipo dela.
  const skills = new Map();
  for (const k of state?.skills ?? []) {
    if (k.machine_id) continue;
    skills.set(`${k.operator_id}|id:${k.machine_type_id}`, { level: k.level, id: k.id, revision: k.revision, saved: k.level });
  }
  if (!(state?.skills ?? []).length) {
    for (const s of staffing) {
      const machine = draftMachines.find((m) => m.machine_id === s.machine_id);
      if (machine?.type_key) skills.set(`${s.operator_id}|${machine.type_key}`, { level: 3, id: null, revision: 0, saved: null });
    }
  }

  return {
    settings: {
      pieces_per_cover: settings?.pieces_per_cover ?? 380,
      default_efficiency: Number(settings?.default_efficiency ?? 0.85),
      show_own_absences_in_collection: settings?.show_own_absences_in_collection ?? true,
      collection_notice: normalizeCollectionNotice(settings?.collection_notice),
      revision: settings?.revision ?? 0,
      exists: Boolean(settings),
    },
    shifts,
    types,
    machines: draftMachines,
    staffing,
    skills,
    savedStaffingIds: new Set(savedStaffing.map((s) => s.id)),
  };
}

function hhmmMinutes(text) {
  const [h, m] = String(text).split(":").map(Number);
  return h * 60 + m;
}

export function shiftWorkMinutes(shift) {
  let span = hhmmMinutes(shift.ends) - hhmmMinutes(shift.starts);
  if (span <= 0) span += 24 * 60;
  return Math.max(0, span - Number(shift.break_minutes || 0) - Number(shift.dsdq_minutes || 0));
}

// Conferência antes de salvar: devolve os problemas em frases para o líder corrigir.
export function validateSetupDraft(draft) {
  const problems = [];
  const codes = new Set();
  for (const shift of draft.shifts.filter((s) => s.active)) {
    if (codes.has(shift.code)) problems.push(`O turno ${shift.code} aparece duas vezes.`);
    codes.add(shift.code);
    if (!/^\d{2}:\d{2}$/.test(shift.starts) || !/^\d{2}:\d{2}$/.test(shift.ends) || shift.starts === shift.ends)
      problems.push(`Confira início e fim do turno ${shift.code}.`);
    else if (shiftWorkMinutes(shift) <= 0) problems.push(`Refeição e DS/DQ do turno ${shift.code} somam mais que o turno.`);
    if (!shift.weekdays?.length) problems.push(`Escolha ao menos um dia da semana para o turno ${shift.code}.`);
  }
  if (!codes.size) problems.push("Cadastre ao menos um turno.");
  const usedTypes = new Set(draft.machines.filter((m) => m.included).map((m) => m.type_key));
  for (const type of draft.types.filter((t) => usedTypes.has(t.key))) {
    if (!String(type.name).trim()) problems.push("Todo tipo de máquina precisa de nome.");
    if (!(Number(type.crew_required) >= 1)) problems.push(`Informe quantas pessoas operam ${type.name}.`);
  }
  const names = draft.types.map((t) => normalizeKey(t.name));
  if (new Set(names).size !== names.length) problems.push("Dois tipos de máquina têm o mesmo nome.");
  for (const machine of draft.machines.filter((m) => m.included))
    if (!machine.type_key || !draft.types.some((t) => t.key === machine.type_key))
      problems.push(`Escolha o tipo da máquina ${machine.name}.`);
  if (!draft.machines.some((m) => m.included)) problems.push("Inclua ao menos uma máquina no piloto.");
  return problems;
}

// Monta os itens de cap_setup_v1 (tudo numa transação). Só manda o que mudou em relação ao salvo.
export function buildSetupItems(draft, saved = {}) {
  const items = [];
  const typeIds = new Map();
  const { settings } = draft;
  items.push({
    entity: "settings",
    payload: {
      pieces_per_cover: Number(settings.pieces_per_cover),
      default_efficiency: Number(settings.default_efficiency),
      show_own_absences_in_collection: Boolean(settings.show_own_absences_in_collection),
      collection_notice: normalizeCollectionNotice(settings.collection_notice),
    },
    expected_revision: settings.exists ? settings.revision : null,
  });
  for (const shift of draft.shifts) {
    const id = shift.id ?? newId();
    items.push({
      entity: "shift_template",
      payload: {
        id,
        code: shift.code,
        name: shift.name || `${shift.code.slice(1)}º turno`,
        starts: shift.starts,
        ends: shift.ends,
        breaks: [
          ...(Number(shift.break_minutes) > 0 ? [{ minutes: Number(shift.break_minutes), kind: MEAL_BREAK_KIND }] : []),
          ...(Number(shift.dsdq_minutes) > 0 ? [{ minutes: Number(shift.dsdq_minutes), kind: DSDQ_BREAK_KIND }] : []),
        ],
        weekdays: shift.weekdays,
        active: shift.active !== false,
      },
      expected_revision: shift.id ? shift.revision : null,
    });
  }
  const usedTypes = new Set(draft.machines.filter((m) => m.included).map((m) => m.type_key));
  for (const type of draft.types) {
    if (!type.id && !usedTypes.has(type.key)) continue;
    const id = type.id ?? newId();
    typeIds.set(type.key, id);
    items.push({
      entity: "machine_type",
      payload: {
        id,
        name: String(type.name).trim(),
        stage_code: type.stage_code || stageCodeFor(type.name),
        stage_order: Number(type.stage_order) || 0,
        unit: type.unit || "pecas",
        rate_per_hour: type.rate_per_hour === "" || type.rate_per_hour == null ? null : Number(type.rate_per_hour),
        crew_required: Number(type.crew_required) || 1,
        active: usedTypes.has(type.key) || type.active !== false,
      },
      expected_revision: type.id ? type.revision : null,
    });
  }
  for (const machine of draft.machines) {
    if (!machine.included && !machine.configured) continue;
    const typeId = typeIds.get(machine.type_key);
    if (!typeId) continue;
    items.push({
      entity: "machine",
      payload: {
        machine_id: machine.machine_id,
        machine_type_id: typeId,
        rate_per_hour: machine.rate_per_hour === "" || machine.rate_per_hour == null ? null : Number(machine.rate_per_hour),
        crew_required: machine.crew_required === "" || machine.crew_required == null ? null : Number(machine.crew_required),
        shift_codes: machine.shift_codes?.length ? machine.shift_codes : null,
        active: Boolean(machine.included),
      },
      expected_revision: machine.configured ? machine.revision : null,
    });
  }
  for (const [key, cell] of draft.skills) {
    const [operatorId, typeKey] = key.split("|");
    const typeId = typeIds.get(typeKey);
    if (!typeId) continue;
    if (cell.id && cell.level === cell.saved) continue;
    if (!cell.id && !(cell.level > 0)) continue;
    items.push({
      entity: "skill",
      payload: { id: cell.id ?? newId(), operator_id: operatorId, machine_type_id: typeId, level: cell.level },
      expected_revision: cell.id ? cell.revision : null,
    });
  }
  const includedMachines = new Set(draft.machines.filter((m) => m.included).map((m) => m.machine_id));
  const kept = new Set();
  for (const row of draft.staffing) {
    if (!row.machine_id || !includedMachines.has(row.machine_id)) continue;
    if (row.id) {
      kept.add(row.id);
      if (!row.dirty) continue;
    }
    items.push({
      entity: "staffing",
      payload: {
        id: row.id ?? newId(),
        operator_id: row.operator_id,
        machine_id: row.machine_id,
        shift_code: row.shift_code,
        fraction: Number(row.fraction) || 1,
        ...(row.id ? {} : { valid_from: saved.today ?? todayIso(), source: row.source ? `proposta:${row.source}`.slice(0, 80) : "assistente" }),
      },
      expected_revision: row.id ? row.revision : null,
    });
  }
  // Escala salva que saiu do assistente é removida (antes das novas, para não somar mais de 100% da pessoa).
  const removals = [...(draft.savedStaffingIds ?? [])]
    .filter((id) => !kept.has(id))
    .map((id) => {
      const original = (saved.staffing ?? []).find((s) => s.id === id);
      return { entity: "staffing", operation: "delete", payload: { id }, expected_revision: original?.revision ?? 1 };
    });
  const firstStaffing = items.findIndex((i) => i.entity === "staffing");
  if (firstStaffing === -1) items.push(...removals);
  else items.splice(firstStaffing, 0, ...removals);
  return items;
}

export function todayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now)
    .reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Turno que está acontecendo agora (ou o próximo), para abrir o painel no turno certo.
export function currentShiftCode(shifts = [], now = new Date()) {
  const active = shifts.filter((s) => s.active !== false);
  if (!active.length) return "T1";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(now)
    .split(":")
    .map(Number);
  const minute = parts[0] * 60 + parts[1];
  for (const s of active) {
    const start = hhmmMinutes(String(s.starts).slice(0, 5));
    let end = hhmmMinutes(String(s.ends).slice(0, 5));
    if (end <= start) end += 24 * 60;
    if ((minute >= start && minute < end) || (minute + 24 * 60 >= start && minute + 24 * 60 < end)) return s.code;
  }
  const next = active
    .map((s) => ({ code: s.code, start: hhmmMinutes(String(s.starts).slice(0, 5)) }))
    .sort((a, b) => ((a.start - minute + 1440) % 1440) - ((b.start - minute + 1440) % 1440))[0];
  return next?.code ?? active[0].code;
}

const ERROR_MESSAGES = {
  CAP_ACCESS_DENIED: "Seu perfil não tem permissão para esta ação de capacidade neste setor.",
  HR_ACCESS_DENIED: "Seu perfil não tem acesso a capacidade neste setor.",
  CAP_SECTOR_REQUIRED: "Selecione um setor para consultar a capacidade.",
  CAP_ALREADY_MOVED: "Esta pessoa já foi remanejada para este posto neste dia e turno. Atualize o painel para ver a escala nova.",
  CAP_MOVE_TOO_LONG: "Este remanejamento passa do tempo do turno. Atualize o painel e tente de novo.",
  CAP_STALE_REVISION: "Outra pessoa alterou este cadastro enquanto você editava. Atualize e confira antes de salvar de novo.",
  CAP_IDEMPOTENCY_CONFLICT: "Este envio já foi usado com outros dados. Atualize a página e salve novamente.",
  CAP_MACHINE_OUTSIDE_SECTOR: "A máquina escolhida não pertence às células deste setor.",
  CAP_TYPE_OUTSIDE_SECTOR: "O tipo de máquina pertence a outro setor. Atualize a página.",
  CAP_UNKNOWN_OPERATOR: "O operador escolhido não está vinculado a este setor.",
  CAP_STAFFING_OVERLAP: "Uma pessoa ficou com mais de 100% da escala no mesmo turno. Confira as frações da escala.",
  CAP_INVALID_BREAKS: "A pausa precisa ser menor que o turno.",
  CAP_ABSENCE_OVERLAP: "Já existe uma ausência desta pessoa nesse horário.",
  CAP_HEALTH_DATA_NOT_ALLOWED: "Não registre CID nem diagnóstico. Lance só o tipo e as datas do atestado.",
  CAP_NOT_FOUND: "O cadastro não foi encontrado. Atualize a página.",
  CAP_INVALID_COMMAND: "Os dados enviados estão incompletos. Confira e tente de novo.",
  CAP_INVALID_RANGE: "Escolha um intervalo de até dois meses.",
  CAP_LOTS_REQUIRED: "Escolha ao menos um lote aberto, ou use o modo automático.",
  CAP_CUT_MISMATCH: "As peças do lote mudaram durante o cálculo do plano de corte. Ele será refeito na próxima abertura.",
  CAP_NOTHING_TO_SAVE: "Não há alterações para salvar.",
  SECTOR_CONTEXT_CHANGED: "O setor mudou. A operação anterior foi descartada.",
};

export function capacityErrorMessage(error) {
  const text = `${error?.message ?? ""} ${error?.details ?? ""}`;
  for (const [code, message] of Object.entries(ERROR_MESSAGES)) if (text.includes(code) || error?.code === code) return message;
  if (/unique|duplicate key/i.test(text)) return "Já existe um cadastro igual. Confira nomes de tipos e códigos de turno.";
  if (/check constraint|violates/i.test(text)) return "Algum valor ficou fora do permitido. Confira os números informados.";
  return error?.message || "Não foi possível concluir. Tente novamente.";
}

function captureContext() {
  const captured = getWorkspaceContext();
  if (!captured?.id) throw workspaceError("Selecione um setor para consultar a capacidade.");
  return captured;
}

function assertSameContext(captured, signal) {
  const current = getWorkspaceContext();
  if (current?.id !== captured.id || current?.generation !== captured.generation || current?.accountId !== captured.accountId)
    throw workspaceError();
  if (signal?.aborted) throw new DOMException("A consulta foi cancelada.", "AbortError");
}

async function capacityRpc(client, name, params, signal, sector = null) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  let timer;
  try {
    const request = client.rpc(name, params);
    const query = sector ? request.setHeader(READ_SECTOR_HEADER, sector) : request;
    return await Promise.race([
      query.abortSignal ? query.abortSignal(controller.signal) : query,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("A consulta excedeu 20 segundos. Use Atualizar para tentar novamente."));
        }, CAPACITY_QUERY_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function raise(error) {
  throw Object.assign(new Error(capacityErrorMessage(error)), { code: error?.code, cause: error });
}

export async function fetchCapacityRelease({ client = supabase, signal } = {}) {
  const { data, error } = await capacityRpc(client, "get_capacity_engine_release_state", {}, signal);
  if (error) raise(error);
  // Compara pelo número da migração (AAAAMMDDhhmmss): o nome da versão não segue ordem alfabética.
  const migration = Number(data?.migration_version ?? 0);
  const ready = Boolean(data?.schema_ready) && migration >= CAPACITY_RELEASE_MIGRATION;
  return { ready, calendarReady: ready && migration >= CAPACITY_CALENDAR_MIGRATION, lotsReady: ready && migration >= CAPACITY_LOTS_MIGRATION, planReady: ready && migration >= CAPACITY_PLAN_MIGRATION, version: data?.release_version ?? null };
}

export async function fetchCapacitySetupState({ client = supabase, signal } = {}) {
  const captured = captureContext();
  const { data, error } = await capacityRpc(client, "cap_setup_state_v1", {}, signal);
  assertSameContext(captured, signal);
  if (error) raise(error);
  if (!data || data.sector_id !== captured.id) throw workspaceError();
  return { ...data, workspace: { id: captured.id, generation: captured.generation } };
}

/** Painel do turno. Com lotsReady, a conta sai dos lotes do setor; batches só simula outra escolha, sem gravar. */
export async function fetchCapacityBoard({ date, shiftCode, batches = null, lotsReady = false, client = supabase, signal }) {
  const captured = captureContext();
  const params = { p_date: date, p_shift_code: shiftCode };
  const { data, error } = await capacityRpc(client, lotsReady ? "cap_board_v2" : "cap_board_v1", lotsReady ? { ...params, p_batches: batches } : params, signal);
  assertSameContext(captured, signal);
  if (error) raise(error);
  return data;
}

export async function fetchCapacityCalendar({ from, to, client = supabase, signal }) {
  const captured = captureContext();
  const { data, error } = await capacityRpc(client, "cap_calendar_v1", { p_from: from, p_to: to }, signal);
  assertSameContext(captured, signal);
  if (error) raise(error);
  return data;
}

/** Leitura da Capacidade de outro setor a que a pessoa tem acesso, sem trocar o setor aberto. */
export async function readOtherSector({ sector, name, params = {}, client = supabase, signal }) {
  const captured = captureContext();
  const { data, error } = await capacityRpc(client, name, params, signal, sector === captured.id ? null : sector);
  assertSameContext(captured, signal);
  if (error) raise(error);
  return data;
}

/** Leituras e gravações da Capacidade por lote: conferem o setor antes e depois, como as demais. */
export async function capacityLotRpc(name, params, { client = supabase, signal } = {}) {
  const captured = captureContext();
  const { data, error } = await capacityRpc(client, name, params, signal);
  assertSameContext(captured, signal);
  if (error) raise(error);
  return data;
}

export async function saveCapacitySetup({ items, requestId, workspace, client = supabase }) {
  const captured = captureContext();
  if (captured.id !== workspace?.id || captured.generation !== workspace?.generation) throw workspaceError();
  const { data, error } = await peopleCommandRequest(client, "cap_setup_v1", {
    p_request_id: requestId,
    p_payload: { items },
  });
  assertSameContext(captured);
  if (error) raise(error);
  if (!data) throw new Error("O servidor não confirmou o salvamento.");
  return data;
}

export async function executeCapacityCommand({ entity, operation = "save", payload, expectedRevision = null, requestId, workspace, client = supabase }) {
  const captured = captureContext();
  if (captured.id !== workspace?.id || captured.generation !== workspace?.generation) throw workspaceError();
  const { data, error } = await peopleCommandRequest(client, "cap_command_v1", {
    p_request_id: requestId,
    p_entity: entity,
    p_operation: operation,
    p_payload: payload,
    p_expected_revision: expectedRevision,
  });
  assertSameContext(captured);
  if (error) raise(error);
  if (!data) throw new Error("O servidor não confirmou o salvamento.");
  return data;
}

export function formatNumber(value, digits = 0) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// ---------------------------------------------------------------- painel do turno
export const STAGE_LABELS = Object.freeze({ corte: "Corte", colagem: "Colagem de borda", furacao: "Furação", usinagem: "Usinagem", separacao: "Separação", montagem_de_modulo: "Montagem de módulo", embalagem: "Embalagem" });
// De onde vem o ritmo da máquina. meta_turno e meta_celula só aparecem antes da etapa 8 do banco, quando o ritmo saía da meta.
export const RATE_SOURCES = Object.freeze({ capacidade_real: "capacidade real", capacidade_nominal: "nominal × eficiência", maquina: "taxa própria", tipo: "taxa do tipo",
  sem_taxa: "sem capacidade", sem_equipe: "posto sem equipe", meta_turno: "pela meta da máquina", meta_celula: "pela meta da célula" });
/** Máquina que, mesmo com a equipe completa, faz menos que a meta do posto. */
export const belowGoal = (machine) => machine.rate_source !== "sem_equipe" && Number(machine.target) > 0 && machine.nominal_capacity != null
  && Number(machine.nominal_capacity) < Number(machine.target) * 0.995;
// Etapa criada a partir de uma célula (montagem_de_modulo) aparece como texto comum.
export const stageLabel = (code) => STAGE_LABELS[code] ?? String(code ?? "").replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());
export const unitLabel = (unit) => UNITS.find((u) => u.value === unit)?.label ?? "peças";

/**
 * Leitura do painel (cap_board_v1) usada na tela e no relatório: a linha com todos
 * presentes é a etapa mais fraca sem ausências (possível ÷ fração das peças); a perda
 * é a diferença para a linha do turno.
 */
export function summarizeBoard(board) {
  const machines = board?.machines ?? [];
  const lineCapacity = board?.line_capacity == null ? null : Number(board.line_capacity);
  // Só etapas na unidade da linha: chapas e metros não se comparam com peças.
  const comparable = (board?.stages ?? []).filter((s) => s.comparable !== false && s.nominal != null);
  const nominalLine = comparable.length
    ? Math.min(...comparable.map((s) => Number(s.nominal) / Number(s.fraction || 1)))
    : null;
  const loss = lineCapacity != null && nominalLine != null ? Math.max(0, nominalLine - lineCapacity) : null;
  return {
    machines,
    lineCapacity,
    nominalLine,
    loss,
    piecesPerCover: Number(board?.pieces_per_cover || 380),
    // Sem ninguém escalado e sem meta própria, o posto não faz parte do turno: não conta como máquina parada.
    staffed: machines.filter((m) => m.rate_source !== "sem_equipe"),
    uncovered: machines.filter((m) => Number(m.scheduled_minutes) > 0 && Number(m.coverage) < 1 && m.rate_source !== "sem_equipe"),
    missingRate: machines.filter((m) => m.rate_source === "sem_taxa"),
    belowGoal: machines.filter(belowGoal),
  };
}

// ---------------------------------------------------------------- calendário de ausências
export const ABSENCE_KINDS = [
  { kind: "falta", key: "F", label: "Falta", mode: "days", color: "bg-red-500" },
  { kind: "atraso", key: "A", label: "Atraso", mode: "minutes", color: "bg-amber-500" },
  { kind: "falta_parcial", key: "P", label: "Falta parcial", mode: "minutes", color: "bg-orange-500" },
  { kind: "saida_antecipada", key: "S", label: "Saída antecipada", mode: "minutes", color: "bg-yellow-500" },
  { kind: "atestado", key: "T", label: "Atestado", mode: "days", color: "bg-sky-500" },
  { kind: "ferias", key: "V", label: "Férias", mode: "days", color: "bg-emerald-500" },
  { kind: "folga", key: "G", label: "Folga", mode: "days", color: "bg-teal-500" },
  { kind: "afastamento", key: "X", label: "Afastamento", mode: "days", color: "bg-violet-500" },
  { kind: "treinamento", key: "R", label: "Treinamento", mode: "days", color: "bg-indigo-500" },
];
export const ABSENCE_BY_KIND = Object.fromEntries(ABSENCE_KINDS.map((k) => [k.kind, k]));
export const ABSENCE_BY_KEY = Object.fromEntries(ABSENCE_KINDS.map((k) => [k.key, k]));

export function addDaysIso(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function mondayOf(iso) {
  const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDaysIso(iso, weekday === 0 ? -6 : 1 - weekday);
}

export function dayRange(from, count) {
  return Array.from({ length: count }, (_, i) => addDaysIso(from, i));
}

// Data e hora locais do setor viram instante ISO com o deslocamento certo do fuso (sem depender do fuso do navegador).
export function zonedIso(date, time, timeZone = "America/Sao_Paulo") {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = String(time).slice(0, 5).split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(guess))
    .reduce((acc, p) => ({ ...acc, [p.type]: Number(p.value) }), {});
  const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute);
  return new Date(guess - (shown - guess)).toISOString();
}

// Dia local (no fuso do setor) de um instante.
export function localDay(instant, timeZone = "America/Sao_Paulo") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
}

// Ausências que tocam cada dia: a ausência vale de 'starts_at' (inclusive) a 'ends_at' (exclusive).
export function absencesByOperatorDay(absences = [], days = [], timeZone = "America/Sao_Paulo") {
  const map = new Map();
  for (const a of absences) {
    const first = localDay(a.starts_at, timeZone);
    const last = localDay(new Date(new Date(a.ends_at).getTime() - 1), timeZone);
    for (const day of days) {
      if (day < first || day > last) continue;
      const key = `${a.operator_id}|${day}`;
      map.set(key, [...(map.get(key) ?? []), a]);
    }
  }
  return map;
}

// Comando de ausência a partir do formulário rápido.
export function buildAbsencePayload({ id, operatorId, kind, date, days, minutes, time, shift, note }, timeZone = "America/Sao_Paulo") {
  const meta = ABSENCE_BY_KIND[kind];
  if (!meta) throw new Error("Escolha o tipo de ausência.");
  const payload = { id, operator_id: operatorId, kind };
  if (note?.trim()) payload.note = note.trim().slice(0, 280);
  if (meta.mode === "days") {
    const n = Math.round(Number(days));
    if (!(n >= 1 && n <= 366)) throw new Error("Informe de 1 a 366 dias.");
    return { ...payload, start_date: date, days: n };
  }
  const total = Math.round(Number(minutes));
  if (!(total >= 1 && total <= 1440)) throw new Error("Informe os minutos (de 1 a 1440).");
  const starts = String(shift?.starts ?? "06:00").slice(0, 5);
  let ends = String(shift?.ends ?? "14:00").slice(0, 5);
  const endDate = hhmmMinutes(ends) <= hhmmMinutes(starts) ? addDaysIso(date, 1) : date;
  let startIso;
  if (kind === "saida_antecipada") {
    const endIso = zonedIso(endDate, ends, timeZone);
    startIso = new Date(new Date(endIso).getTime() - total * 60000).toISOString();
    return { ...payload, starts_at: startIso, ends_at: endIso };
  }
  startIso = zonedIso(date, kind === "falta_parcial" && time ? time : starts, timeZone);
  return { ...payload, starts_at: startIso, ends_at: new Date(new Date(startIso).getTime() + total * 60000).toISOString() };
}

// Peças a menos por dia e turno entre duas leituras do calendário (impacto do que acabou de ser lançado).
export function calendarImpact(before = [], after = []) {
  const old = new Map(before.map((d) => [`${d.date}|${d.shift_code}`, Number(d.line_capacity ?? 0)]));
  return after
    .map((d) => ({ date: d.date, shift_code: d.shift_code, loss: Math.round((old.get(`${d.date}|${d.shift_code}`) ?? Number(d.line_capacity ?? 0)) - Number(d.line_capacity ?? 0)) }))
    .filter((d) => d.loss !== 0);
}
