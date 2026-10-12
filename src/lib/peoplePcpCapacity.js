import {
  civilDate,
  daysInclusive,
  addCivilDays,
} from "@/lib/peopleCapacityDomain";
import { normalizeProductionUnit } from "@/lib/productionUnitRules";

const STAGES = {
  cut: ["cut", "corte"],
  edge: ["edge", "borda", "bordo"],
  drill: ["drill", "furacao", "fura", "furadeira"],
  cnc: ["cnc", "usinagem", "usinagemcnc"],
  joinery: ["joinery", "marcenaria"],
  separation: ["separation", "separacao"],
  packaging: ["packaging", "embalagem"],
  shipping: ["shipping", "expedicao"],
};
const text = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const stageOf = (value) =>
  Object.entries(STAGES).find(([, aliases]) =>
    aliases.includes(text(value)),
  )?.[0] || null;
const shiftOf = (value) =>
  /^[123](?:\b|º)/.test(String(value).trim()) ? String(value).trim()[0] : null;
const unitOf = (value) => normalizeProductionUnit(value, null);
const known = (value) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const rounded = (value) => Math.round(value * 1000) / 1000;
const keyFor = (value) =>
  JSON.stringify([
    value.date,
    value.cell,
    value.stage,
    value.shift,
    value.resourceId || "",
    value.unit,
  ]);
const reason = (code, message) => ({ code, message });

function taskContext(task, stations, capacity, date = task.date) {
  const issues = [];
  try {
    civilDate(date);
  } catch {
    issues.push(reason("TASK_DATE_INVALID", "Data de programação inválida."));
  }
  const station = stations.find((row) => row.id === task.machineId);
  const unit = unitOf(task.unit);
  const stage = stageOf(task.stage);
  const shift = shiftOf(task.shift);
  const cell = station?.cell_name || station?.cell || null;
  const quantity = Number(task.quantity);
  if (!task.id || !task.orderId || !task.snapshot_token)
    issues.push(
      reason(
        "TASK_IDENTITY_INCOMPLETE",
        "Tarefa, pedido ou versão da origem não informados.",
      ),
    );
  if (!station || !cell)
    issues.push(
      reason(
        "STATION_UNKNOWN",
        "Posto/célula não confirmado no cadastro do PCP.",
      ),
    );
  if (station?.active === false)
    issues.push(
      reason("STATION_INACTIVE", "Posto inativo no cadastro do PCP."),
    );
  if (!unit || task.unit !== unit || !stage || !shift)
    issues.push(
      reason(
        "TASK_UNIT_STAGE_SHIFT_INVALID",
        "Operação, unidade ou turno do PCP inválidos.",
      ),
    );
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    rounded(quantity) !== quantity ||
    (unit !== "meters" && !Number.isInteger(quantity))
  )
    issues.push(
      reason(
        "TASK_QUANTITY_INVALID",
        "Quantidade não corresponde à precisão da unidade do PCP.",
      ),
    );
  if (!Number.isInteger(Number(task.sequence)) || Number(task.sequence) < 1)
    issues.push(
      reason("TASK_SEQUENCE_INVALID", "Sequência de programação inválida."),
    );
  if (
    station &&
    (unitOf(station.metric_unit) !== unit ||
      stageOf(station.stage_code || station.stage || cell) !== stage ||
      (station.shifts?.length &&
        !station.shifts.some((item) => shiftOf(item) === shift)))
  )
    issues.push(
      reason(
        "STATION_CONTRACT_MISMATCH",
        "Posto não confirma esta operação, unidade e turno.",
      ),
    );
  const matches = (capacity.rows || []).filter(
    (row) =>
      row.date === date &&
      (station?.cell_id && row.cell_id
        ? row.cell_id === station.cell_id
        : text(row.cell || row.cell_name) === text(cell)) &&
      shiftOf(row.shift) === shift &&
      unitOf(row.unit) === unit,
  );
  const generic = matches.filter((row) => !row.machine_id);
  const exact = matches.filter((row) => row.machine_id === task.machineId);
  const good = (row) =>
    row.coverage_complete === true && known(row.estimated_capacity);
  const knownGeneric = generic.filter(good);
  const knownResources = matches.filter((row) => row.machine_id && good(row));
  let row = null;
  let resourceId = null;
  if (generic.length > 1 || exact.length > 1)
    issues.push(
      reason(
        "CAPACITY_DUPLICATE",
        "Há mais de uma previsão para a mesma chave de capacidade.",
      ),
    );
  else if (knownGeneric.length && knownResources.length)
    issues.push(
      reason(
        "CAPACITY_SCOPE_AMBIGUOUS",
        "Previsões de célula e recursos se sobrepõem; não é seguro somar ou repartir esses limites.",
      ),
    );
  else if (exact.length && good(exact[0])) {
    row = exact[0];
    resourceId = task.machineId;
  } else if (knownGeneric.length === 1) row = knownGeneric[0];
  else
    issues.push(
      reason(
        "CAPACITY_UNKNOWN",
        "Capacidade prevista não confirmada para esta data, célula, turno, recurso e unidade.",
      ),
    );
  const context = {
    date,
    cell,
    cellId: station?.cell_id || row?.cell_id || null,
    stage,
    shift,
    unit,
    resourceId,
    quantity,
    row,
    issues,
  };
  return {
    ...context,
    key: keyFor(context),
    capacity: issues.length ? null : row.estimated_capacity,
    complete: issues.length === 0,
  };
}

function bounds(capacity, from, to) {
  const start = from || capacity.projection_horizon?.from;
  const end = to || capacity.projection_horizon?.to;
  const days = daysInclusive(start, end);
  if (days > 366)
    throw new RangeError(
      "Avaliação de PCP limitada ao horizonte confirmado de até 366 dias.",
    );
  if (
    capacity.projection_horizon &&
    (start < capacity.projection_horizon.from ||
      end > capacity.projection_horizon.to)
  )
    throw new RangeError("Horizonte solicitado fora da previsão de pessoas.");
  return { from: start, to: end, days };
}

/** Assessment concerns the provided revision, never the sector's total physical production. */
export function assessPcpPeopleCapacity({
  tasks = [],
  stations = [],
  capacity,
  from,
  to,
} = {}) {
  if (!capacity || !Array.isArray(capacity.rows))
    return {
      groups: [],
      taskAssessments: [],
      incomplete: true,
      issues: [
        reason("CAPACITY_SOURCE_UNKNOWN", "Projeção de pessoas não carregada."),
      ],
      methodology: "people-pcp/1",
      scope: "provided_revision",
    };
  const horizon = bounds(capacity, from, to);
  const groups = new Map();
  const taskAssessments = [];
  const duplicateIds = tasks.some(
    (task, index) => tasks.findIndex((row) => row.id === task.id) !== index,
  );
  for (const task of tasks) {
    const context = taskContext(task, stations, capacity);
    if (task.date < horizon.from || task.date > horizon.to)
      context.issues.push(
        reason(
          "TASK_OUTSIDE_HORIZON",
          "Tarefa fora do horizonte confirmado da projeção.",
        ),
      );
    if (duplicateIds)
      context.issues.push(
        reason("TASK_ID_DUPLICATE", "Identificadores de tarefa repetidos."),
      );
    if (
      tasks.some(
        (other) =>
          other !== task &&
          other.date === task.date &&
          other.machineId === task.machineId &&
          other.shift === task.shift &&
          Number(other.sequence) === Number(task.sequence),
      )
    )
      context.issues.push(
        reason(
          "TASK_SEQUENCE_DUPLICATE",
          "Sequência repetida no mesmo posto, data e turno.",
        ),
      );
    const complete = context.complete && context.issues.length === 0;
    if (!groups.has(context.key))
      groups.set(context.key, {
        key: context.key,
        date: context.date,
        cell: context.cell,
        cell_id: context.cellId,
        stage: context.stage,
        shift: context.shift ? context.shift + "º Turno" : null,
        unit: context.unit,
        machineId: context.resourceId,
        scopeType: context.resourceId ? "resource" : "shared_cell",
        quantity: 0,
        capacity: complete ? context.capacity : null,
        excess: null,
        complete,
        issues: [],
        taskIds: [],
        model_revision: context.row?.model_revision ?? null,
      });
    const group = groups.get(context.key);
    group.quantity = rounded(
      group.quantity +
        (Number.isFinite(context.quantity) ? context.quantity : 0),
    );
    group.complete &&= complete;
    group.issues.push(...context.issues);
    group.taskIds.push(task.id);
    taskAssessments.push({
      taskId: task.id,
      key: context.key,
      complete,
      quantity: context.quantity,
      issues: context.issues,
    });
  }
  for (const group of groups.values()) {
    if (!group.complete) group.capacity = null;
    group.excess =
      group.capacity !== null
        ? rounded(Math.max(group.quantity - group.capacity, 0))
        : null;
    group.utilization =
      group.capacity > 0 ? (group.quantity / group.capacity) * 100 : null;
    group.issues = [
      ...new Map(group.issues.map((item) => [item.code, item])).values(),
    ];
  }
  return {
    groups: [...groups.values()],
    taskAssessments,
    incomplete:
      !!capacity.incomplete ||
      [...groups.values()].some((group) => !group.complete),
    issues: capacity.incomplete
      ? [
          reason(
            "SOURCE_PARTIAL",
            "A projeção geral tem recortes incompletos; confira a base de cada grupo.",
          ),
        ]
      : [],
    methodology: "people-pcp/1",
    sourceMethodology: capacity.methodology,
    sourceUpdatedAt: capacity.updated_at || null,
    projection_horizon: horizon,
    scope: "provided_revision",
  };
}

/**
 * Conservative suggestion only. Reserve original dates first, then move overflow to later
 * known dates on the SAME station/shift/stage/unit. Any pending item keeps the original plan
 * intact. Applying the suggestion requires a draft revision and current server validation.
 */
export function proposePcpPeopleRevision({
  tasks = [],
  stations = [],
  capacity,
  from,
  to,
  makeTaskId,
} = {}) {
  const assessment = assessPcpPeopleCapacity({
    tasks,
    stations,
    capacity,
    from,
    to,
  });
  const original = tasks.map((task) => ({ ...task }));
  if (!capacity || !Array.isArray(capacity.rows))
    return {
      tasks: original,
      changes: [],
      pending: [
        {
          code: "CAPACITY_SOURCE_UNKNOWN",
          message: "Projeção de capacidade indisponível.",
        },
      ],
      complete: false,
      assessment,
      published: false,
      requiresServerValidation: true,
    };
  const horizon = bounds(capacity, from, to);
  const pools = new Map();
  const parts = new Map();
  const overflows = [];
  const pending = [];
  const remainingFor = (context) => {
    if (!pools.has(context.key)) pools.set(context.key, context.capacity);
    return pools.get(context.key);
  };
  const takeFrom = (context, quantity) => {
    const precision = context.unit === "meters" ? 1000 : 1;
    const available =
      Math.floor((remainingFor(context) + 1e-9) * precision) / precision;
    const take = rounded(Math.min(quantity, Math.max(available, 0)));
    pools.set(context.key, rounded(remainingFor(context) - take));
    return take;
  };
  const ordered = tasks
    .map((task, index) => ({ task, index }))
    .sort(
      (a, b) =>
        String(a.task.date || "").localeCompare(String(b.task.date || "")) ||
        Number(a.task.sequence) - Number(b.task.sequence) ||
        a.index - b.index,
    );
  // Existing allocations on future dates are reserved before any earlier excess can use them.
  for (const { task } of ordered) {
    const context = taskContext(task, stations, capacity);
    const check = assessment.taskAssessments.find(
      (item) => item.taskId === task.id,
    );
    if (!check?.complete || !context.complete) {
      pending.push({
        taskId: task.id,
        quantity: Number(task.quantity),
        code: "CURRENT_BASE_UNKNOWN",
        message:
          "A programação original não tem uma base íntegra para propor alteração.",
        issues: context.issues,
      });
      continue;
    }
    const kept = takeFrom(context, Number(task.quantity));
    parts.set(task.id, kept > 0 ? [{ date: task.date, quantity: kept }] : []);
    const overflow = rounded(Number(task.quantity) - kept);
    if (overflow > 0) overflows.push({ task, quantity: overflow });
  }
  for (const item of overflows) {
    let remaining = item.quantity;
    const start = addCivilDays(item.task.date, 1);
    if (start <= horizon.to)
      for (
        let offset = 0;
        offset < daysInclusive(start, horizon.to) && remaining > 0;
        offset += 1
      ) {
        const date = addCivilDays(start, offset);
        const context = taskContext(item.task, stations, capacity, date);
        if (!context.complete) continue;
        const take = takeFrom(context, remaining);
        if (take > 0) {
          parts.get(item.task.id).push({ date, quantity: take });
          remaining = rounded(remaining - take);
        }
      }
    if (remaining > 0)
      pending.push({
        taskId: item.task.id,
        quantity: remaining,
        code: "HORIZON_CAPACITY_INSUFFICIENT",
        message:
          "Não há capacidade conhecida suficiente nas próximas datas do horizonte.",
      });
  }
  const candidates = [];
  const ids = new Set();
  const origins = new Map();
  for (const task of tasks) {
    const segments = parts.get(task.id) || [];
    for (let index = 0; index < segments.length; index += 1) {
      const id =
        index === 0
          ? task.id
          : makeTaskId?.({
              originalId: task.id,
              part: index + 1,
              date: segments[index].date,
            });
      if (
        !id ||
        ids.has(id) ||
        (index > 0 &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          ))
      ) {
        pending.push({
          taskId: task.id,
          code: "SPLIT_ID_REQUIRED",
          message:
            "A divisão precisa de identificadores únicos antes de salvar o rascunho.",
        });
        continue;
      }
      ids.add(id);
      origins.set(id, task.id);
      candidates.push({
        ...task,
        id,
        date: segments[index].date,
        quantity: segments[index].quantity,
      });
    }
  }
  // Keep the sequences already scheduled at each destination before appending moved parts.
  const sequences = new Map();
  const originalById = new Map(tasks.map((task) => [task.id, task]));
  const stays = (candidate) =>
    candidate.id === origins.get(candidate.id) &&
    candidate.date === originalById.get(origins.get(candidate.id))?.date;
  for (const candidate of candidates.filter(stays)) {
    const key = JSON.stringify([
      candidate.date,
      candidate.machineId,
      candidate.shift,
    ]);
    const used = sequences.get(key) || new Set();
    used.add(Number(candidate.sequence));
    sequences.set(key, used);
  }
  for (const candidate of candidates.filter((candidate) => !stays(candidate))) {
    const key = JSON.stringify([
      candidate.date,
      candidate.machineId,
      candidate.shift,
    ]);
    const used = sequences.get(key) || new Set();
    let sequence = Number(candidate.sequence);
    if (used.has(sequence)) sequence = Math.max(...used, 0) + 1;
    candidate.sequence = sequence;
    used.add(sequence);
    sequences.set(key, used);
  }
  const changes = tasks
    .map((task) => ({
      taskId: task.id,
      orderId: task.orderId,
      stage: task.stage,
      unit: task.unit,
      machineId: task.machineId,
      shift: task.shift,
      snapshot_token: task.snapshot_token,
      before: { date: task.date, quantity: Number(task.quantity) },
      after: candidates
        .filter((candidate) => origins.get(candidate.id) === task.id)
        .map((candidate) => ({
          id: candidate.id,
          date: candidate.date,
          quantity: candidate.quantity,
          sequence: candidate.sequence,
        })),
    }))
    .filter(
      (change) =>
        change.after.length !== 1 ||
        change.after[0].date !== change.before.date ||
        change.after[0].quantity !== change.before.quantity,
    );
  return {
    tasks: pending.length ? original : candidates,
    changes: pending.length ? [] : changes,
    pending,
    complete: pending.length === 0,
    assessment,
    published: false,
    requiresServerValidation: true,
    methodology: "people-pcp/1",
    scope: "provided_revision",
    reasons: [
      "Reserva das tarefas nas datas originais antes de realocar excedentes.",
      "Realocação apenas para datas posteriores com capacidade confirmada no mesmo posto, turno, operação e unidade.",
      "Esta simulação não confirma os saldos de outras revisões nem publica programação.",
    ],
  };
}
