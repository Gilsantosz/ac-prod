import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

// UI evidence only: synthetic identities and records; every backend request is intercepted.
test.use({ video: 'off' });
const out = 'test-results/reference-fidelity';
const now = new Date();
const cellNames = ['Corte LSM','Bordo','Furação','Usinagem','Marcenaria','Separação','Embalagem'];
const civil = value => value.split('-').reverse().join('/');
const catalog = [
  ['MDF riscado', 'Material', 'high'], ['Bordo descolado', 'Material', 'medium'],
  ['Furação fora de medida', 'Máquina', 'high'], ['Mancha na pintura', 'Meio ambiente', 'medium'],
  ['Peça lascada', 'Método', 'critical'], ['Montagem incorreta', 'Método', 'medium'],
  ['Colagem deficiente', 'Mão de obra', 'medium'], ['Dimensão incorreta', 'Medição', 'high'],
].map(([name, six_m_category, default_severity], i) => ({ id: `defect-${i+1}`, code: `DEF-00${i+1}`, name, six_m_category, default_severity, category: 'Geral', description: 'Descrição sintética para validar o editor.', display_order: i+1, active: i !== 5 }));
const nonconformities = Array.from({ length: 4 }, (_, i) => ({
  id: `nc-${i+1}`, nc_code: `NC-SINT-${i+1}`, defect_id: 'defect-3', defect_name: catalog[i+2].name,
  quantity: 1, severity: ['critical','high','medium','low'][i], status: ['open','analysis','contained','closed'][i],
  disposition: ['rework','scrap','replacement','hold'][i], lot_code: `LT-SINT-00${i+1}`,
  order_number: `PED-${5222-i}`, cell_name: 'Corte LSM', operator_name: `Colaborador sintético ${i+1}`,
  created_at: now.toISOString(), detected_at: now.toISOString(), notes: 'Registro isolado para validação visual.',
}));
const actions = [{
  id: 'action-1', nonconformity_id: 'nc-1', action_type: 'corrective',
  what: 'Ajustar broca e refazer a furação das peças afetadas', why: 'Desgaste da broca',
  how: 'Substituir ferramenta e validar medida em cinco peças', who_owner_name: 'Colaborador sintético 01',
  when_deadline: now.toISOString(), where_location: 'Furação', how_much: 120, status: 'in_progress',
  created_at: now.toISOString(), efficacy_verified: false,
}];
const readings = Array.from({ length: 30 }, (_, i) => {
  const date = new Date(now); date.setDate(date.getDate()-29+i); date.setHours(12,0,0,0);
  return [
    { id: `approved-${i}`, status: 'approved', quantity: 98+i%3 },
    { id: `rejected-${i}`, status: 'rejected', quantity: 2+i%3 },
  ].map(row => ({ ...row, piece_id: row.id, step_name: 'Corte', cell_name: 'Corte LSM', created_at: date.toISOString() }));
}).flat();

async function install(page) {
  const writes = [];
  await page.route('**/*', route => ['127.0.0.1','localhost','uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const fixture = await pcpFixture(page);
  fixture.allowed = fixture.allowed.map(sector => sector.id === LSM ? { ...sector,
    cells: cellNames.map((name,index) => ({ id: '10000000-0000-4000-8000-' + String(index+1).padStart(12,'0'), name, active:true })) } : sector);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request();
    const name = new URL(request.url()).pathname.split('/').pop().replace(/^ws_data_/, '');
    const respond = data => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(0, data.length-1)}/${data.length}`, 'access-control-expose-headers':'content-range' }, body: JSON.stringify(data) });
    if (['quality_defect_catalog','quality_nonconformities','quality_actions','production_stage_readings'].includes(name) && request.method() !== 'GET') {
      writes.push({name, method:request.method()});
      return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({message:'Visual validation does not mutate data'})});
    }
    if(name === 'quality_defect_catalog') return respond(catalog);
    if(name === 'quality_nonconformities') return respond(nonconformities);
    if(name === 'quality_actions') return respond(actions);
    if(name === 'production_stage_readings') return respond(readings);
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return writes;
}

for (const [width,theme] of [[1440,'light'],[390,'dark']]) test(`quality reference v3 ${width} ${theme}`, async ({page}, testInfo) => {
  test.setTimeout(120000);
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme => localStorage.setItem('theme',theme),theme);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const writes=await install(page);
  await mkdir(out,{recursive:true});
  const captures=[];
  async function capture(name) {
    const filename = `quality-${name}-${width}-${theme}.png`;
    const path=`${out}/${filename}`;
    await page.screenshot({path,fullPage:true,animations:'disabled'});
    await testInfo.attach(filename, {path, contentType: 'image/png'});
    const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(width+1);
    captures.push({name,path,...geometry});
  }
  await page.goto('qualidade/controle-estatistico');
  await expect(page.getByRole('heading',{name:'Controle Estatístico',exact:true})).toBeVisible();
  await expect(page.getByRole('img',{name:/Carta p com/})).toBeVisible();
  const startField = page.getByLabel('Data inicial da qualidade',{exact:true});
  await expect(startField.locator('..').locator('.records-date-display')).toHaveText(civil(await startField.inputValue()));
  await capture('spc-p');
  await page.getByRole('button',{name:'Carta u',exact:true}).click();
  await expect(page.getByRole('img',{name:/Carta u com/})).toBeVisible();
  await capture('spc-u');
  await page.getByRole('button',{name:'Inspeções',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Inspeções por dia',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ações',exact:true}).click();
  await expect(page.getByText('Ajustar broca e refazer a furação das peças afetadas',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Abrir plano', exact:true}).click();
  await expect(page.getByText('Desgaste da broca',{exact:true})).toBeVisible();
  await page.goto('qualidade/nao-conformidades');
  await page.getByRole('button',{name:'Detalhes da NC NC-SINT-1',exact:true}).click();
  await expect(page.getByText('Desgaste da broca',{exact:true})).toBeVisible();
  if (width === 390) {
    const row = page.locator('.quality-nc-row[data-expanded="true"]');
    await expect(row.getByText('Corte LSM',{exact:true})).toBeInViewport();
    const table = page.locator('.quality-nc-table-wrap');
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await capture('nc-expanded');
  await page.goto('qualidade?tab=catalog');
  await expect(page.getByText('MDF riscado',{exact:true})).toBeVisible();
  await capture('catalog');
  await page.getByRole('button',{name:'Editar defeito MDF riscado',exact:true}).click();
  await expect(page.getByLabel('Nome do Defeito *',{exact:true})).toHaveValue('MDF riscado');
  await capture('catalog-editor');
  await expect(page.getByRole('switch',{name:'Ativo no catálogo'})).toBeChecked();
  // Opening the live preview only reads the sector. No report job, audit-request or delivery may be created.
  await page.route('**/rest/v1/**', async route => {
    const request=route.request(), name=new URL(request.url()).pathname.split('/').pop().replace(/^ws_data_/, '');
    const respond=data=>route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
    if(['report_jobs','ai_requests','ai_audit_events','report_email_logs','report_schedules'].includes(name) && request.method() !== 'GET') { writes.push({name,method:request.method()}); return route.fulfill({status:409,body:'Unexpected report mutation'}); }
    if(name==='production_entries'){
      const chosen = new URL(request.url()).searchParams.get('cell');
      const rows=Array.from({length:12},(_,i)=>({id:`entry-${i}`,lot_code:`LT-SINT-${i+1}`,date:now.toISOString().slice(0,10),cell:cellNames[i%7],shift:'1',produced:[92,85,78,88,76,81,69][i%7],target:100,metric_unit:'pieces',scrap:2,downtime:i%3,operator:'Colaborador sintético'}));
      return respond(rows.filter(row => !chosen || chosen.includes(row.cell)));
    }
    if(name==='production_lots')return respond(Array.from({length:12},(_,i)=>({id:`lot-${i}`,lot_code:`LT-SINT-${i+1}`,current_stage:['cut','cnc','joinery','packaging'][i%4],status:i%3?'in_progress':'blocked',progress_percent:30+i*5,production_orders:{order_code:`PED-${5222+i}`,customer_name:'Cliente sintético'}})));
    if(name==='occurrences')return respond([{id:'occ-sint',date:now.toISOString().slice(0,10),reason:'Ajuste de máquina',downtime:18,cell:'Corte LSM',shift:'1'}]);

    return route.fallback();
  });
  await page.goto('ia-operacional');
  await page.getByRole('main').getByRole('link',{name:'Prévia do relatório operacional',exact:true}).click();
  await expect(page).toHaveURL(/relatorio-operacional$/);
  await expect(page.getByRole('button',{name:'Enviar',exact:true})).toBeDisabled();
  await expect(page.getByText('Prévia · sem registro no histórico',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Prévia do relatório operacional',exact:true})).toBeVisible();
  await expect(page.getByText('Lotes no escopo do relatório',{exact:false})).toBeVisible();
  await expect.poll(() => page.locator('[data-app-scroll]').evaluate(element => element.scrollTop)).toBe(0);
  await expect(page.locator('.ai-operational-cell-bars>div')).toHaveCount(7);
  const referenceDate=page.getByLabel('Data de referência do relatório');
  await expect(referenceDate.locator('..').locator('.records-date-display')).toHaveText(civil(await referenceDate.inputValue()));
  await capture('operational-preview');
  await page.getByRole('button',{name:'Próxima página dos lotes'}).click();
  await expect(page.getByText('LT-SINT-12',{exact:true})).toBeVisible();
  await capture('operational-preview-lots-page-2');
  await page.getByLabel('Período do relatório operacional').selectOption('7');
  await expect(page.getByText('LT-SINT-1',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Solicitar versão para envio'}).click();
  await expect(page.getByRole('form',{ name:'Solicitar relatório operacional'})).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Nova geração a partir da prévia');
  const transferred = new URL(page.url()).searchParams;
  expect(transferred.getAll('cell')).toEqual(cellNames);
  expect(transferred.get('sector')).toBe(LSM);
  const forbidden = new URL(page.url());
  forbidden.searchParams.append('cell','Célula fora do setor sintético');
  await page.goto(forbidden.href);
  await expect(page.getByRole('alert').filter({hasText:'não estão autorizadas no setor atual'})).toBeVisible();
  await expect(page.getByRole('form',{name:'Solicitar relatório operacional'})).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
  await writeFile(`${out}/results-${width}-${theme}.json`,JSON.stringify({width,theme,captures,writes,errors},null,2));
});
