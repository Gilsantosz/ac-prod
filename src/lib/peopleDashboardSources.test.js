import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ scope: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => mocks.scope,
  workspaceError: () => Object.assign(new Error('Setor/conta alterado'), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
import {
  fetchPeopleDashboardProduction, fetchPeopleDashboardPcp, fetchPeopleDashboardSources,
  PEOPLE_DASHBOARD_PRODUCTION_COLUMNS, peopleDashboardAuthorizationKey,
  fetchPeopleCapacityResources,
} from './peopleDashboardSources';

const date = '2026-10-05';
const scope = () => ({ id: 'lsm', active: true, generation: 1, accountId: 'user1',
  cells: [{ id: 'edge', name: 'Bordo' }, { id: 'cut', name: 'Corte' }] });
const user = () => ({ id: 'user1', active: true, role: 'manager', permission_version: 'v1',
  permissions: { view_people_capacity: true, view_pcp: true } });
const params = () => ({ from: date, to: date, user: user() });
const station = (patch = {}) => ({ id: 'm1', name: 'Máquina sintética', cell_name: 'Bordo', metric_unit: 'meters', active: true, shifts: ['1º Turno'], ...patch });
const task = (patch = {}) => ({ id: 't1', date, orderId: 'o1', machineId: 'm1', shift: '1º Turno',
  stage: 'edge', unit: 'meters', quantity: 55.125, sequence: 1, priority: 1, snapshot_token: 'opaque-source-revision',
  orderLabel: 'SENSITIVE CUSTOMER', ...patch });
const plan = (patch = {}) => ({ id: 'p1', sector_id: 'lsm', source_batch_id: 'authorized-batch1', version: 2, current_revision_id: 'published1', created_at: date, ...patch });
const revision = (patch = {}) => ({ id: 'published1', plan_id: 'p1', sector_id: 'lsm', number: 1,
  status: 'published', tasks: [task()], published_at: date + 'T12:00:00Z', ...patch });
const goals = () => ({ goals: [{ id: 'goal1', date: '2026-09-01', cell_name: 'Bordo', shift: '1º Turno',
  metric_unit: 'meters', target: 100, capacity: 110 }], calendar: [] });
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

function pcpClient({ plans = [plan()], revisions = [revision()], stations = [station()],
  release = { sector_id: 'lsm', version: 3, enabled: true }, rpcError = null,
  queryHandler } = {}) {
  const requests = [];
  const client = {
    requests,
    rpc: vi.fn(() => {
      const promise = Promise.resolve({ data: release, error: rpcError });
      promise.abortSignal = vi.fn(() => promise);
      return promise;
    }),
    from: vi.fn(table => {
      const query = { table, operations: [] };
      for (const name of ['select', 'eq', 'order', 'in', 'range', 'abortSignal'])
        query[name] = vi.fn((...args) => { query.operations.push([name, ...args]); return query; });
      query.then = async (yes, no) => {
        requests.push(query);
        if (queryHandler) {
          const response = await queryHandler(query, requests);
          if (response) return Promise.resolve(response).then(yes, no);
        }
        let rows = table === 'pcp_plans' ? plans : table === 'pcp_plan_revisions' ? revisions : stations;
        for (const [method, key, value] of query.operations) {
          if (method === 'eq') rows = rows.filter(row => row[key] === value);
          if (method === 'in') rows = rows.filter(row => value.includes(row[key]));
        }
        const [, from, to] = query.operations.find(([name]) => name === 'range');
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null }).then(yes, no);
      };
      return query;
    }),
  };
  return client;
}

beforeEach(() => { mocks.scope = scope(); });
afterEach(() => { vi.useRealTimers(); });

describe('produção/metas canônicas no dashboard de pessoas', () => {
  it('mantém máquinas em coleção alternativa sem duplicar produção da célula ou repartir sua meta', async () => {
    const result = await fetchPeopleDashboardProduction({...params(), readGoals:async()=>goals(),readProduction:async()=>[
      {id:'a',date,cell:'Bordo',shift:'1º Turno',metric_unit:'meters',edge_meters:12.5,produced:12.5,machine_id:'m1'},
      {id:'b',date,cell:'Bordo',shift:'1º Turno',metric_unit:'meters',edge_meters:7.5,produced:7.5,machine_id:'m2'},
      {id:'c',date,cell:'Bordo',shift:'1º Turno',metric_unit:'meters',edge_meters:5,produced:5},
    ]});
    expect(result.rows).toHaveLength(1); expect(result.rows[0]).toMatchObject({realized_quantity:25,target:100,machine_id:null});
    expect(result.resourceRows).toHaveLength(2);
    expect(result.resourceRows.map(row=>[row.machine_id,row.realized_quantity,row.target])).toEqual([['m1',12.5,null],['m2',7.5,null]]);
  });
  it('diretório de recursos respeita células autorizadas e não exige nem lê PCP', async () => {
    const client = pcpClient({stations:[station(),station({id:'foreign',cell_name:'Célula fora do setor'})]});
    const result = await fetchPeopleCapacityResources({...params(),user:{...user(),permissions:{view_people_capacity:true}},client});
    expect(result.state).toBe('ready'); expect(result.rows).toHaveLength(1); expect(result.rows[0]).toMatchObject({id:'m1',cell_id:'edge'});
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).toHaveBeenCalledWith('production_machines');
  });
  it('mantém decimais e unidades, resolve meta herdada uma vez e exclui lançamentos invalidados', async () => {
    const entries = [
      { id: 'a', date, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 20, edge_meters: 20.125 },
      { id: 'b', date, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 30, edge_meters: 30.5 },
      { id: 'c', date, cell: 'Corte', shift: '1º Turno', metric_unit: 'pieces', produced: 5 },
      { id: 'd', date, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 999, approval_status: 'void' },
    ];
    const readProduction = vi.fn().mockResolvedValue(entries);
    const result = await fetchPeopleDashboardProduction({ ...params(), readProduction, readGoals: vi.fn().mockResolvedValue(goals()) });
    expect(result).toMatchObject({ state: 'ready', complete: true, sector_id: 'lsm', excluded_count: 1 });
    expect(result.rows.find(row => row.metric_unit === 'meters')).toMatchObject({
      produced: 50.625, target: 100, count: 2, is_inherited: true, observed: true, cell_id: 'edge', machine_id: null,
    });
    expect(result.rows.find(row => row.metric_unit === 'pieces')).toMatchObject({ produced: 5, target: null });
    expect(result).not.toHaveProperty('total');
    expect(readProduction).toHaveBeenCalledWith(date, date, expect.objectContaining({ columns: PEOPLE_DASHBOARD_PRODUCTION_COLUMNS, signal: expect.any(AbortSignal) }));
    expect(PEOPLE_DASHBOARD_PRODUCTION_COLUMNS).not.toMatch(/customer|operator|notes|phone|cnpj/);
  });
  it('meta sem apontamento permanece visível mas realizado observado é desconhecido', async () => {
    const result = await fetchPeopleDashboardProduction({ ...params(), readProduction: async () => [], readGoals: async () => goals() });
    expect(result.rows[0]).toMatchObject({ target: 100, count: 0, observed: false, hasProduction: false, realized_quantity: null });
    expect(result.gaps).toContainEqual(expect.objectContaining({ code: 'NO_OBSERVED_PRODUCTION' }));
  });
  it('baixa só em peças não prova produção de metros igual a zero', async () => {
    const result = await fetchPeopleDashboardProduction({ ...params(), readProduction: async () => [
      { id: 'a', date, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 3,
        pieces_quantity: 3, source: 'collection_fabric_v3' },
    ], readGoals: async () => goals() });
    expect(result.rows.find(row => row.metric_unit === 'meters')).toMatchObject({
      measurementPending: 3, observed: false, realized_quantity: null,
    });
    expect(result.gaps).toContainEqual(expect.objectContaining({ code: 'MEASUREMENT_PENDING' }));
  });
  it('consultas independentes iniciam juntas; falha em metas não vira meta zero nem base parcial', async () => {
    const pending = deferred();
    const readProduction = vi.fn(() => pending.promise);
    const readGoals = vi.fn(() => Promise.reject({ code: 'PGRST205' }));
    const result = await fetchPeopleDashboardProduction({ ...params(), readProduction, readGoals });
    expect(readProduction).toHaveBeenCalled(); expect(readGoals).toHaveBeenCalled();
    expect(result).toMatchObject({ state: 'unavailable', complete: false, rows: [], context: null });
    pending.resolve([]);
  });
  it('erro em segunda página de produção descarta toda comparação', async () => {
    const result = await fetchPeopleDashboardProduction({ ...params(),
      readProduction: async () => { throw { code: '503' }; }, readGoals: async () => goals() });
    expect(result.rows).toEqual([]); expect(result.complete).toBe(false);
  });
  it('produção de setor divergente falha fechada', async () => {
    const result = await fetchPeopleDashboardProduction({ ...params(), readProduction: async () => [{ sector_id: 'cs' }], readGoals: async () => goals() });
    expect(result).toMatchObject({ state: 'unavailable', issue: { code: 'DASHBOARD_SECTOR_MISMATCH' } });
  });
  it.each([
    ['troca de setor', () => { mocks.scope = { ...scope(), id: 'cs' }; }],
    ['geração nova do mesmo setor', () => { mocks.scope = { ...scope(), generation: 2 }; }],
    ['nova conta', () => { mocks.scope = { ...scope(), accountId: 'user2' }; }],
  ])('%s descarta leitura atrasada', async (_, change) => {
    const pending = deferred();
    const result = fetchPeopleDashboardProduction({ ...params(), readProduction: () => pending.promise, readGoals: async () => goals() });
    change(); pending.resolve([]);
    await expect(result).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });
  it.each(['permission', 'logout'])('revogação %s durante resposta não retorna dados', async kind => {
    const pending = deferred(); let current = user();
    const result = fetchPeopleDashboardProduction({ ...params(), getUser: () => current,
      readProduction: () => pending.promise, readGoals: async () => goals() });
    current = kind === 'logout' ? null : { ...user(), permissions: { view_people_capacity: false } };
    pending.resolve([]);
    await expect(result).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });
  it('timeout aborta rede e mostra fonte desconhecida; cancelamento externo rejeita', async () => {
    vi.useFakeTimers(); let signal;
    const pending = fetchPeopleDashboardProduction({ ...params(), timeoutMs: 10,
      readProduction: async (_from, _to, options) => { signal = options.signal; return new Promise(() => {}); },
      readGoals: async () => goals() });
    await vi.advanceTimersByTimeAsync(11);
    expect(await pending).toMatchObject({ state: 'unavailable', complete: false, issue: { code: 'SOURCE_TIMEOUT' } });
    expect(signal.aborted).toBe(true);
    const controller = new AbortController();
    const cancelled = fetchPeopleDashboardProduction({ ...params(), signal: controller.signal,
      readProduction: async () => new Promise(() => {}), readGoals: async () => goals() });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('período inválido não inicia consultas, e autorização distingue negativas explícitas', async () => {
    const readProduction = vi.fn();
    await expect(fetchPeopleDashboardProduction({ ...params(), from: '2026-02-30', readProduction })).rejects.toMatchObject({ code: 'DASHBOARD_PERIOD_INVALID' });
    expect(readProduction).not.toHaveBeenCalled();
    expect(peopleDashboardAuthorizationKey(user())).not.toBe(peopleDashboardAuthorizationKey({ ...user(), permissions: { view_pcp: false } }));
  });
});

describe('PCP real com revisão publicada atual e autorização', () => {
  it('usa apenas current_revision_id published; mantém draft separado e não expõe nome de cliente', async () => {
    const client = pcpClient({ revisions: [revision(), revision({ id: 'draft2', number: 2, status: 'draft', tasks: [task({ quantity: 1000 })] }),
      revision({ id: 'old', number: 0, status: 'superseded', tasks: [task({ quantity: 9999 })] })] });
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(result).toMatchObject({ state: 'ready', complete: true, revisionIds: ['published1'], scope: 'current_published_revisions' });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ quantity: 55.125, plan_id: 'p1', source_batch_id: 'authorized-batch1',
      revision_id: 'published1', revision_number: 1, cell_id: 'edge', snapshot_token: 'opaque-source-revision' });
    expect(result.draftTasks[0].quantity).toBe(1000);
    expect(JSON.stringify(result)).not.toContain('SENSITIVE CUSTOMER');
    expect(client.rpc).toHaveBeenCalledWith('get_pcp_v3_context');
    expect(client.requests.filter(row => row.table === 'pcp_plans')).toHaveLength(2);
    for (const request of client.requests.filter(row => row.table === 'pcp_plans'))
      expect(request.select).toHaveBeenCalledWith(expect.stringContaining('source_batch_id'));
  });
  it('PCP permitido porém vazio é base confirmada, sem rascunho promovido a produção', async () => {
    const result = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({ plans: [], revisions: [], stations: [] }) });
    expect(result).toMatchObject({ state: 'ready', complete: true, rows: [], revisionIds: [] });
    const draftOnly = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({
      plans: [plan({ current_revision_id: null })], revisions: [revision({ id: 'draft1', status: 'draft' })] }) });
    expect(draftOnly.rows).toEqual([]); expect(draftOnly.draftTasks).toHaveLength(1);
  });
  it('negação explícita não chama RPC nem tabela, inclusive para administrador', async () => {
    const client = pcpClient();
    const result = await fetchPeopleDashboardPcp({ ...params(), client,
      user: { ...user(), role: 'admin', permissions: { view_pcp: false } } });
    expect(result).toMatchObject({ state: 'forbidden', complete: false, rows: [] });
    expect(client.rpc).not.toHaveBeenCalled(); expect(client.from).not.toHaveBeenCalled();
  });
  it.each([
    ['habilitação ausente', { release: { sector_id: 'lsm', version: 3, enabled: false } }, 'unavailable'],
    ['permissão servidor revogada', { rpcError: { code: '42501' } }, 'forbidden'],
    ['contexto de outro setor', { release: { sector_id: 'cs', version: 3, enabled: true } }, 'unavailable'],
  ])('%s não é um PCP sem tarefas', async (_, options, state) => {
    const client = pcpClient(options);
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(result).toMatchObject({ state, complete: false, rows: [] });
    expect(client.from).not.toHaveBeenCalled();
  });
  it('revisão publicada ausente não cai no rascunho', async () => {
    const result = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({
      revisions: [revision({ id: 'draft2', status: 'draft' })] }) });
    expect(result).toMatchObject({ state: 'unavailable', rows: [], issue: { code: 'DASHBOARD_PCP_REVISION_MISSING' } });
  });
  it('mudança de publicação enquanto carrega descarta mistura das versões', async () => {
    let headsReads = 0;
    const client = pcpClient({ queryHandler: query => {
      if (query.table === 'pcp_plans' && ++headsReads === 2)
        return { data: [plan({ version: 3, current_revision_id: 'newrevision' })], error: null };
    } });
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(result).toMatchObject({ state: 'unavailable', rows: [], issue: { code: 'DASHBOARD_PCP_REVISION_CHANGED' } });
  });
  it('revogação no servidor durante a leitura não aparece como programação vazia', async () => {
    const client = pcpClient(); let checks = 0;
    client.rpc.mockImplementation(() => {
      const promise = Promise.resolve(++checks === 1
        ? { data: { sector_id: 'lsm', version: 3, enabled: true }, error: null }
        : { data: null, error: { code: '42501' } });
      promise.abortSignal = () => promise;
      return promise;
    });
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(checks).toBe(2);
    expect(result).toMatchObject({ state: 'forbidden', complete: false, rows: [], issue: { code: 'SOURCE_FORBIDDEN' } });
  });
  it('JSON da publicação com mais de 2.000 tarefas conserva todas as tarefas do período', async () => {
    const tasks = Array.from({ length: 2501 }, (_, index) => task({ id: `t${index}`, sequence: index + 1 }));
    const result = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({ revisions: [revision({ tasks })] }) });
    expect(result.rows).toHaveLength(2501);
    expect(result.rows.at(-1).id).toBe('t2500');
  });
  it('erro de leitura de planos ou estações interrompe avaliação sem usar os pedaços carregados', async () => {
    const client = pcpClient({ queryHandler: query => query.table === 'production_machines'
      ? { data: null, error: { code: '503' } } : undefined });
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(result).toMatchObject({ state: 'unavailable', complete: false, rows: [], stations: [], revisionIds: [] });
  });
  it('janela filtra tarefas e posto não autorizado não expõe identificadores ou quantidade', async () => {
    const result = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({ revisions: [revision({ tasks: [
      task(), task({ id: 'outside', date: '2026-10-06' }),
      task({ id: 'PRIVATE-TASK', machineId: 'PRIVATE-MACHINE', quantity: 987654 }),
    ] })] }) });
    expect(result.rows.map(row => row.id)).toEqual(['t1']);
    expect(result.complete).toBe(false);
    expect(result.gaps[0].code).toBe('PCP_STATION_SCOPE_UNKNOWN');
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE-TASK|PRIVATE-MACHINE|987654|outside/);
  });
  it('rascunho com lacuna não desqualifica a revisão publicada íntegra', async () => {
    const result = await fetchPeopleDashboardPcp({ ...params(), client: pcpClient({ revisions: [revision(), revision({
      id: 'draft2', status: 'draft', tasks: [task({ date: 'bad' })],
    })] }) });
    expect(result.complete).toBe(true); expect(result.gaps).toEqual([]);
    expect(result.draftGaps[0].code).toBe('PCP_TASK_DATE_UNKNOWN');
  });
  it('pagina mais de 2.000 planos e estações, sem limite oculto ou consultas por dia', async () => {
    const plans = Array.from({ length: 2001 }, (_, index) => plan({ id: `p${index}`, current_revision_id: null }));
    const stations = Array.from({ length: 2001 }, (_, index) => station({ id: `m${index}` }));
    const client = pcpClient({ plans, stations, revisions: [] });
    const result = await fetchPeopleDashboardPcp({ ...params(), client });
    expect(result.plans).toHaveLength(2001); expect(result.stations).toHaveLength(2001);
    expect(client.requests.filter(row => row.table === 'pcp_plans')).toHaveLength(6);
    expect(client.requests.filter(row => row.table === 'production_machines')).toHaveLength(3);
    expect(client.requests.filter(row => row.table === 'pcp_plan_revisions')).toHaveLength(21);
    for (const request of client.requests) expect(request.abortSignal).toHaveBeenCalled();
  });
  it('fontes carregam em paralelo e PCP indisponível não apaga comparação canônica pronta', async () => {
    const result = await fetchPeopleDashboardSources({ ...params(), client: pcpClient({ rpcError: { code: '503' } }),
      readProduction: async () => [], readGoals: async () => goals() });
    expect(result.production.state).toBe('ready'); expect(result.comparison).toBe(result.production);
    expect(result.pcp.state).toBe('unavailable');
  });
});
