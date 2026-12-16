import { supabase } from '@/lib/supabaseClient';
import { getDashboardPeriodRange, isAnnualFilterActive, nextCalendarDate } from '@/lib/dashboardPeriod';
import { fetchMachineGoals } from '@/lib/machineGoals';

const PAGE_SIZE = 1000;

// O dashboard usa somente este recorte de production_entries. Evitar select('*')
// reduz o tráfego sem alterar os cálculos, filtros ou relatórios existentes.
export const DASHBOARD_PRODUCTION_SELECT = [
  'id',
  'lot_id',
  // Lote geral da bipagem: produção do dia por lote e etapa na faixa de lotes.
  'pcp_import_batch_id',
  'date',
  'shift',
  'cell',
  'hour',
  'produced',
  'target',
  'scrap',
  'downtime',
  'operator',
  'notes',
  'created_at',
  'process_step',
  'entry_mode',
  'source',
  'is_manual',
  'approval_status',
  'client_event_id',
  'operation_name',
  'route_name',
  'metric_unit',
  'metric_unit_label',
  'metric_name',
  'planned_capacity',
  'planned_target',
  'realized_quantity',
  'sheet_count',
  'edge_meters',
  'pieces_quantity',
  'covers_quantity',
  'machine_id',
  'machine_name',
].join(',');

// This is a query scope, not an authorization boundary: RLS independently
// decides which cells a signed-in user may read. An empty scope fails closed.
const scopeNames = (options) => options.cellNames === undefined ? undefined
  : [...new Set((options.cellNames || []).filter((name) => typeof name === 'string' && name.trim())
    .flatMap((name) => [name, name.trim().replace(/\s+/g, ' ')]))];
const scopeQuery = (query, column, names) => names === undefined ? query : query.in(column, names);
const assertRead = options => {
  options.assertScope?.();
  options.signal?.throwIfAborted();
};
const abortable = (query, options) => options.signal ? query.abortSignal(options.signal) : query;


export async function fetchDashboardProductionEntries(referenceDate, year, options = {}) {
  assertRead(options);
  const names = scopeNames(options);
  if (names?.length === 0) return [];
  const { startDate, endDate } = getDashboardPeriodRange(referenceDate, year, options.period);
  const rows = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    assertRead(options);
    const query = supabase
      .from('production_entries')
      .select(DASHBOARD_PRODUCTION_SELECT)
      .gte('date', startDate)
      .lt('date', endDate)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    const { data, error } = await abortable(scopeQuery(query, 'cell', names), options).range(offset, offset + PAGE_SIZE - 1);

    assertRead(options);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  return rows.map((row) => ({ ...row, created_date: row.created_at }));
}

export async function fetchDashboardYearBounds(options = {}) {
  assertRead(options);
  const names = scopeNames(options);
  if (names?.length === 0) return { oldestDate: undefined, newestDate: undefined };
  const boundary = ascending => abortable(scopeQuery(supabase
    .from('production_entries')
    .select('date')
    .not('date', 'is', null)
    .order('date', { ascending }), 'cell', names), options).limit(1);
  const oldestResult = await boundary(true);
  assertRead(options);
  if (oldestResult.error) throw oldestResult.error;
  const newestResult = await boundary(false);
  assertRead(options);
  if (newestResult.error) throw newestResult.error;

  return {
    oldestDate: oldestResult.data?.[0]?.date,
    newestDate: newestResult.data?.[0]?.date,
  };
}

// Goal history is effective-dated. A lower date bound would discard the last
// valid goal inherited from previous months. Never fall back to legacy daily_goals.
export async function fetchDashboardDailyGoals(referenceDate, year, options = {}) {
  assertRead(options);
  const names = scopeNames(options);
  if (names?.length === 0) return [];
  const { endDate } = getDashboardPeriodRange(referenceDate, year, options.period);
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    assertRead(options);
    const query = supabase.from('production_daily_goals')
      .select('id,date,shift,cell_name,metric_unit,target,capacity,updated_at')
      .lt('date', endDate)
      .order('date', { ascending: true }).order('id', { ascending: true });
    const { data, error } = await abortable(scopeQuery(query, 'cell_name', names), options).range(offset, offset + PAGE_SIZE - 1);
    assertRead(options);
    if (error) throw error;
    rows.push(...(data || []).map((goal) => ({ ...goal, cell: goal.cell_name })));
    if ((data || []).length < PAGE_SIZE) return rows;
  }
}

export async function fetchDashboardGoalContext(referenceDate, year, options = {}) {
  assertRead(options);
  const names = scopeNames(options);
  if (names?.length === 0) return { goals: [], calendar: [], machineGoals: [], range: null };
  const { startDate, endDate } = getDashboardPeriodRange(referenceDate, year, options.period);
  const loadCalendar = async () => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      assertRead(options);
      let query = supabase.from('workday_calendar')
        .select('id,date,cell,shift,is_workday,updated_at')
        .gte('date', startDate).lt('date', endDate)
        .order('date', { ascending: true }).order('id', { ascending: true });
      // Global calendar overrides also apply inside a sector. Quote raw cell
      // names in the PostgREST expression so punctuation cannot alter filters.
      if (names !== undefined) query = query.or(`cell.is.null,cell.eq."",cell.in.(${names.map((name) => JSON.stringify(name)).join(',')})`);
      const { data, error } = await abortable(query, options).range(offset, offset + PAGE_SIZE - 1);
      assertRead(options);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < PAGE_SIZE) return rows;
    }
  };
  // Metas, calendário e metas por máquina não dependem entre si: uma ida e volta
  // ao servidor em vez de três. Metas por máquina seguem a mesma vigência; a
  // célula sem meta própria usa a soma delas.
  const [goals, calendar, machineGoals] = await Promise.all([
    fetchDashboardDailyGoals(referenceDate, year, options),
    loadCalendar(),
    fetchMachineGoals({ endDate, cellNames: names, signal: options.signal, assertScope: options.assertScope }),
  ]);
  assertRead(options);
  return { goals, calendar, machineGoals, range: { startDate, endDate } };
}

const qualityZone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', timeZoneName: 'shortOffset' });
function businessDayStart(date) {
  const midnight = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(+midnight) || midnight.toISOString().slice(0, 10) !== date) throw new Error('Data inválida para a qualidade do painel.');
  const offset = qualityZone.formatToParts(new Date(`${date}T12:00:00Z`)).find((part) => part.type === 'timeZoneName')?.value;
  const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(offset || '');
  if (!match) throw new Error('Não foi possível determinar o fuso da operação.');
  const minutes = (Number(match[2] || 0) * 60 + Number(match[3] || 0)) * (match[1] === '-' ? -1 : 1);
  return new Date(+midnight - minutes * 60000).toISOString();
}

/** NCs registered during the selected day/year. Unlike the production history
 * query, this must not include the adjacent month used for trend charts. */
export async function fetchDashboardQualityContext(referenceDate, year, options = {}) {
  assertRead(options);
  const names = scopeNames(options);
  if (names?.length === 0) return [];
  const annual = isAnnualFilterActive(year);
  const fromDate = options.period?.from || (annual ? `${year}-01-01` : referenceDate);
  const from = businessDayStart(fromDate);
  const nextDay = new Date(`${fromDate}T12:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const toDate = options.period ? nextCalendarDate(options.period.to) : annual ? `${Number(year) + 1}-01-01` : nextDay.toISOString().slice(0, 10);
  const to = businessDayStart(toDate);
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    assertRead(options);
    const query = supabase.from('quality_nonconformities')
      .select('id,cell_name,quantity,status,created_at,detected_at')
      .gte('created_at', from).lt('created_at', to)
      .order('created_at', { ascending: true }).order('id', { ascending: true });
    const { data, error } = await abortable(scopeQuery(query, 'cell_name', names), options).range(offset, offset + PAGE_SIZE - 1);
    assertRead(options);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < PAGE_SIZE) return rows;
  }
}
