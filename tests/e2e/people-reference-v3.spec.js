import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
test.use({ video: 'off' });

const cell = { id: '10000000-0000-4000-8000-000000000001', name: 'Corte LSM', active: true };
const people = { sector_id: LSM, complete: true, permissions: { manage_hr_records: true, manage_schedules: true, manage_configuration: true }, config: { revision: 1, pilot_enabled: false }, ...Object.fromEntries(['employees','employments','employers','calendars','allocations','schedules','skills','employee_skills','vacation_periods','vacations','absences','capacity_models','scenarios'].map(key => [key, []])) };
people.employers = [{ id: 'employer-1', name: 'Empregador de teste', establishment_name: 'Unidade Matriz', corporate_registration: '00.000.000/0001-00', timezone: 'America/Sao_Paulo', validated: true }];
people.calendars = [{ id: 'calendar-1', name: 'Produção Turno 1', timezone: 'America/Sao_Paulo', validation_status: 'validated', days: [{ date: '2026-11-02', is_workday: true }] }];
people.skills = [{ id: 'skill-1', name: 'Metrologia básica', critical: true }];
const operators = Array.from({ length: 9 }, (_, i) => ({ id: `operator-${i}`, name: `Colaborador de teste ${i+1}`, login_name: `colaborador.${i+1}`, corporate_id: `50010${i}`, active: i < 7, primary_cell: cell, primary_cell_id: cell.id, cell_assignments: [{ cell_id: cell.id, active: true }], machine_assignments: [], shift: `${i%3+1}º Turno`, shift_start_time: i%3 === 2 ? '22:00:00' : '06:00:00', shift_end_time: i%3 === 2 ? '06:00:00' : '14:00:00' }));
for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`people reference v3 ${width} ${theme}`, async ({ page }, testInfo) => {
  test.setTimeout(100000);
  const errors=[]; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  await page.route('**/*', route => ['127.0.0.1','localhost','uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await page.route('**/rest/v1/**', async route => {
    const req=route.request(), name=new URL(req.url()).pathname.split('/').pop().replace(/^ws_data_/, '');
    const respond = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data), headers: { 'content-range': `0-${Array.isArray(data) ? data.length-1 : 0}/${Array.isArray(data) ? data.length : 1}`, 'access-control-expose-headers': 'content-range' } });
    if(name==='operators') return respond(operators);
    if(name==='get_hr_workspace_v1') return respond(people);
    if(name==='system_settings') return respond({ id:'session', default_timeout_minutes:30, warning_seconds:60, role_timeouts:{},cell_timeouts:{},sectors:[],version:1 });
    if(name==='hr_command_v1'||name.startsWith('admin_upsert')||['PATCH','DELETE'].includes(req.method())) throw new Error('This visual fixture may not write business records.');
    return route.fallback();
  });
  const out='/tmp/leoflow-people-visual'; await mkdir(out,{recursive:true});
  const capture = async name => { await page.screenshot({ path:`${out}/${name}-${width}-${theme}.png`,fullPage:true,animations:'disabled' }); expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1); };
  await capture('sectors');
  await choosePcpSector(page,LSM);
  await page.goto('operadores');
  await expect(page.getByRole('heading',{name:'Gestão de Operadores',exact:true})).toBeVisible();
  await expect(page.getByText('Colaborador de teste 1',{exact:true})).toBeVisible();
  await capture('operators');
  await expect(page.getByRole('table',{name:'Lista de operadores'}).locator('tbody tr')).toHaveCount(8);
  const dir='test-results/reference-fidelity', filename=`admin-operadores-${width}-${theme}.png`;
  await mkdir(dir,{recursive:true});await page.screenshot({path:`${dir}/${filename}`,fullPage:true,animations:'disabled'});
  await testInfo.attach(filename,{path:`${dir}/${filename}`,contentType:'image/png'});
  if(width>=1200){
    const cards=await page.locator('.lf4-op-metric').evaluateAll(els=>els.map(el=>({y:el.getBoundingClientRect().y,icon:el.querySelector('svg').getBoundingClientRect().x,value:el.querySelector('strong').getBoundingClientRect().x})));
    expect(cards).toHaveLength(4);expect(cards.every(c=>Math.abs(c.y-cards[0].y)<2&&c.icon<c.value)).toBe(true);
  }
  await page.getByLabel('Buscar operadores',{exact:true}).fill('500103');
  await expect(page.getByText('Colaborador de teste 4',{exact:true})).toBeVisible();
  await expect(page.getByText('Colaborador de teste 1',{exact:true})).toHaveCount(0);
  await page.goto('configuracoes');
  await page.getByRole('tab',{name:'Pessoas e capacidade',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Referências de pessoas',exact:true})).toBeVisible();
  await expect(page.getByText('Empregador de teste',{exact:true}).filter({ visible: true })).toBeVisible();
  await capture('people-references');
  await page.getByLabel('Buscar referências', { exact: true }).fill('metrologia');
  await expect(page.getByText('Metrologia básica',{exact:true}).filter({ visible: true })).toBeVisible();
  expect(errors).toEqual([]);
});
