import test from 'node:test';
import assert from 'node:assert/strict';
import {createSectorRuntime, pendingBelongsToSector} from '../../src/lib/sectorWorkspaceRuntime.mjs';
const a={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',active:true,cells:[{name:'Corte LSM'}]};
const b={id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',active:true,cells:[]};
test('missing and frozen scopes cannot enqueue writes',()=>{const r=createSectorRuntime(); r.enable();assert.throws(()=>r.assert());r.activate(a);r.freeze();assert.throws(()=>r.beginLocalWrite());r.thaw();const h=r.beginLocalWrite();assert.throws(()=>r.freeze());h.finish();r.freeze();});
test('switch discards late read body even if fetch ignores abort',async()=>{const r=createSectorRuntime();r.enable();r.activate(a);let finish;const pending=r.fetch('https://example.test/rest/v1/production_orders',{},()=>new Promise(resolve=>{finish=resolve;}));r.activate(b);finish(new Response('[]'));await assert.rejects(pending,{code:'SECTOR_CONTEXT_CHANGED'});});
test('every request captures sector, including the response body',async()=>{const r=createSectorRuntime();r.enable();r.activate(a);let h;const response=await r.fetch('https://example.test/rest/v1/production_orders',{},async(_,init)=>{h=init.headers.get('x-client-info');return new Response('[1]');});assert.equal(h,'acprod-workspace/1/'+a.id);assert.deepEqual(await response.json(),[1]);});
test('missing scope never means global and auth remains independent',async()=>{const r=createSectorRuntime();r.enable();await assert.rejects(r.fetch('https://e.test/rest/v1/production_orders',{},()=>assert.fail('no request')));const response=await r.fetch('https://e.test/auth/v1/token',{},async()=>new Response('{}'));assert.equal(response.status,200);});
test('write semaphore holds until response data completes',async()=>{const r=createSectorRuntime();r.enable();r.activate(a);let finish;const pending=r.fetch('https://e.test/rest/v1/production_orders',{method:'POST'},()=>new Promise(resolve=>{finish=resolve;}));assert.throws(()=>r.freeze());finish(new Response('{}'));await pending; r.freeze();});
test('queue recovery uses original sector or matching legacy cell',()=>{assert.equal(pendingBelongsToSector({sector_id:a.id},b),false);assert.equal(pendingBelongsToSector({cellName:'Corte LSM'},a),true);assert.equal(pendingBelongsToSector({},a),false);});
test('name search is an abortable read and never blocks a sector switch as a write',async()=>{const r=createSectorRuntime();r.enable();r.activate(a);let finish,signal;const pending=r.fetch('https://e.test/rest/v1/rpc/search_replacement_orders_by_name_v1',{method:'POST'},(_,init)=>new Promise(resolve=>{finish=resolve;signal=init.signal;}));r.freeze();r.activate(b);assert.equal(signal.aborted,true);finish(new Response('[]'));await assert.rejects(pending,{code:'SECTOR_CONTEXT_CHANGED'});});
test('capacity engine reads (cap_board/cap_setup_state/...) are abortable reads, while cap writes keep the barrier',async()=>{for(const rpc of ['cap_board_v1','cap_calendar_v1','cap_simulate_v1','cap_setup_state_v1']){const r=createSectorRuntime();r.enable();r.activate(a);let finish,signal;const pending=r.fetch(`https://e.test/rest/v1/rpc/${rpc}`,{method:'POST'},(_,init)=>new Promise(resolve=>{finish=resolve;signal=init.signal;}));r.freeze();r.activate(b);assert.equal(signal.aborted,true,rpc);finish(new Response('{}'));await assert.rejects(pending,{code:'SECTOR_CONTEXT_CHANGED'});}for(const rpc of ['cap_setup_v1','cap_command_v1']){const r=createSectorRuntime();r.enable();r.activate(a);let finish;const pending=r.fetch(`https://e.test/rest/v1/rpc/${rpc}`,{method:'POST'},()=>new Promise(resolve=>{finish=resolve;}));assert.throws(()=>r.freeze(),undefined,rpc);finish(new Response('{}'));await pending;r.freeze();}});

test('comparar setores: só as leituras da Capacidade pedem outro setor, e o cabeçalho interno não sai', async () => {
  const { createSectorRuntime: create, READ_SECTOR_HEADER } = await import('../../src/lib/sectorWorkspaceRuntime.mjs');
  const home = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
  const runtime = create(); runtime.enable(); runtime.activate({ id: home, active: true, cells: [], accountId: 'a' });
  const sent = [];
  const underlying = async (url, init) => { sent.push([url, Object.fromEntries(init.headers)]); return new Response('{}'); };
  const call = (rpc, sector) => runtime.fetch(`https://x.test/rest/v1/rpc/${rpc}`, { method: 'POST', headers: sector ? { [READ_SECTOR_HEADER]: sector } : {} }, underlying);
  for (const rpc of ['cap_setup_state_v1', 'cap_board_v1', 'cap_board_v2', 'cap_calendar_v1', 'cap_simulate_v1']) await call(rpc, other);
  await call('cap_board_v2');
  assert.deepEqual(sent.map(([, headers]) => headers['x-client-info']), [...Array(5).fill(`acprod-workspace/1/${other}`), `acprod-workspace/1/${home}`]);
  assert.ok(sent.every(([, headers]) => !(READ_SECTOR_HEADER in headers)));
  for (const rpc of ['cap_command_v1', 'cap_setup_v1', 'cap_lot_scope_save_v1', 'admin_upsert_operator_v2']) await assert.rejects(call(rpc, other), { code: 'SECTOR_CONTEXT_CHANGED' });
  await assert.rejects(call('cap_board_v2', 'outro'), { code: 'SECTOR_CONTEXT_CHANGED' });
  assert.equal(sent.length, 6);
});

test('registro de atividade preso não segura a troca de setor e sai com o setor de origem; salvamento segura', async () => {
  const r = createSectorRuntime(); r.enable(); r.activate(a);
  let answer, sent;
  const hang = (_, init) => { sent = init.headers.get('x-client-info'); return new Promise((resolve) => { answer = () => resolve(new Response('{}')); }); };
  const activity = r.fetch('https://e.test/rest/v1/rpc/record_client_activity_v1', { method: 'POST' }, hang);
  assert.equal(r.snapshot().writes, 0);
  assert.equal(sent, `acprod-workspace/1/${a.id}`);
  r.leave(); assert.equal(r.snapshot().leaving, true);
  r.freeze(); r.activate(b); assert.equal(r.snapshot().leaving, false);
  // A resposta atrasada é descartada: a fila guarda o registro e o repete no setor de origem.
  answer(); await assert.rejects(activity, { code: 'SECTOR_CONTEXT_CHANGED' });
  assert.equal(r.snapshot().writes, 0);
  const save = r.fetch('https://e.test/rest/v1/rpc/manual_daily_report_v1', { method: 'POST' }, hang);
  assert.equal(r.snapshot().writes, 1);
  assert.throws(() => r.freeze(), /Conclua o salvamento/);
  answer(); await save; r.freeze(); r.thaw();
});
