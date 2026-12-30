import { test, expect } from 'playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { pcpFixture, pcpTsv, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block', deviceScaleFactor: process.env.SHOTS_DIR ? 2 : 1 });
test.setTimeout(90_000);
const BATCH = '50000000-0000-4000-8000-000000000001', REWORK = '50000000-0000-4000-8000-000000000002', TRIP = '60000000-0000-4000-8000-000000000001';
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: 'disabled' }); };
const load = (code, extra) => ({ load_code: code, orders: 3, customers: 2, pieces: 186, packed: 186, produced: 0, loaded: 0, ready: 186, area_m2: 65.74, trips: [], ...extra });
const piece = index => ({ code: String(90000001 + index), name: index % 2 ? 'PORTA DE GIRO' : 'LATERAL DIREITA', environment: 'COZINHA', module: 'BALCÃO', material: 'MDF BRANCO TX 15MM',
  length: 720, width: 350, thickness: 15, quantity: 1, packed: true, packed_at: '2026-12-29T14:05:00Z', packed_by: 'Operador Teste', source: 'coleta' });

async function setup(page) {
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'leoflow.net', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  const trip = { id: TRIP, trip: 1, status: 'concluido', completed_at: '2026-12-28T18:40:00Z', completed_by: 'Conferente Teste', loaded: 142, missing: 0, plate: 'ABC1D23', volumes: 28 };
  const state = { calls: [], modes: { [BATCH]: 'obrigatorio', [REWORK]: 'livre' },
    loads: [load('9000101'), load('9000102', { pieces: 540, packed: 212, ready: 212, area_m2: 128.39 }), load('9000103', { pieces: 142, packed: 142, ready: 0, loaded: 142, area_m2: 41.2, trips: [trip] }), load('9000104', { pieces: 96, packed: 0, ready: 0, area_m2: 30.5 })] };
  await page.route('**/rest/v1/rpc/*', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop(), args = route.request().postDataJSON?.() || {};
    const respond = (data, status = 200) => { state.calls.push({ name, args }); return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) }); };
    if (name === 'get_lot_flow_modes_v1') return respond({ total: 2, released: Object.values(state.modes).filter(mode => mode === 'livre').length, rework: 1, lots: [
      { batch_id: REWORK, lot: '90001-AT1', kind: 'assistencia', original_lot: '90001', pieces: 3, completed: 1, progress: 33, closed: false, mode: state.modes[REWORK], default_mode: 'livre', imported_at: '2026-12-29T12:00:00Z' },
      { batch_id: BATCH, lot: '90002', kind: 'normal', pieces: 2800, completed: 1960, progress: 70, closed: false, mode: state.modes[BATCH], default_mode: 'obrigatorio', imported_at: '2026-12-27T12:00:00Z' }] });
    if (name === 'set_lot_flow_mode_v1') { state.modes[args.p_batch_id] = args.p_mode; return respond({ batch_id: args.p_batch_id, mode: args.p_mode }); }
    if (name === 'get_packaging_load_lots_v1') return respond([
      { batch_id: BATCH, lot: '90002', pieces: 964, loads: 4, loads_completed: 1, kind: 'normal', closed: false }, { batch_id: REWORK, lot: '90001-AT1', pieces: 3, loads: 0, loads_completed: 0, kind: 'assistencia', closed: false }]);
    if (name === 'get_packaging_loads_v1') return respond({ batch_id: args.p_batch_id, lot: '90002', can_complete: true, can_reopen: true, loads: state.loads });
    if (name === 'get_packaging_packed_report_v1') {
      const people = ['Operador Teste', 'Operadora Exemplo'], loads = args.p_whole_lot ? state.loads : state.loads.filter(row => row.load_code === args.p_load_code);
      const orders = loads.flatMap((row, position) => [0, 1].map(part => {
        const pieces = part ? row.pieces - Math.ceil(row.pieces / 2) : Math.ceil(row.pieces / 2), packed = part ? row.packed - Math.min(row.packed, Math.ceil(row.pieces / 2)) : Math.min(row.packed, Math.ceil(row.pieces / 2));
        return { load_code: row.load_code, order: String(901001 + position * 2 + part), customer: `Cliente Exemplo ${position * 2 + part + 1}`, pieces, packed, loaded: Math.min(packed, row.loaded), area_m2: packed * 0.252,
          items: Array.from({ length: packed }, (_, index) => ({ ...piece(position * 1000 + part * 500 + index), packed_by: people[(index + part) % 2], packed_at: new Date(Date.UTC(2026, 11, 28 + part, 11, index)).toISOString() })) };
      }));
      const sum = key => orders.reduce((total, row) => total + row[key], 0), missing = sum('pieces') - sum('packed');
      return respond({ batch_id: args.p_batch_id, lot: '90002', load_code: args.p_load_code, whole_lot: args.p_whole_lot, kind: 'normal', original_lot: null, orders,
        totals: { orders: orders.length, customers: orders.length, pieces: sum('pieces'), packed: sum('packed'), loaded: sum('loaded'), loaded_unpacked: 0, area_m2: sum('area_m2') },
        missing_stages: missing ? [{ stage: 'edge', pieces: missing - 40 }, { stage: 'drill', pieces: 40 }] : [] });
    }
    if (name === 'get_packaging_load_report_v1') return respond({ batch_id: args.p_batch_id, lot: '90002', load_code: '9000103', shipment_id: args.p_shipment_id, trip: 1, status: 'concluido', kind: 'normal', completed_at: '2026-12-28T18:40:00Z',
      completed_by: 'Conferente Teste', plate: 'ABC1D23', volumes: 28, previous_trips: 0, totals: { orders: 1, customers: 1, pieces: 142, loaded: 142, missing: 0, area_m2: 41.2, unpacked: 0 },
      orders: [{ order: '901005', customer: 'Cliente Exemplo', pieces: 142, loaded: 142, area_m2: 41.2, items: Array.from({ length: 142 }, (_, index) => piece(index)), missing: [] }] });
    if (name === 'complete_packaging_load_v1') {
      state.loads[0] = load('9000101', { ready: 0, loaded: 186, trips: [{ ...trip, loaded: 186 }] });
      return respond({ batch_id: args.p_batch_id, lot: '90002', load_code: args.p_load_code, shipment_id: TRIP, trip: 1, status: 'concluido', kind: 'normal', completed_at: '2026-12-29T18:40:00Z', completed_by: 'Conferente Teste', plate: args.p_payload.plate,
        previous_trips: 0, totals: { orders: 1, customers: 1, pieces: 186, loaded: 186, missing: 0, area_m2: 65.74, unpacked: 0 },
        orders: [{ order: '901001', customer: 'Cliente Exemplo', pieces: 186, loaded: 186, area_m2: 65.74, items: Array.from({ length: 186 }, (_, index) => piece(index)), missing: [] }] });
    }
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  return state;
}
// O cartão esconde o que passa da borda; a página não acusa. Mede botão por botão.
const buttonsInside = async (card, minHeight = 0) => {
  const box = await card.boundingBox();
  for (const button of await card.getByRole('button').all()) { const inner = await button.boundingBox(); expect(inner.x).toBeGreaterThanOrEqual(box.x); expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width); expect(inner.height).toBeGreaterThanOrEqual(minHeight); }
};
const noOverflow = page => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('Configurações libera um lote com motivo e volta a exigir as etapas', async ({ page }) => {
  const state = await setup(page);
  await page.goto('configuracoes?tab=stage-lock');
  await expect(page.getByRole('tab', { name: 'Trava das etapas' })).toHaveAttribute('aria-selected', 'true');
  const lot = page.getByRole('group', { name: 'Coleta do lote 90002' });
  await expect(lot.getByRole('button', { name: /Etapas obrigatórias/ })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'trava-etapas');
  await lot.getByRole('button', { name: /Sem trava/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Liberar o lote 90002' })).toBeDisabled();
  await dialog.getByRole('textbox').fill('Leitor do Bordo parado');
  await shot(page, 'trava-etapas-confirmacao');
  await dialog.getByRole('button', { name: 'Liberar o lote 90002' }).click();
  await expect(lot.getByRole('button', { name: /Sem trava/ })).toHaveAttribute('aria-pressed', 'true');
  expect(state.calls.find(call => call.name === 'set_lot_flow_mode_v1').args).toEqual({ p_batch_id: BATCH, p_mode: 'livre', p_reason: 'Leitor do Bordo parado' });
  await lot.getByRole('button', { name: /Etapas obrigatórias/ }).click();
  await expect(lot.getByRole('button', { name: /Etapas obrigatórias/ })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, 'trava-etapas-celular');
});

test('Carregamento conclui a carga e baixa o relatório em PDF sozinho', async ({ page }) => {
  const state = await setup(page);
  await page.goto('carregamento');
  await expect(page.getByRole('heading', { name: 'Carregamento', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /90002/ }).click();
  const card = page.getByRole('article', { name: 'Carga 9000101' });
  await expect(card.getByText('Pronta para carregar')).toBeVisible();
  await shot(page, 'carregamento');
  await card.getByRole('button', { name: 'Concluir carregamento' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Placa').fill('ABC1D23');
  await shot(page, 'carregamento-concluir');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Concluir e gerar PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('carregamento-90002-carga-9000101.pdf');
  if (SHOTS) await file.saveAs(`${SHOTS}/carregamento.pdf`);
  expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');
  await expect(card.getByText('Carregamento concluído')).toBeVisible();
  expect(state.calls.filter(call => call.name === 'complete_packaging_load_v1')).toHaveLength(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, 'carregamento-celular');
});

test('Carregamento tira o relatório do que foi embalado, por carga e do lote', async ({ page }) => {
  const state = await setup(page);
  await page.goto('carregamento');
  await page.getByRole('button', { name: /90002/ }).click();
  const report = async (button, name) => {
    const download = page.waitForEvent('download');
    await button.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`${name}.pdf`);
    expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');
    if (SHOTS) await file.saveAs(`${SHOTS}/${name}.pdf`);
  };
  const card = code => page.getByRole('article', { name: `Carga ${code}` }).getByRole('button', { name: 'Relatório de embalagem', exact: true });
  await expect(card('9000101')).toBeEnabled();
  await shot(page, 'embalagem-relatorio');
  await report(card('9000101'), 'embalagem-90002-carga-9000101');
  await report(card('9000102'), 'embalagem-90002-carga-9000102');
  await report(card('9000103'), 'embalagem-90002-carga-9000103');
  await expect(card('9000104')).toBeDisabled();
  await report(page.getByRole('button', { name: 'Relatório de embalagem do lote', exact: true }), 'embalagem-90002');
  expect(state.calls.some(call => call.name === 'complete_packaging_load_v1')).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, 'embalagem-relatorio-celular');
});

test('Carregamento compartilha os dois relatórios sem baixar o arquivo', async ({ page }) => {
  await page.addInitScript(() => {
    window.__shares = []; window.__tap = true;
    // O Playwright renova o toque a cada consulta à página; por isso a validade dele é simulada aqui.
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: window.__tap }) });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: ({ files }) => window.__shareError !== 'unsupported' && ['application/pdf', 'image/jpeg'].includes(files?.[0]?.type) });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files, title }) => {
      if (window.__refusePdf && files[0].type === 'application/pdf') throw new DOMException('Permission denied', 'NotAllowedError');
      if (files[0].type === 'image/jpeg') window.__images = await Promise.all(files.map(file => new Promise(done => { const reader = new FileReader(); reader.onload = () => done({ name: file.name, type: file.type, data: reader.result }); reader.readAsDataURL(file); })));
      window.__shares.push({ name: files[0].name, title, head: (await files[0].text()).slice(0, 5) });
    } });
  });
  await setup(page);
  const downloads = []; page.on('download', item => downloads.push(item.suggestedFilename()));
  await page.goto('carregamento');
  await page.getByRole('button', { name: /90002/ }).click();
  const card = code => page.getByRole('article', { name: `Carga ${code}` });
  await expect(card('9000103').getByRole('button', { name: 'Compartilhar relatório de carregamento' })).toBeVisible();
  await buttonsInside(card('9000101'));
  await shot(page, 'compartilhar');
  await card('9000102').getByRole('button', { name: 'Compartilhar relatório de embalagem' }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
  await card('9000103').getByRole('button', { name: 'Compartilhar relatório de carregamento' }).click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(2);
  expect(await page.evaluate(() => window.__shares)).toEqual([
    { name: 'embalagem-90002-carga-9000102.pdf', title: 'Relatório de embalagem - Carga 9000102', head: '%PDF-' },
    { name: 'carregamento-90002-carga-9000103.pdf', title: 'Relatório de carregamento - Carga 9000103', head: '%PDF-' }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  for (const width of [390, 360]) { await page.setViewportSize({ width, height: 844 }); for (const code of ['9000101', '9000103']) await buttonsInside(card(code), 44); }
  await page.setViewportSize({ width: 390, height: 844 });
  await card('9000103').scrollIntoViewIfNeeded();
  if (SHOTS) await card('9000103').screenshot({ path: `${SHOTS}/compartilhar-celular.png`, animations: 'disabled' });
  if (SHOTS) await card('9000101').screenshot({ path: `${SHOTS}/compartilhar-celular-aberta.png`, animations: 'disabled' });
  await page.evaluate(() => { window.__tap = false; });
  await page.getByRole('button', { name: 'Compartilhar relatório de embalagem do lote' }).click();
  const dialog = page.getByRole('dialog', { name: 'Relatório pronto para enviar' });
  await expect(dialog.getByText('embalagem-90002.pdf')).toBeVisible();
  await noOverflow(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compartilhar-pronto-celular.png`, animations: 'disabled' });
  // O Samsung Internet recusa o PDF mesmo com toque válido; as páginas viram imagens de verdade no navegador.
  await page.evaluate(() => { window.__tap = true; window.__refusePdf = true; Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/146.0.0.0 Mobile Safari/537.36' }); });
  await dialog.getByRole('button', { name: 'Compartilhar' }).click();
  await expect(page.getByRole('dialog', { name: 'O Samsung Internet não envia PDF' }).getByRole('alert')).toContainText('NotAllowedError: Permission denied');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await card('9000101').getByRole('button', { name: 'Compartilhar relatório de embalagem' }).click();
  const refused = page.getByRole('dialog', { name: 'O Samsung Internet não envia PDF' }), send = refused.getByRole('button', { name: /^Enviar em \d+ imagens$/ });
  await expect(send).toBeEnabled({ timeout: 20_000 });
  await expect(refused.getByRole('link', { name: 'Abrir no Chrome' })).toHaveAttribute('href', /^intent:.*\/carregamento\?lote=.*package=com\.android\.chrome;end$/);
  await noOverflow(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compartilhar-samsung-celular.png`, animations: 'disabled' });
  await send.click();
  await expect(refused).toBeHidden();
  const pages = await page.evaluate(() => window.__images);
  expect(pages.length).toBeGreaterThan(1); expect(pages[0].name).toBe('embalagem-90002-carga-9000101-pagina-1.jpg');
  for (const image of pages) { expect(image.type).toBe('image/jpeg'); expect(image.data.length).toBeGreaterThan(40_000); }
  if (SHOTS) for (const [index, image] of pages.entries()) await writeFile(`${SHOTS}/pagina-${index + 1}.jpg`, Buffer.from(image.data.split(',')[1], 'base64'));
  expect(await page.evaluate(() => window.__shares.length)).toBe(3);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => { window.__shareError = 'unsupported'; });
  await card('9000101').getByRole('button', { name: 'Compartilhar relatório de embalagem' }).click();
  const fallback = page.getByRole('dialog', { name: 'Este navegador não envia arquivos' });
  await expect(fallback.getByRole('button', { name: 'Baixar PDF' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/compartilhar-sem-suporte.png`, animations: 'disabled' });
  expect(downloads).toEqual([]);
});

test('PCP carrega como assistência o arquivo de um lote já encerrado, com o mesmo código', async ({ page }) => {
  const state = await setup(page);
  await page.route('**/rest/v1/rpc/prepare_pcp_rework_v1', async route => {
    const args = route.request().postDataJSON(); state.calls.push({ name: 'prepare_pcp_rework_v1', args });
    await route.fulfill({ json: { suffix: 'AT1', number: 1, known: args.p_codes.length, in_production: 0, open: [], original_lots: [{ lot: args.p_lot, closed: true, pieces: args.p_codes.length }] } });
  });
  await page.goto('pcp');
  await page.getByRole('button', { name: 'Assistência técnica', exact: true }).click();
  await page.getByPlaceholder('Ex.: porta riscada na entrega').fill('Portas recusadas pelo cliente');
  await page.locator('input[type=file][accept^=".xlsx"]').setInputFiles({ name: 'Plano_DEMO_1.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from(pcpTsv(3)) });
  const order = page.getByRole('region', { name: /Assistência técnica do lote/ });
  await expect(order).toContainText('-AT1');
  await expect(order).toContainText('Encerrado');
  const { args } = state.calls.find(call => call.name === 'prepare_pcp_rework_v1');
  expect(args.p_kind).toBe('assistencia');
  expect(args.p_codes.length).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /Importar 1 Arquivo/ })).toBeEnabled();
  await shot(page, 'pcp-assistencia');
  if (SHOTS) { await order.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/pcp-assistencia-ordem.png` }); }
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await shot(page, 'pcp-assistencia-celular');
});
