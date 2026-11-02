import { test, expect } from 'playwright/test';
import { batchManifest } from '../admin-completion-metrics/partition-fixtures.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { localNetworkFence } from './page-interactivity-fixture';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
import { newDailyReport, REPORT_SHIFTS } from '../../supabase/functions/_shared/productionReports/manualDailyReport.js';
const DATE = '2026-10-31';
const phase = process.env.DESIGN_CAPTURE_PHASE || 'after';
const output = `docs/design-block2/reports/${phase}`;
const names = ['Corte', 'Bordo', 'Furação', 'Usinagem', 'Marcenaria', 'Separação', 'Embalagem'];
const cells = names.map((name, i) => ({ id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name, active: true, hours: 8 }));
const entries = Array.from({ length: 15 }, (_, day) => cells.map((cell, i) => ({
  id: `entry-${day}-${i}`, date: `2026-10-${String(31 - day).padStart(2, '0')}`,
  created_at: '2026-10-31T08:00:00Z', cell: cell.name, shift: '1º Turno', hour: `${8 + i}:00`,
  produced: 80 + i * 17, pieces_quantity: 80 + i * 17, target: 150, capacity: 180,
  metric_unit: 'pieces', scrap: i, downtime: 5 + i, source: 'collector', entry_mode: 'scan', approval_status: 'valid',
}))).flat();
const json = (route, body) => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(body) ? `0-${Math.max(0, body.length - 1)}/${body.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(body) });

async function setup(page, baseURL) {
  await page.clock.setFixedTime(new Date(`${DATE}T12:00:00Z`));
  const fence = await localNetworkFence(page, baseURL);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css',body:''}));
  const state = await pcpFixture(page);
  state.allowed = state.allowed.map(sector => sector.id === LSM ? { ...sector, cells } : sector);
  const writes = [], savedState = { report: newDailyReport(DATE, cells), revision: 2 };
  const quantities = [[320,280,310],[450,390,410],[1200,980,1050],[800,760,720],[620,540,610],[980,1020,950]];
  savedState.report.rows = [...cells.slice(0,6).map((cell,index) => ({ key:'custom-fixture-'+index, label:cell.name, section:cell.name, cell_id:cell.id, machine_id:null, unit:index===0?'sheets':index===1?'meters':'pieces', kind:'production', values:Object.fromEntries(REPORT_SHIFTS.map((shift,i)=>[shift,String(quantities[index][i])])), total:'' })), ...savedState.report.rows.filter(row=>row.section==='Embalagem').map((row,index)=>({...row,values:Object.fromEntries(REPORT_SHIFTS.map((shift,i)=>[shift,String([[920,880,950],[310,290,320],[120,110,130]][index][i])])),total:String([2750,920,360][index])}))];
  savedState.report.supervisors = Object.fromEntries(REPORT_SHIFTS.map(shift=>[shift,'Responsável sintético']));
  savedState.report.atrLots = 'L001 | Cozinha Premium | Corte | 07:10 | 11:30 | Em produção\nL002 | Dormitório Plus | Bordo | 08:20 | 14:10 | Em produção\nL003 | Linha Evidência | Usinagem | 13:00 | | Programado';
  savedState.report.absences = [{id:'absence-1',employee_id:'synthetic-03',name:'Colaborador sintético 03',cell_name:'Usinagem',shift:'1º Turno',type:'falta',reason:'Atestado informado',started_on:DATE},{id:'absence-2',employee_id:'synthetic-07',name:'Colaborador sintético 07',cell_name:'Marcenaria',shift:'2º Turno',type:'parcial',hours:'2',reason:'Transporte informado',started_on:DATE}];
  savedState.report.notes = 'Relatório sintético para revisão visual. As quantidades mantêm suas unidades de origem.';
  const chartBase64 = await page.evaluate(() => {
    const canvas=document.createElement('canvas');canvas.width=480;canvas.height=160;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,480,160);
    const values=[460,310,210,400,190,90,150];const labels=['Corte','Bordo','Furação','Usinagem','Marcenaria','Separação','Embalagem'];
    values.forEach((value,index)=>{const x=12+index*66;const height=value/4.8;const gradient=ctx.createLinearGradient(0,0,0,140);gradient.addColorStop(0,'#a66cff');gradient.addColorStop(1,'#228cff');ctx.fillStyle=gradient;ctx.fillRect(x,135-height,43,height);ctx.fillStyle='#283446';ctx.textAlign='center';ctx.font='bold 12px Arial';ctx.fillText(String(value),x+21,126-height);ctx.font='10px Arial';ctx.fillText(labels[index],x+21,151);});
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route('**/functions/v1/telegram-reports', async route => {
    const body = route.request().postDataJSON();
    if (body.action !== 'history') { writes.push({ name: 'telegram-reports', action: body.action }); return json(route, { success: false }); }
    const produced = [[180,160,120],[120,110,80],[90,70,50],[160,140,100],[80,70,40],[40,30,20],[60,50,40]], targets=[600,400,320,500,280,150,200];
    const byCell = cells.map((cell, i) => {const realized=produced[i].reduce((a,b)=>a+b,0);return { id: cell.id, cell: cell.name, metric_unit: 'pieces', unitLabel: 'peças', target: targets[i], capacity: targets[i], realized, entries: 3, comparable: true, efficiencyTarget: realized/targets[i]*100, differenceTarget: realized-targets[i], downtime: [8,4,3,2,1,0,0][i] };});
    const realized = byCell.reduce((sum,row)=>sum+row.realized,0), target=byCell.reduce((sum,row)=>sum+row.target,0);
    const totals = { metric_unit:'pieces',unitLabel:'peças',realized,target,entries:21,comparable:true,efficiencyTarget:realized/target*100,downtime:18 };
    return json(route, { success:true, run:{ id:'synthetic-saved',report_snapshot:{reportId:'synthetic-saved',revision:1,productiveDate:DATE,generatedAt:`${DATE}T19:42:00Z`,timezone:'America/Sao_Paulo',sector:{id:LSM,name:'LSM'},filters:{cells:[],shifts:REPORT_SHIFTS},period:{from:DATE,to:DATE},coverage:{complete:true},charts:[{pngBase64:chartBase64,width:480,height:160,alt:'Produção sintética por célula preservada no envio'}],summary:{total:{downtime:18},totalsByUnit:[totals],byCell,byCellShift:byCell.flatMap((row,index)=>REPORT_SHIFTS.map((shift,i)=>({...row,id:row.id+'-'+i,shift,target:targets[index]/3,realized:produced[index][i],efficiencyTarget:produced[index][i]/(targets[index]/3)*100,downtime:i===0?row.downtime:0}))),byShift:REPORT_SHIFTS.map((shift,i)=>({...totals,id:shift,shift,target:target/3,realized:produced.reduce((sum,row)=>sum+row[i],0),efficiencyTarget:produced.reduce((sum,row)=>sum+row[i],0)/(target/3)*100})),shifts:REPORT_SHIFTS,matrixByCell:byCell.map((row,index)=>({...row,total:row,shifts:Object.fromEntries(REPORT_SHIFTS.map((shift,i)=>[shift,{realized:produced[index][i]}]))}))}}},deliveries:[{id:'synthetic-delivery',status:'sent',sent_at:`${DATE}T19:43:00Z`,destination_snapshot:{name:'Grupo de teste sintético'},telegram_parts:[{index:0,kind:'message',text:`Resumo Diário — 31/10/2026 (v1)\nProdução: ${realized.toLocaleString('pt-BR')} peças\nParadas: 18 min\nDados sintéticos para conferência visual.`,state:'sent',messageId:101},{index:1,kind:'photo',chartIndex:0,state:'sent',messageId:102}]}] });
  });
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const name = url.pathname.split('/').pop();
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    if (name === 'cells') return json(route, cells);
    if (name === 'production_entries') {
      if (url.searchParams.get('select') === 'date') return json(route, [{ date: DATE }]);
      const constraints = url.searchParams.getAll('date');
      const filtered = entries.filter(row => constraints.every(value => value.startsWith('gte.') ? row.date >= value.slice(4) : value.startsWith('lte.') ? row.date <= value.slice(4) : value.startsWith('eq.') ? row.date === value.slice(3) : true));
      return json(route, filtered);
    }
    if (name === 'production_daily_goals') return json(route, cells.flatMap((cell, i) => REPORT_SHIFTS.map((shift,j) => ({ id:`goal-${i}-${j}`,cell_name:cell.name,metric_unit:i===0?'sheets':i===1?'meters':'pieces',target:[1000,1400,3000,2500,2000,3200,3000][i]/3,capacity:1500,shift,date:'2026-01-01' }))));
    if (name === 'workday_calendar') return json(route, [{date:DATE,is_workday:true}]);
    if (name === 'manual_daily_report_v1') {
      if (args.p_body) { writes.push({ name, args }); savedState.report=args.p_body;savedState.revision+=1; }
      return json(route, { sector_id: LSM, date: args.p_date, report: savedState.report, revision: savedState.revision, can_write: true, cells, machines: [], people: [{ employee_id: 'synthetic-person', name: 'Pessoa sintética', cell_name: 'Embalagem', shift: '1º Turno' }], leaves: [], supervisors: [{ name: 'Responsável sintético' }], preferences: {} });
    }
    if (name === 'production_lots') return json(route, [{ id: 'synthetic-lot-1', lot_code: 'LOTE-SINTÉTICO-001', current_stage: 'Usinagem', status: 'in_progress', progress_percent: 68, production_orders: { order_code: 'PED-SINTÉTICO-001', customer_name: 'Cliente sintético' } }]);
    if (['quality_nonconformities', 'quality_actions', 'occurrences', 'report_recipients', 'work_calendars'].includes(name)) return json(route, []);
    if (name === 'report_jobs' && request.method() !== 'GET') return json(route, { id: 'synthetic-report', ...args });
    if (['ai_requests', 'ai_audit_logs', 'ai_system_logs', 'system_audit_logs'].includes(name) && request.method() !== 'GET') return json(route, { id: 'synthetic-audit' });
    if (name === 'get_dashboard_external_completion_manifest_v2') return json(route, batchManifest({ from: args.p_from, to: args.p_to, sectorId: LSM, batchIds: [] }));
    if (name === 'get_dashboard_external_completion_metrics_v1') return json(route, { version: 1, entries: [], cutting: [], coverage: {}, warnings: [] });
    if (name === 'get_mes_dashboard_summary_v1') return json(route, { complete: true, groups: [] });
    if (name === 'get_production_refresh_revision_v1') return json(route, { version: 1, sector_id: LSM, enabled: false, tables: {} });
    if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Design fixture is read only.' }) });
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return { writes, savedState, ...fence };
}


for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]) test(`block2 reports ${phase} ${width} ${theme}`, async ({ page, baseURL }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const { writes, savedState, blocked } = await setup(page, baseURL);
  let statusHitProof = null;
  await mkdir(output, { recursive: true });
  await page.goto(phase === 'before' ? `resumo-diario?date=${DATE}&manual=1` : `relatorio-producao-manual?date=${DATE}`);
  await expect(page.getByLabel('Supervisor do relatório manual', { exact: true })).toBeVisible();
  await page.getByLabel('Supervisor do relatório manual', { exact: true }).fill('Responsável sintético');
  await page.getByLabel('Peças embaladas · 1º Turno', { exact: true }).fill('120');
  await page.getByRole('heading', { name: 'Relatório de produção manual', exact: true }).scrollIntoViewIfNeeded();
  await page.getByLabel('Supervisor do relatório manual', {exact:true}).blur();
  await page.screenshot({ path: `${output}/manual-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (width === 390) {
    for (const [name, selector] of [['manual-packaging','.manual-packaging-panel'],['manual-absence','.manual-absence-card'],['manual-footer','.manual-editor-footer']]) {
      const target = phase === 'before' && name === 'manual-absence' ? page.getByRole('heading',{name:/Absenteísmo/}).locator('..') : page.locator(selector);
      await target.scrollIntoViewIfNeeded();
      await page.screenshot({path:`${output}/${name}-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
    }
  }
  if (phase === 'after') {
    if (width === 390) {
      const status = page.locator('.manual-save-state');
      const toolsSummary = page.getByText('Importação, responsáveis e orientações', { exact: true });
      await toolsSummary.scrollIntoViewIfNeeded();
      await expect(status).toBeInViewport();
      await expect(toolsSummary).toBeInViewport();
      const statusBounds = await status.boundingBox();
      const summaryBounds = await toolsSummary.boundingBox();
      expect(statusBounds.y + statusBounds.height).toBeLessThanOrEqual(summaryBounds.y);
      const hitIsSummary = await toolsSummary.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const target = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        return target === element || element.contains(target);
      });
      expect(hitIsSummary).toBe(true);
      await page.screenshot({ path: `${output}/manual-status-summary-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
      await toolsSummary.click();
      await expect(page.getByRole('button', { name: 'Importar imagem ou mensagem', exact: true })).toBeVisible();
      await toolsSummary.click();
      statusHitProof = { statusBounds, summaryBounds, hitIsSummary, normalClickOpenedTools: true };
    }
    const card=await page.locator('.manual-production-table').boundingBox();
    expect(card.x+card.width).toBeLessThanOrEqual(width+1);
    expect(card.x).toBeGreaterThanOrEqual(0);
    await page.getByRole('button',{name:'Editar ausência de Colaborador sintético 03',exact:true}).click();
    await expect(page.getByLabel('Justificativa de Colaborador sintético 03',{exact:true})).toBeVisible();
    await page.getByText('Editar vínculos, justificativas e afastamentos',{exact:true}).click();
    await page.getByText('Adicionar ausência',{exact:true}).click();
    await expect(page.getByLabel('Buscar colaborador para absenteísmo',{exact:true})).toBeVisible();
    await page.getByRole('checkbox',{name:'Pessoa sintética',exact:true}).check();
    await expect(page.getByRole('button',{name:'Adicionar selecionados (1)',exact:true})).toBeEnabled();
    await page.getByRole('checkbox',{name:'Pessoa sintética',exact:true}).uncheck();
    await page.getByText('Adicionar ausência',{exact:true}).click();
    await expect(page.getByRole('table',{name:'Ausências registradas no relatório'}).getByRole('row')).toHaveCount(3);
    expect(writes).toHaveLength(0);
    await page.getByRole('button',{name:'Salvar / atualizar relatório',exact:true}).click();
    await expect.poll(()=>writes.length).toBe(1);
    expect(savedState.report.rows.find(row=>row.key==='emb')).toMatchObject({unit:'pieces',total:'1950',values:{'1º Turno':'120','2º Turno':'880','3º Turno':'950'}});
    expect(savedState.report.absences).toHaveLength(2);
    await page.getByRole('button',{name:'Gerar relatório',exact:true}).click();
    await expect(page.getByRole('region',{name:'Prévia do relatório manual',exact:true})).toBeVisible();
    await page.screenshot({path:`${output}/manual-preview-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
  }
  await page.goto(`resumo-diario?report=synthetic-saved&sector=${LSM}`);
  await expect(page.getByRole('heading', { name: /Resumo Diário/ }).first()).toBeVisible();
  await page.screenshot({ path: `${output}/saved-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (phase === 'after') {
    await expect(page.locator('.saved-support-details')).toHaveCount(1);
    await expect(page.locator('[data-kpi="Produção total"]')).toHaveText('1.810');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect(page.locator('[data-kpi="Produção total"]')).toHaveText('1.810');
    if (width === 390) {
      await page.locator('.saved-telegram').scrollIntoViewIfNeeded();
      await page.screenshot({path:`${output}/saved-telegram-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
    }
    for (const [name, extension] of [['Exportar relatório (PDF)', 'pdf'],['Exportar dados (XLSX)', 'xlsx']]) {
      const download=page.waitForEvent('download');
      await page.getByRole('button',{name,exact:true}).click();
      const artifact=await download;expect(artifact.suggestedFilename()).toMatch(new RegExp('[.]'+extension+'$'));
      if (width===1440 && theme==='light') await artifact.saveAs(`${output}/saved-report.${extension}`);
    }
    expect(writes.map(write=>write.name)).toEqual(['manual_daily_report_v1']);
    await page.getByRole('link',{name:'Ver dados atualizados deste período',exact:true}).click();
    await expect(page).not.toHaveURL(/report=synthetic-saved/);
    await expect(page.getByRole('heading',{name:'Resumo Diário',exact:true})).toBeVisible();
  } else expect(writes).toEqual([]);
  expect(blocked).toEqual([]); expect(errors).toEqual([]);
  await writeFile(`${output}/results-${width}-${theme}.json`, JSON.stringify({phase,width,theme,errors,business_writes:writes.map(write=>write.name),remote_requests:blocked,status_hit_proof:statusHitProof},null,2));
});
