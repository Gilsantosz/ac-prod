import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
test.use({serviceWorkers:'block'});
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const batch=n=>({id:id(n),general_lot_code:n===1?'15944':'15945',file_name:`Cadastro sintético ${n}.csv`});

for(const transient of [false,true]) for(const width of [1280,390]) test(`baixa sem arquivo ${width}${transient?' com servidor ocupado':''}: seleção, conferência, confirmação e recibo persistido`,async({page})=>{
  await page.setViewportSize({width,height:900});
  await page.routeWebSocket('**supabase.co**',socket=>socket.close());
  await pcpFixture(page);await choosePcpSector(page,LSM);
  const state={closed:new Set(),previews:[],mutations:[],storage:[],recoveries:0,failed:false,listFailures:0};
  const job=(batchId,status='preview')=>({job_id:id(700),batch_id:batchId,sector_id:LSM,created_by:id(1),source_kind:'admin_confirmation',
    batch:{...batch(batchId===id(2)?2:1),...(status==='completed'?{production_archived:true,production_closed_at:'2026-10-27T15:00:00Z',production_closed_reason:'Encerrado no Promob e saída conferida, sem arquivo disponível.'}:{})},
    state:status,processed:status==='completed'?2:0,total:2,fingerprint:'synthetic-fingerprint',confirmation_text:'ENCERRAR 15944',
    summary:{total_roots:2,total_pieces:2,pending_steps:4,pending_replacements:0,blocked_pieces:0,rework_pieces:0,open_nonconformities:0,can_apply:status==='preview',can_resume:status==='applying',errors:[]}});
  await page.route('**/storage/v1/**',route=>{state.storage.push(route.request().url());return route.fulfill({status:404,body:''});});
  await page.route('**/rest/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),name=url.pathname.split('/').pop();
    const args=request.method()==='POST'?request.postDataJSON():null;
    const json=data=>route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
    if(name==='can_view_order_consultation')return json(true);
    if(name==='list_order_consultation_lots_v1'){
      if(transient&&!state.listFailures){state.listFailures++;return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({code:'57014',message:'canceling statement due to statement timeout'})});}
      return json([1,2].filter(n=>!state.closed.has(id(n))).map(n=>({kind:'general_lot',id:id(n),code:batch(n).general_lot_code,context:batch(n).file_name,created_at:'2026-10-27T12:00:00Z'})));
    }
    if(name==='preview_admin_batch_completion_v1'){state.previews.push(args);return json(job(args.p_batch_id,state.closed.has(args.p_batch_id)?'completed':'preview'));}
    if(name==='confirm_admin_batch_completion_v1'){
      state.mutations.push({name,args});
      expect(args.p_confirmation).toBe('ENCERRAR 15944');expect(args.p_fingerprint).toBe('synthetic-fingerprint');
      state.confirmed=true;return json(job(id(1),'applying'));
    }
    if(name==='apply_admin_batch_completion_chunk_v1'){
      state.mutations.push({name,args});
      if(transient&&!state.failed){state.failed=true;return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({code:'57014',message:'canceling statement due to statement timeout'})});}
      state.closed.add(id(1));return json(job(id(1),'completed'));
    }
    // Sem confirmação ainda, o servidor não tem encerramento salvo para o lote.
    if(name==='get_admin_batch_completion_v1'&&!state.confirmed&&!state.closed.has(args.p_batch_id))return json({latest_job:null});
    if(name==='get_admin_batch_completion_v1'){state.recoveries++;return json({latest_job:job(args.p_batch_id,state.closed.has(args.p_batch_id)?'completed':'applying')});}
    return route.fallback();
  });
  await page.goto('consulta-pedidos');
  await page.getByRole('button',{name:'Selecionar lote 15944 para baixa sem arquivo',exact:true}).click();
  const selected=page.getByRole('region',{name:'Baixa do lote selecionado'});
  await expect(selected).toBeFocused();
  await expect(selected).toContainText('incluindo todos os pedidos vinculados');
  if(process.env.LEOFLOW_FIX_OUTPUT){const {mkdir}=await import('node:fs/promises');await mkdir(process.env.LEOFLOW_FIX_OUTPUT,{recursive:true});await selected.screenshot({path:`${process.env.LEOFLOW_FIX_OUTPUT}/baixa-selecao-${width}.png`});}
  expect(state.previews).toHaveLength(0);expect(state.mutations).toHaveLength(0);
  expect(state.listFailures).toBe(transient?1:0);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await selected.getByRole('button',{name:'Dar baixa sem arquivo do lote 15944',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('Etapas pendentes',{exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Confirmar encerramento do lote'})).toBeDisabled();
  if(process.env.LEOFLOW_FIX_OUTPUT)await dialog.screenshot({path:`${process.env.LEOFLOW_FIX_OUTPUT}/baixa-previa-${width}.png`});
  expect(state.previews).toEqual([{p_batch_id:id(1)}]);expect(state.mutations).toHaveLength(0);
  await dialog.getByLabel('Motivo do encerramento').fill('Encerrado no Promob e saída conferida, sem arquivo disponível.');
  await dialog.getByLabel('Digite ENCERRAR 15944').fill('ENCERRAR 15944');
  await dialog.getByRole('button',{name:'Confirmar encerramento do lote'}).click();
  if(transient) await expect(dialog.getByText('O servidor está ocupado. Conferindo o progresso salvo antes de continuar…')).toBeVisible();
  await expect(dialog.getByText(/Produção encerrada\. O lote e o registro/)).toBeVisible();
  expect(state.mutations.map(m=>m.name)).toEqual(['confirm_admin_batch_completion_v1','apply_admin_batch_completion_chunk_v1',...(transient?['apply_admin_batch_completion_chunk_v1']:[])]);
  expect(state.recoveries).toBe(transient?1:0);
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Selecionar lote 15944 para baixa sem arquivo',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Selecionar lote 15945 para baixa sem arquivo',exact:true})).toBeVisible();
  expect(state.storage).toHaveLength(0);
  await page.reload();
  await expect(page.getByRole('button',{name:'Selecionar lote 15945 para baixa sem arquivo',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Selecionar lote 15944 para baixa sem arquivo',exact:true})).toHaveCount(0);
  expect(state.mutations).toHaveLength(transient?3:2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
