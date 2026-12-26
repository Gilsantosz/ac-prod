import { supabase } from '@/lib/supabaseClient';
import { fetchProductionEntriesRange } from '@/lib/dailySummaryData';
import { analyzeGoalProgress } from '@/lib/goalProgress';
import { applyMachineGoals, fetchMachineAwareGoals } from '@/lib/machineGoalContext';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { profileAuthorizationRevision } from '@/lib/profileAuthorizationRevision';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';

const PAGE_SIZE = 1000;
const TIMEOUT_MS = 20000;
// The comparison needs measurements and their provenance, never names, notes,
// customers, phone numbers or personal/medical justifications.
export const PEOPLE_DASHBOARD_PRODUCTION_COLUMNS = [
  'id', 'date', 'cell', 'shift', 'produced', 'target', 'scrap', 'downtime',
  'metric_unit', 'approval_status', 'entry_mode', 'source', 'pieces_quantity',
  'sheet_count', 'edge_meters', 'covers_quantity', 'process_step',
  'operation_name', 'machine_id', 'created_at', 'updated_at',
].join(',');

const issue = (code, message) => ({ code, message });
const failure = (code, message) => Object.assign(new Error(message), { code });
const dateValid = value => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(+parsed)
    && parsed.toISOString().slice(0, 10) === value;
};

export function peopleDashboardAuthorizationKey(user) {
  return user ? profileAuthorizationRevision(user, user.permissions) : null;
}

export function canReadPeopleDashboardPcp(user) {
  return !!user?.id && user.active !== false && user.permissions?.view_pcp === true;
}

export function peopleDashboardSourceState(state, { from, to, scope, issue: problem } = {}) {
  return {
    state, sector_id: scope?.id || null, from, to, complete: false,
    rows: [], resourceRows: [], context: null, plans: [], tasks: [], stations: [], revisionIds: [],
    draftTasks: [], gaps: problem ? [problem] : [], issue: problem || null,
    updated_at: null, fetched_at: null, source_revision: null,
  };
}

function capture(options) {
  const scope = getWorkspaceContext();
  const user = options.user;
  if (!scope?.id || !scope.active || !user?.id || user.active === false
    || scope.accountId !== user.id) throw workspaceError();
  if (!dateValid(options.from) || !dateValid(options.to) || options.from > options.to
    || (new Date(options.to) - new Date(options.from)) / 86400000 >= 366)
    throw failure('DASHBOARD_PERIOD_INVALID', 'Selecione um período válido de até 366 dias.');
  const authorization = peopleDashboardAuthorizationKey(user);
  const guard = () => {
    options.signal?.throwIfAborted();
    const current = getWorkspaceContext();
    const currentUser = options.getUser ? options.getUser() : user;
    if (!current?.active || current.id !== scope.id || current.generation !== scope.generation
      || current.accountId !== scope.accountId || currentUser?.id !== user.id
      || peopleDashboardAuthorizationKey(currentUser) !== authorization)
      throw workspaceError();
  };
  guard();
  return { scope, guard, user };
}

const errorIssue = error => {
  if (['42501', 'PCP_ACCESS_DENIED', 'WORKSPACE_ACCESS_DENIED'].includes(error?.code))
    return issue('SOURCE_FORBIDDEN', 'O servidor não confirmou permissão para esta fonte.');
  if (error?.code === 'SOURCE_TIMEOUT')
    return issue('SOURCE_TIMEOUT', 'A consulta não concluiu no tempo disponível. Atualize para confirmar a base.');
  return issue(error?.code?.startsWith('DASHBOARD_') ? error.code : 'SOURCE_UNAVAILABLE',
    'A fonte não foi confirmada integralmente neste setor e período.');
};

async function runSource(options, work, allowForbidden = false) {
  const captured = capture(options);
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal.reason);
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(failure('SOURCE_TIMEOUT', 'Tempo de consulta excedido.')),
    options.timeoutMs ?? TIMEOUT_MS);
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(controller.signal.reason);
  controller.signal.addEventListener('abort', onAbort, { once: true });
  try {
    const result = await Promise.race([work({ ...captured, signal: controller.signal }), aborted]);
    captured.guard();
    return result;
  } catch (error) {
    captured.guard(); // A changed account/sector/permission never yields an old result.
    const problem = errorIssue(error);
    return peopleDashboardSourceState(allowForbidden && problem.code === 'SOURCE_FORBIDDEN' ? 'forbidden' : 'unavailable',
      { ...options, scope: captured.scope, issue: problem });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

function array(value) {
  if (!Array.isArray(value)) throw failure('DASHBOARD_SOURCE_SHAPE', 'Base de dados incompleta.');
  return value;
}

const latestTime = rows => rows.map(row => row.updated_at || row.published_at || row.created_at)
  .filter(value => value && Number.isFinite(Date.parse(value))).sort().at(-1) || null;

const cellFor = (cells, name) => {
  const exact = cells.filter(cell => cell.name.trim().toLowerCase() === String(name || '').trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  const candidates = cells.filter(cell => getCanonicalCellKey(cell.name) === getCanonicalCellKey(name));
  return candidates.length === 1 ? candidates[0] : null;
};

// A compact audit fingerprint of the rows actually read. This is not a database
// revision or a substitute for the workspace/authorization boundary.
function fingerprint(rows) {
  let hash = 2166136261;
  for (const value of rows.map(row => JSON.stringify([row.id, row.updated_at || row.created_at])).sort())
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `${rows.length}:${(hash >>> 0).toString(16)}`;
}

export async function fetchPeopleDashboardProduction(options = {}) {
  return runSource(options, async ({ scope, signal, guard }) => {
    const [entries, context] = await Promise.all([
      (options.readProduction || fetchProductionEntriesRange)(options.from, options.to,
        { signal, columns: PEOPLE_DASHBOARD_PRODUCTION_COLUMNS }),
      (options.readGoals || fetchMachineAwareGoals)(options.from, options.to, signal),
    ]);
    guard();
    array(entries); array(context?.goals); array(context?.calendar);
    if (entries.some(row => row.sector_id && row.sector_id !== scope.id)
      || context.goals.some(row => row.sector_id && row.sector_id !== scope.id))
      throw failure('DASHBOARD_SECTOR_MISMATCH', 'Fonte de outro setor.');
    // RLS enforces readable cells. The validated workspace adds the selected
    // sector boundary; no inferred or cross-sector cell is included.
    const analysis = analyzeGoalProgress(entries, applyMachineGoals(context, entries, options), {
      period: { from: options.from, to: options.to },
      cellNames: scope.cells || [], includeInsights: false,
    });
    const rows = analysis.goalBuckets.map(bucket => ({
      ...bucket, sector_id: scope.id,
      cell_id: cellFor(scope.cells, bucket.cell)?.id || null,
      machine_id: null, scope_type: 'cell',
      hasProduction: bucket.count > 0 && bucket.measurementPending === 0,
      observed: bucket.count > 0 && bucket.measurementPending === 0,
      realized_quantity: bucket.count > 0 && bucket.measurementPending === 0 ? bucket.produced : null,
    }));
    // Keep resource observations in a separate collection: adding them to the
    // cell buckets would count the same physical output twice. A cell target is
    // not apportioned to each machine, even when only one machine was observed.
    const resourceRows = [];
    const entriesByResource = new Map();
    for (const row of entries) if (row.machine_id && cellFor(scope.cells, row.cell)) {
      if (!entriesByResource.has(row.machine_id)) entriesByResource.set(row.machine_id, []);
      entriesByResource.get(row.machine_id).push(row);
    }
    for (const [machineId, own] of entriesByResource) {
      const resourceAnalysis = analyzeGoalProgress(own, { goals: [], calendar: context.calendar }, {
        period: { from: options.from, to: options.to }, cellNames: scope.cells || [], includeInsights: false,
      });
      for (const bucket of resourceAnalysis.goalBuckets.filter(row => row.count > 0)) resourceRows.push({
        ...bucket, sector_id: scope.id, cell_id: cellFor(scope.cells, bucket.cell)?.id || null,
        machine_id: machineId, scope_type: 'resource', target: null, capacity: null,
        hasProduction: bucket.measurementPending === 0, observed: bucket.measurementPending === 0,
        realized_quantity: bucket.measurementPending === 0 ? bucket.produced : null,
      });
    }
    const gaps = [];
    if (rows.some(row => row.measurementPending > 0))
      gaps.push(issue('MEASUREMENT_PENDING', 'Há apontamentos sem medição na unidade física da comparação.'));
    if (rows.some(row => row.count === 0))
      gaps.push(issue('NO_OBSERVED_PRODUCTION', 'Grupos sem apontamento não comprovam produção observada igual a zero.'));
    if (rows.some(row => row.count > 0 && !(row.target > 0)))
      gaps.push(issue('GOAL_NOT_COMPARABLE', 'Há produção sem meta vigente positiva na mesma unidade.'));
    const fetchedAt = new Date().toISOString();
    return {
      state: 'ready', sector_id: scope.id, from: options.from, to: options.to,
      complete: true, rows, resourceRows, context, gaps, issue: null,
      updated_at: latestTime([...entries, ...context.goals, ...context.calendar]), fetched_at: fetchedAt,
      source_revision: `canonical-production:${fingerprint(entries)}:${fingerprint(context.goals)}:${fingerprint(context.calendar)}`,
      revisionIds: [...new Set(rows.map(row => row.goal_id).filter(Boolean))],
      excluded_count: analysis.excludedCount,
    };
  });
}

async function paged(build, signal, guard) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    guard(); signal.throwIfAborted();
    const { data, error } = await build().range(offset, offset + PAGE_SIZE - 1).abortSignal(signal);
    guard(); signal.throwIfAborted();
    if (error) throw error;
    const page = array(data);
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

/** RLS + captured cell boundary; reading the resource directory never grants PCP
 * access and is independent of the published-plan reader. */
export async function fetchPeopleCapacityResources(options = {}) {
  return runSource(options, async ({ scope, signal, guard }) => {
    const rows = await paged(() => (options.client || supabase).from('production_machines')
      .select('id,name,cell_name,metric_unit,active,shifts,updated_at')
      .order('cell_name').order('name').order('id'), signal, guard);
    return { state: 'ready', complete: true, sector_id: scope.id, from: options.from, to: options.to,
      rows: rows.filter(row => cellFor(scope.cells, row.cell_name)).map(row => ({ ...row, cell_id: cellFor(scope.cells, row.cell_name).id })),
      source_revision: fingerprint(rows), updated_at: latestTime(rows) };
  });
}

const headsKey = plans => JSON.stringify(plans.map(plan =>
  [plan.id, plan.version, plan.current_revision_id]).sort((a, b) => a[0].localeCompare(b[0])));

export async function fetchPeopleDashboardPcp(options = {}) {
  const { scope, user } = capture(options);
  if (!canReadPeopleDashboardPcp(user)) return peopleDashboardSourceState('forbidden', {
    ...options, scope, issue: issue('PCP_PERMISSION_REQUIRED', 'O perfil não possui acesso ao PCP.'),
  });
  return runSource(options, async ({ scope, signal, guard }) => {
    const client = options.client || supabase;
    const confirmRelease = async () => {
      const { data: release, error } = await client.rpc('get_pcp_v3_context').abortSignal(signal);
      guard(); signal.throwIfAborted();
      if (error) throw error;
      if (release?.sector_id !== scope.id || release.version !== 3)
        throw failure('DASHBOARD_PCP_CONTEXT', 'Contexto do PCP não confirmado.');
      if (release.enabled !== true) throw failure('DASHBOARD_PCP_DISABLED', 'PCP V3 não habilitado neste setor.');
    };
    await confirmRelease();
    const readHeads = () => paged(() => client.from('pcp_plans')
      .select('id,sector_id,source_batch_id,version,current_revision_id,created_at,updated_at')
      .eq('sector_id', scope.id).order('created_at').order('id'), signal, guard);
    const [plans, rawStations] = await Promise.all([
      readHeads(),
      paged(() => client.from('production_machines')
        .select('id,name,cell_name,metric_unit,active,shifts,updated_at')
        .order('cell_name').order('name').order('id'), signal, guard),
    ]);
    const stations = rawStations.filter(station => cellFor(scope.cells, station.cell_name))
      .map(station => ({ ...station, sector_id: scope.id,
        cell_id: cellFor(scope.cells, station.cell_name)?.id || null }));
    if (plans.some(plan => plan.sector_id !== scope.id))
      throw failure('DASHBOARD_SECTOR_MISMATCH', 'Plano de outro setor.');
    const revisions = [];
    // Small IN batches bound request size; each batch remains fully paged.
    // No source-batch list, order data or customer snapshot is downloaded.
    for (let offset = 0; offset < plans.length; offset += 100) {
      const ids = plans.slice(offset, offset + 100).map(plan => plan.id);
      revisions.push(...await paged(() => client.from('pcp_plan_revisions')
        .select('id,plan_id,sector_id,number,status,tasks,published_at,created_at')
        .eq('sector_id', scope.id).in('plan_id', ids).in('status', ['published', 'draft'])
        .order('plan_id').order('number').order('id'), signal, guard));
    }
    // RLS may return an empty set after a PCP permission revocation. A final
    // server capability check distinguishes that from a confirmed empty plan.
    const [finalHeads] = await Promise.all([readHeads(), confirmRelease()]);
    if (headsKey(plans) !== headsKey(finalHeads))
      throw failure('DASHBOARD_PCP_REVISION_CHANGED', 'O PCP mudou durante a leitura. Atualize o dashboard.');
    const tasks = [], draftTasks = [], gaps = [], draftGaps = [], revisionIds = [];
    const addGap = (problem, draft) => {
      const destination = draft ? draftGaps : gaps;
      if (!destination.some(existing => existing.code === problem.code)) destination.push(problem);
    };
    const taskFields = ['id', 'date', 'orderId', 'machineId', 'shift', 'stage', 'unit',
      'quantity', 'priority', 'sequence', 'snapshot_token'];
    for (const plan of plans) {
      const published = plan.current_revision_id ? revisions.find(revision =>
        revision.id === plan.current_revision_id && revision.plan_id === plan.id
        && revision.sector_id === scope.id && revision.status === 'published') : null;
      if (plan.current_revision_id && !published)
        throw failure('DASHBOARD_PCP_REVISION_MISSING', 'Revisão publicada atual ausente.');
      if (published) revisionIds.push(published.id);
      for (const revision of revisions.filter(row => row.plan_id === plan.id
        && (row.id === published?.id || row.status === 'draft'))) {
        if (revision.sector_id !== scope.id) throw failure('DASHBOARD_SECTOR_MISMATCH', 'Revisão de outro setor.');
        for (const task of array(revision.tasks)) {
          if (!dateValid(task?.date)) {
            addGap(issue('PCP_TASK_DATE_UNKNOWN', 'Há tarefa sem data válida; o recorte não pôde ser confirmado integralmente.'), revision.status === 'draft');
            continue;
          }
          if (task.date < options.from || task.date > options.to) continue;
          const station = stations.find(row => row.id === task.machineId);
          if (!station) {
            // Do not expose identifiers/counts of tasks in inaccessible cells.
            addGap(issue('PCP_STATION_SCOPE_UNKNOWN', 'Parte da programação não possui posto confirmado no recorte autorizado.'), revision.status === 'draft');
            continue;
          }
          const safe = Object.fromEntries(taskFields.filter(key => key in task).map(key => [key, task[key]]));
          const row = { ...safe, sector_id: scope.id, plan_id: plan.id,
            source_batch_id: plan.source_batch_id, revision_id: revision.id,
            revision_number: revision.number, revision_status: revision.status,
            cell: station.cell_name, cell_id: station.cell_id };
          if (revision.status === 'draft') draftTasks.push(row);
          else tasks.push(row);
        }
      }
    }
    return {
      state: 'ready', sector_id: scope.id, from: options.from, to: options.to,
      complete: gaps.length === 0, rows: tasks, tasks, draftTasks, draftGaps, stations, plans,
      revisionIds, gaps, issue: gaps[0] || null,
      source_revision: `pcp-v3:${headsKey(plans)}`, updated_at: latestTime([...plans, ...revisions]),
      fetched_at: new Date().toISOString(), scope: 'current_published_revisions',
    };
  }, true);
}

export async function fetchPeopleDashboardSources(options = {}) {
  const [production, pcp] = await Promise.all([
    fetchPeopleDashboardProduction(options), fetchPeopleDashboardPcp(options),
  ]);
  return { production, comparison: production, pcp };
}
