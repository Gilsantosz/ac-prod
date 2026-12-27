import {expect} from 'playwright/test';
import {randomUUID} from 'node:crypto';

// O site publicado usa o Supabase self-hosted (srv2241651.hstgr.cloud) desde a virada de 05/12/2026; os builds de
// teste continuam no host antigo. Os testes que rodam contra leoflow.net precisam simular os dois.
export const BACKEND_HOSTS = ['uozuzdfvnufsjsonswag.supabase.co', 'srv2241651.hstgr.cloud'];
export const isBackendHost = host => host.endsWith('.supabase.co') || BACKEND_HOSTS.includes(host);
export const BACKEND_WEBSOCKET = /supabase\.co|srv2241651\.hstgr\.cloud/;
const crypto={randomUUID};
export const PCP_BATCH='11111111-1111-4111-8111-111111111111';
export const PCP_MACHINE='44444444-4444-4444-8444-444444444444';
export const pcpOrders=[{order_id:'22222222-2222-4222-8222-222222222222',order_code:'DEMO-26001',pieces:12,required:8,confirmed:4,blocked:0,prerequisites:0,committed:1,available:3,own_pending:0,snapshot_token:'synthetic-token'},{order_id:'33333333-3333-4333-8333-333333333333',order_code:'DEMO-26002',pieces:12,required:4,confirmed:0,blocked:0,prerequisites:0,committed:1,available:3,own_pending:0,snapshot_token:'synthetic-token'}];
const pcpSource=sector=>({id:sector===CS?'55555555-5555-4555-8555-555555555555':PCP_BATCH,file_name:sector===CS?'Plano_DEMO_CS.txt':'Plano_DEMO_423649.txt',general_lot_code:sector===CS?'DEMO-CS':'DEMO-423649',status:'processed',total_errors:0,partial:false,total_parts:24,file_size:4896,created_at:'2026-10-03T18:39:08Z',orders:pcpOrders.map(o=>({id:o.order_id,order_code:o.order_code}))});
export function pcpTsv(index){const row=Array(33).fill('');row[1]='Projeto fictício';row[2]='Cliente fictício';row[5]='600';row[6]='400';row[7]='18';row[11]='Peça sintética';row[13]='P-'+index;row[14]='SYNTH-'+index;row[24]=row[14];row[25]='DEMO-'+index;row[26]='Corte,Furação';row[28]='DEMO-2600'+index;return row.join('\t');}
// Synthetic identities only; every Supabase HTTP request is intercepted.
const ADMIN = '00000000-0000-4000-8000-000000000001';
const LSM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const EMPTY = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const sectors = [
  { id: LSM, name: 'LSM', cells: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Corte LSM', active: true }] },
  { id: CS, name: 'CS', cells: [{ id: '10000000-0000-4000-8000-000000000002', name: 'Corte CS', active: true }] },
  { id: EMPTY, name: 'Setor vazio', cells: [] },
].map((s) => ({ ...s, active: true, updated_at: '2026-10-01T00:00:00Z', operators: [], operator_ids: [], profile_ids: [ADMIN] }));

export async function pcpFixture(page) {
  const user = { id: ADMIN, email: 'admin.fixture@example.test', aud: 'authenticated', role: 'authenticated',
    app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() };
  const profile = { id: ADMIN, email: user.email, name: 'Administrador de teste', role: 'admin', active: true, permissions: {} };
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss:'https://uozuzdfvnufsjsonswag.supabase.co/auth/v1',aud:'authenticated',iat:Math.floor(Date.now()/1000),sub: ADMIN, session_id: 'fixture-session', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.c3ludGhldGljLXNpZ25hdHVyZQ`;
  const state = {allowed:sectors,requests:[],delayLSM:null,legacyCells:false,plans:new Map(),failOrders:false,mutations:[],audits:[],activityEvents:[]};
  await page.route(url => isBackendHost(url.hostname), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname.split('/').pop();
    const header = req.headers()['x-client-info'];
    const id = header?.startsWith('acprod-workspace/1/') ? header.slice(19) : null;
    state.requests.push({ path: url.pathname, method: req.method(), sector: id });
    const respond = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
      headers: {'access-control-expose-headers':'content-range', 'content-range': Array.isArray(data)?(data.length?`0-${data.length-1}/${data.length}`:'*/0'):'0-0/1' }, body: status === 204 ? '' : JSON.stringify(data) });
    if (url.pathname.includes('/auth/v1/')) {
      if (name === 'token') return respond({ access_token: token, refresh_token: 'fixture-refresh-only', token_type: 'bearer', expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user });
      if (name === 'user') return respond(user);
      return respond({}, 204);
    }
    if (name === 'record_client_activity_v1') {
      const event = req.postDataJSON().p_event;
      state.activityEvents.push({ event, sector: id });
      return respond({ id: event.id, confirmed: true });
    }
    if (name === 'list_recent_browser_activity_v1') return respond([]);
    if (name === 'list_sectors_v1') return respond(state.allowed);
    if (name === 'get_sector_access_status_v1') return respond({ enforced: true, can_manage: true });
    if (name === 'get_workspace_release_v1') return respond({ version: 1, scoped_relations: ['operators', 'cells', 'production_entries'] });
    if (name === 'get_active_sector_context_v1') {
      const next = state.allowed.find((s) => s.id === req.postDataJSON()?.p_sector_id);
      return next ? respond(next) : respond({ message: 'SECTOR_ACCESS_DENIED', code: '42501' }, 403);
    }
    if (name === 'profiles') {
      if (req.headers().accept?.includes('object+json') || url.searchParams.has('id') || !state.legacyCells) return respond(req.headers().accept?.includes('object+json') ? profile : [profile]);
      return respond([profile, { id: '00000000-0000-4000-8000-000000000002', name: 'Conta sintética compartilhada', email: 'shared@example.invalid', role: 'operator', active: true, managed_cells: ['Corte LSM'], access_scope: { cells: ['Corte LSM'] }, permissions: {} }]);
    }
    if (name === 'get_pcp_v3_context') return respond({version:3,enabled:true,sector_id:id,can_edit:true,can_publish:true});
    const args=req.method()==='POST'?req.postDataJSON():{};
    const source=pcpSource(id);
    if (name === 'promob_import_batches') return respond([source]);
    if (name === 'production_machines') return respond([{id:PCP_MACHINE,name:'Furadeira 01',cell_name:'Furação',metric_unit:'pieces',active:true,shifts:['1º Turno']}]);
    if (name === 'production_daily_goals') return respond(Number(url.searchParams.get('offset')||0)>0?[]:[{id:'77777777-7777-4777-8777-777777777777',date:'2026-01-01',cell_name:'Furação',shift:'1º Turno',metric_unit:'pieces',capacity:8,target:8}]);
    if (name === 'get_pcp_v3_source') return args.p_batch_id===source.id?respond(source):respond({message:'PCP_SOURCE_NOT_ACCESSIBLE',code:'42501'},403);
    if (name === 'get_pcp_v3_orders') return state.failOrders?respond({message:'Falha sintética de leitura',code:'TEST_FAILURE'},503):respond({count:2,page:0,rows:pcpOrders});
    if (name === 'pcp_plans') return respond([...state.plans.values()].filter(p=>p.plan.sector_id===id).map(p=>p.plan));
    if (name === 'pcp_plan_audit') return respond(state.audits.filter(a=>a.sector_id===id).slice().reverse());
    if (name === 'pcp_plan_revisions') return respond([...state.plans.values()].filter(p=>p.plan.sector_id===id).flatMap(p=>Object.values(p.history)).map(r=>({id:r.id,number:r.number,status:r.status,published_at:r.published_at})));
    if (name === 'get_pcp_v3_plan') {
      const p=state.plans.get(args.p_plan_id);
      return p?.plan.sector_id===id?respond({...p,revision:p.history[args.p_revision_id]||p.revision,revisions:Object.values(p.history).map(r=>({id:r.id,number:r.number,status:r.status}))}):respond({message:'PCP_PLAN_NOT_ACCESSIBLE',code:'42501'},403);
    }
    if (name === 'get_pcp_v3_validation') return respond({conflicts:[]});
    if (name === 'mutate_pcp_v3_plan') {
      state.mutations.push(args);
      const key=args.p_plan_id||crypto.randomUUID();let p=state.plans.get(key);
      if(!p){p={plan:{id:key,sector_id:id,source_batch_id:source.id,version:0,current_revision_id:null},revision:{id:crypto.randomUUID(),number:1,status:'draft',tasks:[]},history:{},source};state.plans.set(key,p);}
      if(args.p_expected_version!==p.plan.version)return respond({message:'PCP_STALE_VERSION',code:'40001'},409);
      if(args.p_action==='save')p.revision.tasks=args.p_tasks;
      if(args.p_action==='publish'){p.revision.status='published';p.revision.published_at='2026-10-05T12:00:00Z';p.plan.current_revision_id=p.revision.id;}
      if(args.p_action==='fork')p.revision={...p.revision,id:crypto.randomUUID(),number:p.revision.number+1,status:'draft',published_at:null};
      p.plan.version++;p.history[p.revision.id]=JSON.parse(JSON.stringify(p.revision));
      state.audits.push({id:crypto.randomUUID(),sector_id:id,plan_id:key,revision_id:p.revision.id,action:args.p_action,result:{number:p.revision.number},reason:args.p_reason,created_at:'2026-10-05T12:00:00Z'});
      return respond({plan_id:key,revision_id:p.revision.id,number:p.revision.number,status:p.revision.status,version:p.plan.version});
    }
    if (name === 'logout_operator_session') return respond({ success: true });
    if (url.pathname.includes('/functions/v1/')) return respond({ success: true });
    if (name === 'cells') return respond(sectors.find((s) => s.id === id)?.cells || []);
    if (name === 'get_operator_employee_candidates_v1') return respond({ sector_id: id, candidates: [] });
    if (name === 'operators') {
      if (id === LSM && state.delayLSM) await state.delayLSM;
      const sector = sectors.find((s) => s.id === id);
      const rows = !sector?.cells.length ? [] : [{ id: `operator-${id}`, name: `Operador exclusivo ${sector.name}`,
        login_name: `operador.${sector.name.toLowerCase()}`, active: true, primary_cell: sector.cells[0],
        primary_cell_id: sector.cells[0].id, cell_assignments: [], machine_assignments: [] }];
      if (state.legacyCells && rows[0]) Object.assign(rows[0], { cells: ['Corte LSM', 'Corte CS'], primary_cell_id: sectors[0].cells[0].id, primary_cell: sectors[0].cells[0], cell_assignments: sectors.slice(0, 2).map(s => ({ cell_id: s.cells[0].id, active: true, cells: { name: s.cells[0].name } })) });
      return respond(rows).catch(() => {}); // An aborted old request must not reappear after a switch.
    }
    if (['get_general_lot_consultation_v1','get_dashboard_external_completion_batches_v1'].includes(name)) return respond({code:'PGRST202',message:'Synthetic legacy API'},404);
    if (name === 'get_general_lot_tracking') return respond({ general_lots: [], stage_models: [] });
    if (name === 'get_general_lot_tracking_base') return respond({ general_lots: [], stage_models: [] });
    if (name === 'get_lot_route_metrics_bundle_v1') return respond({ route_progress: null, completion_metrics: null });
    if (name === 'get_general_lot_tracking_bundle_v1') return respond({ tracking: { general_lots: [], stage_models: [] }, route_progress: null, completion_metrics: null });
    if (name.startsWith('get_public_')) return respond({ ready: true });
    if (url.pathname.includes('/rest/v1/')) return respond(req.headers().accept?.includes('object+json') ? {} : []);
    return respond({});
  });
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(user.email);
  await page.getByLabel('Senha', { exact: true }).fill('SyntheticFixture123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page.getByText('Escolha o setor de trabalho')).toBeVisible();
  return state;
}

export async function choosePcpSector(page, id) {
  if (await page.getByRole('heading', { name: 'Escolha o setor de trabalho' }).isVisible()) {
    await page.getByRole('button', { name: `Entrar no setor ${sectors.find(s => s.id === id).name}`, exact: true }).click();
  } else {
    await page.getByLabel('Trocar setor').selectOption(id);
  }
  await expect(page.getByLabel('Trocar setor')).toHaveValue(id);
  await expect(page.getByLabel('Trocar setor')).toBeEnabled();
}



export {LSM,CS};
