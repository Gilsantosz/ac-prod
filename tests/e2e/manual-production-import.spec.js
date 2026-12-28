import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
test.setTimeout(90000);
const date = '2026-10-21';
async function setup(page) {
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'leoflow.net', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page); await choosePcpSector(page, LSM);
  const state = { report: null, revision: 0, saves: [], reports: {}, revisions: {} };
  await page.route('**/rest/v1/rpc/manual_daily_report_v1', route => {
    const args = route.request().postDataJSON();
    if (args.p_body) { state.report = args.p_body; state.revision += 1; state.saves.push(args.p_body); state.reports[args.p_date] = args.p_body; state.revisions[args.p_date] = (state.revisions[args.p_date] || 0) + 1; }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sector_id: LSM, date: args.p_date, report: state.reports[args.p_date] || null, revision: state.revisions[args.p_date] || 0,
      can_write: true, cells: [{ id: 'emb', name: 'Embalagem' }], machines: [], people: [], leaves: [], preferences: {} }) });
  });
  await page.goto(`resumo-diario?date=${date}&manual=1`);
  await page.getByText('Importação, responsáveis e orientações', {exact:true}).click();
  await page.getByRole('button', { name: 'Importar imagem ou mensagem' }).click();
  return state;
}
for (const width of [1440, 390]) {
  test(`mensagem revisada preenche e salva os dois turnos em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await setup(page);
    await page.getByLabel('Mensagem de produção para importar').fill(`Data: 21/10/2026\nTurno: 1º\nSupervisor: Jader\nTurno: 2º\nSupervisor: Gil\nPeças embaladas\n1º Turno: 2.279 peças\n2º Turno: 1.089 peças\nTotal: 3.368 peças`);
    await page.getByRole('button', { name: 'Analisar mensagem', exact: true }).click();
    await expect(page.getByLabel('Quantidade reconhecida 1')).toHaveValue('2279');
    await expect(page.getByLabel('Quantidade reconhecida 2')).toHaveValue('1089');
    expect(state.saves).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.getByRole('button', { name: 'Preencher relatório com 2 quantidade(s)', exact: true }).click();
    expect(state.saves).toHaveLength(0);
    await page.getByRole('button', {name:'Salvar / atualizar relatório',exact:true}).click();
    await expect(page.getByLabel('Peças embaladas · Total', { exact: true })).toHaveValue('3368');
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.report.rows.find(row => row.key === 'emb')).toMatchObject({ total: '3368', values: { '1º Turno': '2279', '2º Turno': '1089' } });
    expect(state.report.supervisors).toMatchObject({ '1º Turno': 'Jader', '2º Turno': 'Gil' });
    await page.reload();
    await expect(page.getByLabel('Peças embaladas · Total', { exact: true })).toHaveValue('3368');
  });
}
test('reimportar substitui a seleção e preserva o primeiro turno sem gravação antes de Salvar', async ({ page }) => {
  const state = await setup(page);
  const text = page.getByLabel('Mensagem de produção para importar');
  const apply = async (value,count) => {
    await text.fill(value);
    await page.getByRole('button', { name: 'Analisar mensagem', exact: true }).click();
    await page.getByRole('button', { name: `Preencher relatório com ${count} quantidade(s)`, exact: true }).click();
  };
  await apply('Data: 21/10/2026 | Turno: 1º\nSupervisor: Jader\nPeças embaladas: 1.747 peças',1);
  expect(state.saves).toHaveLength(0);
  await page.getByRole('button',{name:'Salvar / atualizar relatório',exact:true}).click();
  await expect.poll(()=>state.saves.length).toBe(1);
  const second = 'Data: 21/10/2026\nTurno: 2º\nSupervisor: Ricardo\nPeças embaladas: 500 peças';
  await apply(second,1);
  await expect(page.getByLabel('Peças embaladas · Total',{exact:true})).toHaveValue('2247');
  expect(state.saves).toHaveLength(1);
  await page.getByRole('button',{name:'Salvar / atualizar relatório',exact:true}).click();
  await expect.poll(()=>state.saves.length).toBe(2);
  expect(state.report.rows.find(row => row.key === 'emb')).toMatchObject({ total: '2247', values: { '1º Turno': '1747', '2º Turno': '500' } });
  expect(state.report.supervisors['1º Turno']).toBe('Jader');
  await apply(second,1);
  expect(state.saves).toHaveLength(2);
  await expect(page.getByLabel('Peças embaladas · Total',{exact:true})).toHaveValue('2247');
});
test('imagem real passa pelo OCR local, permite revisão e grava somente em Salvar', async ({ page, context }) => {
  const drawing = await context.newPage();
  await drawing.setViewportSize({ width: 1000, height: 650 });
  await drawing.setContent('<main style="background:white;color:black;padding:40px;font:32px/1.7 Arial;white-space:pre">RELATORIO DE PRODUCAO\nData: 21/10/2026 | Turno: 2\nSupervisor: Gil\nPecas embaladas: 150 pecas\nCapas fechadas: 15 un</main>');
  const image = await drawing.locator('main').screenshot(); await drawing.close();
  const state = await setup(page);
  await page.getByLabel('Imagem da produção manual', { exact: true }).setInputFiles({ name: 'producao.png', mimeType: 'image/png', buffer: image });
  await expect(page.getByLabel('Quantidade reconhecida 1')).toHaveValue('150',{timeout:65000});
  expect(state.saves).toHaveLength(0);
  await page.getByRole('button',{name:'Preencher relatório com 2 quantidade(s)',exact:true}).click();
  expect(state.saves).toHaveLength(0);
  await page.getByRole('button',{name:'Salvar / atualizar relatório',exact:true}).click();
  await expect.poll(() => state.saves.length).toBe(1);
  expect(state.report.date).toBe('2026-10-21');
  expect(state.report.rows.find(row => row.key === 'emb_capas')).toMatchObject({ total: '15', values: { '2º Turno': '15' }, unit: 'volumes' });
  await expect(page.getByLabel('Data do relatório manual', { exact: true })).toHaveValue('2026-10-21');
  expect(state.report.rows.find(row => row.key === 'emb')).toMatchObject({ total: '150', values: { '2º Turno': '150' } });
});
