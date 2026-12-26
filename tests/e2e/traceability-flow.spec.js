import { sectorFixture } from './sector-fixture';
import { expect, test } from 'playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';

const userId = '00000000-0000-4000-8000-000000000001';
const now = new Date().toISOString();
const lot = {
  id: 'lot-test-001',
  lot_code: 'LSM-TEST-001',
  status: 'in_progress',
  current_status: 'Em produção',
  progress_percent: 20,
  order_number: 'OP-TEST-001',
  customer_name: 'Cliente Teste',
};
const item = {
  id: 'item-001',
  item_code: 'P001',
  product_name: 'Porta Pivotante Teste',
  status: 'in_progress',
  current_step: 'Corte',
};
const routeStep = { id: 'route-cut', step_name: 'Corte', cell_name: 'Corte', step_order: 1 };
const qualityDefect = {
  id: '60000000-0000-4000-8000-000000000001',
  code: 'DEF-E2E-001',
  name: 'Avaria superficial de teste',
  six_m_category: 'Material',
  default_severity: 'high',
  active: true,
  display_order: 1,
};
const trackingStages = [
  { stage_code: 'cut', stage_label: 'Corte', stage_order: 1, required_pieces: 30, completed_pieces: 12, remaining_pieces: 18, progress_percent: 40, estimated_remaining_minutes: 36 },
  { stage_code: 'edge', stage_label: 'Borda', stage_order: 2, required_pieces: 30, completed_pieces: 2, remaining_pieces: 28, progress_percent: 6.67, estimated_remaining_minutes: 84 },
  { stage_code: 'cnc', stage_label: 'Usinagem', stage_order: 3, required_pieces: 10, completed_pieces: 0, remaining_pieces: 10, progress_percent: 0, estimated_remaining_minutes: 50 },
  { stage_code: 'joinery', stage_label: 'Marcenaria', stage_order: 4, required_pieces: 2, completed_pieces: 0, remaining_pieces: 2, progress_percent: 0, estimated_remaining_minutes: 40 },
];
const generalLotTracking = {
  generated_at: now,
  model_window_days: 90,
  prediction_target: 'ready_for_separation',
  stage_models: trackingStages.map((stage, index) => ({
    stage_code: stage.stage_code,
    stage_label: stage.stage_label,
    stage_order: stage.stage_order,
    sample_count: index === 0 ? 211 : 1,
    observed_days: index === 0 ? 1 : 0,
    minutes_per_piece: [2.06, 3, 5, 20][index],
    p80_minutes_per_piece: [2.06, 3.75, 6.25, 25][index],
    confidence: index === 0 ? 'medium' : 'low',
    model_source: index === 0 ? 'learned' : 'baseline',
  })),
  general_lots: [{
    batch_id: 'batch-15587',
    general_lot_code: '15587',
    file_name: '15587-teste.xlsx',
    status: 'processed',
    total_pieces: 60,
    ready_for_separation_pieces: 0,
    total_operations: 144,
    completed_operations: 26,
    progress_percent: 18.06,
    client_lots_count: 2,
    customers_count: 1,
    blocked_pieces: 0,
    rework_pieces: 0,
    replacement_pieces: 0,
    integrity_percent: 100,
    stages: trackingStages,
    bottleneck_stage: 'Borda',
    estimated_remaining_minutes: 210,
    predicted_ready_at: '2026-06-19T14:30:00.000Z',
    forecast_confidence: 'low',
    forecast_status: 'on_track',
    client_lots: [],
  }],
};

function trackingPayload(includeClientLots) {
  if (!includeClientLots) return generalLotTracking;
  const clientLots = ['143332', '143403'].map((lotCode, index) => ({
    lot_id: `client-lot-${index + 1}`,
    lot_code: lotCode,
    customer_name: 'MARINA MARIA PASETTI DE SOUZA CATANZARO',
    status: 'in_progress',
    current_stage: 'cut',
    total_pieces: 30,
    ready_for_separation_pieces: 0,
    total_operations: 72,
    completed_operations: 13,
    progress_percent: 18.06,
    blocked_pieces: 0,
    rework_pieces: 0,
    replacement_pieces: 0,
    integrity_percent: 100,
    stages: trackingStages,
    bottleneck_stage: 'Borda',
    estimated_remaining_minutes: 105,
    predicted_ready_at: '2026-06-19T12:45:00.000Z',
    forecast_confidence: 'low',
    forecast_status: 'on_track',
    ready_for_separation: false,
  }));
  return {
    ...generalLotTracking,
    general_lots: [{ ...generalLotTracking.general_lots[0], client_lots: clientLots }],
  };
}

const MIME_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

async function serveStaticBuild(page) {
  if (!process.env.PLAYWRIGHT_STATIC_DIST) return;
  const dist = path.resolve(process.cwd(), 'dist');
  // O build promove assets HTTP para HTTPS por CSP; ambos ficam locais.
  await page.route(/^https?:\/\/app[.]test\//, async (route) => {
    const url = new URL(route.request().url());
    let relativePath = decodeURIComponent(url.pathname).replace(/^\/ac-prod\/?/, '');
    if (!relativePath || !path.extname(relativePath)) relativePath = 'index.html';
    const filePath = path.resolve(dist, relativePath);
    if (filePath !== dist && !filePath.startsWith(`${dist}${path.sep}`)) {
      return route.fulfill({ status: 403, body: 'Forbidden' });
    }
    try {
      const body = await fs.readFile(filePath);
      return route.fulfill({
        status: 200,
        contentType: MIME_TYPES[path.extname(filePath)] || 'application/octet-stream',
        body,
      });
    } catch {
      return route.fulfill({ status: 404, body: 'Not found' });
    }
  });
}

function jwt() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: userId,
    email: 'operador.teste@leo.com.br',
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    user_metadata: { name: 'Operador Teste', role: 'operator', cell: 'Corte' },
  })}.test-signature`;
}

async function mockSupabase(page) {
  const state = { readings: [], processCount: 0, entries: [], occurrenceCreated: false, rejectionPayloads: [] };
  const user = {
    id: userId,
    email: 'operador.teste@leo.com.br',
    aud: 'authenticated',
    role: 'authenticated',
    user_metadata: { name: 'Operador Teste', role: 'operator', cell: 'Corte' },
    app_metadata: { provider: 'email' },
    created_at: now,
  };
  const profile = {
    id: userId,
    email: user.email,
    name: 'Operador Teste',
    role: 'operator',
    cell: 'Corte',
    permissions: {
      view_dashboards: true,
      register_production: true,
      manage_occurrences: true,
      view_reports: true,
      view_traceability: true,
      view_replacements: true,
      manage_replacements: true,
    },
  };

  await page.route('**://*.supabase.co/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = { 'content-type': 'application/json', 'content-range': '0-0/1' };
    const fulfill = (body, status = 200) => route.fulfill({ status, headers, body: body == null ? '' : JSON.stringify(body) });

    const workspace = sectorFixture(path, {id:'cell-cut',name:'Corte'});
    if (workspace !== undefined) return fulfill(workspace);

    if (path.endsWith('/auth/v1/token')) {
      return fulfill({
        access_token: jwt(),
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'refresh-token-test',
        user,
      });
    }
    if (path.endsWith('/auth/v1/user')) return fulfill(user);
    if (path.endsWith('/auth/v1/logout')) return fulfill(null, 204);
    if (path.includes('/functions/v1/')) return fulfill({ success: true });

    if (path.endsWith('/rest/v1/profiles')) {
      const wantsObject = request.headers().accept?.includes('object+json');
      return fulfill(wantsObject ? profile : [profile]);
    }
    if (path.endsWith('/rest/v1/cells')) {
      return fulfill([{
        id: 'cell-cut', name: 'Corte', active: true, shift_hours: { shift1: 8, shift2: 8, shift3: 8 }, notes: '',
      }]);
    }
    if (path.endsWith('/rest/v1/production_machines')) {
      return fulfill([{ id: 'machine-cut', name: 'Nanshing E2E', station_name: 'Corte', cell_name: 'Corte', active: true }]);
    }
    if (path.endsWith('/rest/v1/rpc/set_operator_session_context')) {
      return fulfill({ success: true, cell_name: 'Corte', machine_name: 'Nanshing E2E' });
    }
    if (path.endsWith('/rest/v1/rpc/get_collection_pipeline_flags_v3')) {
      return fulfill({
        collection_pipeline_v3_ingress: { enabled: true, rollout_scope: {
          all: true, immediate_rpc: 'ingest_collection_batch_immediate_v3', immediate_max_events: 5,
        } },
        collection_pipeline_v3_broadcast: { enabled: false, rollout_scope: { all: true } },
      });
    }
    if (path.endsWith('/rest/v1/daily_goals')) return fulfill([]);
    if (path.endsWith('/rest/v1/production_entries')) {
      if (method === 'POST') {
        const entry = { id: `entry-${state.entries.length + 1}`, created_at: now, ...request.postDataJSON() };
        state.entries.push(entry);
        return fulfill(entry);
      }
      return fulfill(state.entries);
    }
    if (path.endsWith('/rest/v1/production_routes')) {
      return fulfill([
        routeStep,
        { id: 'route-joinery', step_name: 'Marcenaria', cell_name: 'Marcenaria', step_order: 2 },
      ]);
    }
    if (path.endsWith('/rest/v1/production_stage_readings')) return fulfill(state.readings);
    if (path.endsWith('/rest/v1/rpc/get_collection_piece_details_v1')) return fulfill({
      id: 'piece-skipped', piece_uid: '09950003', lot_code: lot.lot_code, order_number: lot.order_number,
      customer_name: 'Cliente com nome extenso para conferir a leitura no celular',
      piece_name: 'Painel lateral de armário com descrição extensa e acabamento de madeira', color: 'Nogueira',
      route_steps: ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging', 'shipping'], completed_steps: [],
    });
    if (path.endsWith('/rest/v1/quality_defect_catalog')) return fulfill([qualityDefect]);

    if (path.endsWith('/rest/v1/rpc/get_general_lot_tracking_base')) return fulfill(trackingPayload(true));
    if (path.endsWith('/rest/v1/rpc/get_lot_route_metrics_bundle_v1')) return fulfill({ route_progress: null, completion_metrics: null });

    if (path.endsWith('/rest/v1/rpc/get_general_lot_tracking')) {
      return fulfill(trackingPayload(Boolean(request.postDataJSON()?.p_batch_id)));
    }
    if (path.endsWith('/rest/v1/rpc/get_general_lot_tracking_bundle_v1')) {
      return fulfill({tracking:trackingPayload(true),route_progress:null,completion_metrics:null});
    }
    if (path.endsWith('/rest/v1/promob_import_batches')) {
      return fulfill([{id:'batch-15587',general_lot_code:'15587',production_lots:[{id:'client-lot-1'}]}]);
    }

    if (path.endsWith('/rest/v1/rpc/operator_login_v2')) {
      return fulfill({
        success: true,
        session_id: 'operator-session-test',
        session_token: 'operator-token-test',
        expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
        operator: {
          id: 'operator-test',
          name: 'Operador Teste',
          login_name: 'operador.teste',
          registration_masked: '***123',
          shift: '1º Turno',
          primary_cell_id: 'cell-cut',
          primary_machine_id: 'machine-cut',
          cells: [{ id: 'cell-cut', name: 'Corte', is_primary: true }],
          machines: [{ id: 'machine-cut', name: 'Nanshing E2E', cell_id: 'cell-cut', cell_name: 'Corte', is_primary: true }],
        },
      });
    }
    if (path.endsWith('/rest/v1/rpc/logout_operator_session') || path.endsWith('/rest/v1/rpc/heartbeat_operator_session')) {
      return fulfill({ success: true, expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString() });
    }

    if (path.endsWith('/rest/v1/rpc/ingest_collection_batch_immediate_v3')) {
      const batch = request.postDataJSON();
      const event = batch.p_events.events[0];
      const payload = { rawValue: event.raw_value, readerType: event.reader_type };
      const respond = (result) => fulfill({
        batch_id: batch.p_batch_id, device_id: batch.p_device_id, received_at_db: now,
        results: [{ client_event_id: event.client_event_id, persisted: true,
          received_at_db: now, decided_at: new Date().toISOString(), projection_status: 'pending',
          decision: result.status === 'wrong_step' ? 'blocked' : result.status,
          result: { ...result, client_event_id: event.client_event_id,
            collection_state: result.status === 'wrong_step' ? 'BLOCKED' : result.status.toUpperCase() },
        }],
      });
      state.processCount += 1;
      if (payload.rawValue === '09950003') return respond({
        success: false, status: 'wrong_step', reason_code: 'PRODUCTION_FLOW_BLOCKED',
        message: 'ENTRADA BLOQUEADA: A peça pulou etapas obrigatórias anteriores: cut, edge, drill',
        piece_id: 'piece-skipped', piece_uid: payload.rawValue, step_code: 'cnc',
        lot, item: { ...item, piece_id: 'piece-skipped' }, reading: null,
        kpiUpdate: { total: 1, approved: 0, rejected: 0, blocked: 1 },
      });
      if (payload.rawValue === '09950002') {
        return respond({
          success: false,
          status: 'wrong_step',
          message: 'Etapa esperada: Marcenaria.',
          lot,
          item: { ...item, current_step: 'Marcenaria' },
          route: { id: 'route-joinery', step_name: 'Marcenaria', cell_name: 'Marcenaria' },
          reading: null,
          nextStep: null,
          occurrence: null,
          kpiUpdate: { total: 1, approved: 0, rejected: 0, blocked: 1 },
        });
      }
      if (state.processCount > 1) {
        return respond({
          success: false,
          status: 'duplicated',
          message: 'Esta peça já foi baixada nesta etapa.',
          lot,
          item,
          route: routeStep,
          reading: state.readings[0],
          nextStep: null,
          occurrence: null,
          kpiUpdate: { total: 1, approved: 0, rejected: 0, blocked: 1 },
        });
      }
      const reading = {
        id: 'reading-approved-001',
        tag_value: payload.rawValue,
        reader_type: payload.readerType,
        step_name: 'Corte',
        cell_name: 'Corte',
        operator: 'Operador Teste',
        quantity: 1,
        status: 'approved',
        created_at: now,
      };
      state.readings.unshift(reading);
      return respond({
        success: true,
        status: 'approved',
        message: 'Leitura aprovada. Próxima etapa: Marcenaria.',
        lot,
        item: { ...item, current_step: 'Marcenaria' },
        route: routeStep,
        reading,
        nextStep: { id: 'route-joinery', step_name: 'Marcenaria', cell_name: 'Marcenaria' },
        occurrence: null,
        kpiUpdate: { total: 1, approved: 1, rejected: 0, blocked: 0 },
      });
    }

    if (path.endsWith('/rest/v1/rpc/register_quality_rejection')) {
      state.rejectionPayloads.push(request.postDataJSON().p_payload);
      state.occurrenceCreated = true;
      const reading = {
        id: 'reading-rejected-001',
        tag_value: '09950002',
        reader_type: 'keyboard_barcode',
        step_name: 'Marcenaria',
        cell_name: 'Corte',
        operator: 'Operador Teste',
        quantity: 1,
        status: 'rejected',
        created_at: now,
      };
      state.readings.unshift(reading);
      return fulfill({
        success: true,
        status: 'rejected',
        message: 'Reprovação registrada com sucesso.',
        piece_id: 'item-001',
        nonconformity_id: 'nc-test-001',
        nc_code: 'NC-2026-00001',
        occurrence_id: 'occurrence-test-001',
        reading_id: reading.id,
        replacement_order_id: 'replacement-test-001',
      });
    }

    if (path.startsWith('/rest/v1/')) {
      if (method === 'GET' || method === 'HEAD') return fulfill([]);
      const wantsObject = request.headers().accept?.includes('object+json');
      return fulfill(wantsObject ? {} : [{}]);
    }
    return fulfill({});
  });

  return state;
}

for (const viewport of [{width:320,height:568},{width:390,height:844},{width:844,height:390}]) {
  test(`aviso de etapas puladas no celular ${viewport.width}x${viewport.height}`, async ({page}) => {
    await page.setViewportSize(viewport);
    await serveStaticBuild(page);
    const state = await mockSupabase(page);
    await page.goto('login');
    await page.getByLabel(/E-mail Corporativo/i).fill('operador.teste@leo.com.br');
    await page.getByLabel('Senha', {exact:true}).fill('SenhaTeste123!');
    await page.getByRole('button', {name:/Entrar no Leo Flow/i}).click();
    await expect(page).toHaveURL(/\/ac-prod\/?$/);
    await page.goto('entrada');
    await page.getByLabel('Nome/Login do operador').fill('operador.teste');
    await page.getByLabel('Matrícula').fill('00123');
    await page.getByRole('button', {name:'Entrar na Produção'}).click();
    await page.getByRole('tab', {name:'Coleta Código / RFID'}).click();
    const scanner = page.getByLabel('Identificação produtiva');
    await scanner.fill('09950003'); await scanner.press('Enter');
    const dialog = page.getByTestId('collection-blocked-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('3 etapas pendentes')).toBeVisible();
    await expect(dialog.getByText('Expedição', {exact:true})).toBeAttached();
    await page.keyboard.press('Enter'); await expect(dialog).toBeVisible();
    await expect(page.locator('[data-sonner-toast]').filter({hasText:/ENTRADA BLOQUEADA|Aguardando registro no banco/})).toHaveCount(0);
    const bounds = await dialog.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds.y+bounds.height).toBeLessThanOrEqual(viewport.height);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const close = dialog.getByRole('button', {name:'Entendi, voltar à coleta'});
    const button = await close.boundingBox();
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.y+button.height).toBeLessThanOrEqual(viewport.height);
    await dialog.screenshot({path:test.info().outputPath('blocked-mobile-top.png')});
    const body = page.getByTestId('collection-blocked-body');
    await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(dialog.getByText('Como regularizar', {exact:true})).toBeVisible();
    expect(await close.boundingBox()).toEqual(button);
    if (viewport.width < 640) expect(await dialog.locator('ol').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await dialog.screenshot({path:test.info().outputPath('blocked-mobile.png')});
    await close.click(); await expect(dialog).toBeHidden();
    await expect(scanner).toBeFocused();
    expect(state.readings).toHaveLength(0); expect(state.processCount).toBe(1);
  });
}

test('fluxo principal de entrada e rastreabilidade produtiva', async ({ page }) => {
  await serveStaticBuild(page);
  const state = await mockSupabase(page);
  await page.goto('login');

  await page.getByLabel(/E-mail Corporativo/i).fill('operador.teste@leo.com.br');
  await page.getByLabel('Senha', { exact: true }).fill('SenhaTeste123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page).toHaveURL(/\/ac-prod\/?$/);

  await page.goto('entrada');
  await page.getByLabel('Nome/Login do operador').fill('operador.teste');
  await page.getByLabel('Matrícula').fill('00123');
  await page.getByRole('button', { name: 'Entrar na Produção' }).click();
  await expect(page.getByRole('heading', { name: 'Acesso ao Apontamento MES', exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Apontamento MES', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Manual Rápido' }).click();
  await page.locator('#quick-produced').fill('10');
  await page.getByRole('button', { name: 'Registrar Produção' }).click();
  await expect(page.getByText('Produção registrada')).toBeVisible();
  expect(state.entries).toHaveLength(1);

  await page.getByRole('tab', { name: 'Coleta Código / RFID' }).click();
  const scanner = page.getByLabel('Identificação produtiva');
  await expect(scanner).toBeFocused();
  await scanner.fill('09950001');
  await scanner.press('Enter');
  const scanFeedback = page.locator('[role="status"][data-collection-state]');
  await expect(scanFeedback).toHaveAttribute('data-collection-state', 'APPROVED');
  await expect(scanFeedback.getByText('Peça aprovada', { exact: true })).toBeVisible();

  await scanner.fill('09950001');
  await scanner.press('Enter');
  await expect(scanFeedback).toHaveAttribute('data-collection-state', 'DUPLICATED');
  await expect(scanFeedback).toContainText('já foi baixada');

  await scanner.fill('09950002');
  await scanner.press('Enter');
  await expect(scanFeedback).toHaveAttribute('data-collection-state', 'BLOCKED');
  await expect(scanFeedback).toContainText('Etapa esperada');

  const selectedPiece = page.getByRole('region', { name: 'Peça selecionada', exact: true });
  await selectedPiece.getByLabel('Peça selecionada, abrir detalhes', { exact: true }).click();
  await selectedPiece.getByRole('button', { name: 'Reprovar Peça', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Motivo do Defeito (Catálogo 6M) *', { exact: true }).selectOption(qualityDefect.id);
  await page.getByLabel('Observações / Detalhes').fill('Avaria identificada no teste E2E');
  await expect(page.getByRole('button', { name: 'Confirmar Rejeição' })).toBeEnabled();
  await page.getByRole('button', { name: 'Confirmar Rejeição' }).click();
  await expect(page.getByText('Reprovação registrada com sucesso.').first()).toBeVisible();
  expect(state.occurrenceCreated).toBe(true);
  expect(state.rejectionPayloads).toHaveLength(1);
  expect(state.rejectionPayloads[0]).toMatchObject({
    defect_id: qualityDefect.id,
    defect_code: qualityDefect.code,
    defect_name: qualityDefect.name,
    six_m_category: qualityDefect.six_m_category,
    severity: qualityDefect.default_severity,
    reason: qualityDefect.name,
    notes: 'Avaria identificada no teste E2E',
    disposition: 'scrap',
  });

  await expect(page.getByText('LSM-TEST-001', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Últimas leituras')).toBeVisible();
  await expect(page.locator('.lf-collection-shift-panel').getByText('Reprovadas', { exact: true })).toBeVisible();
  expect(state.readings).toHaveLength(2);
});

test('exibe lote antes dos lotes de clientes e abre o dashboard preditivo', async ({ page }) => {
  await serveStaticBuild(page);
  await mockSupabase(page);
  await page.goto('login');

  await page.getByLabel(/E-mail Corporativo/i).fill('operador.teste@leo.com.br');
  await page.getByLabel('Senha', { exact: true }).fill('SenhaTeste123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page).toHaveURL(/\/ac-prod\/?$/);

  await page.goto('integridade-lote');
  await expect(page.getByRole('heading', { name: 'Painel de Integridade de Lote' })).toBeVisible();
  await expect(page.getByText('15587', { exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Produção do lote', exact: true })).toBeVisible();
  const customer = page.getByRole('region', { name: 'MARINA MARIA PASETTI DE SOUZA CATANZARO', exact: true });
  for (const order of ['143332', '143403']) {
    await expect(customer.getByRole('button', { name: `Ver detalhes do pedido ${order}`, exact: true })).toBeVisible();
    await expect(customer.getByRole('progressbar', { name: `Produção do pedido ${order}`, exact: true })).toBeVisible();
  }
  await expect(customer.getByText('Lote 15587', { exact: true })).toHaveCount(2);
  await expect(customer.getByText(/2 pedidos na mesma capa/)).toHaveCount(2);

  await page.locator('.reference-lot-integrity').getByRole('link', { name: 'Acompanhamento', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Acompanhamento e Previsão de Lotes' })).toBeVisible();
  await expect(page.getByText('O prazo mostrado termina antes da embalagem')).toBeVisible();
  await expect(page.getByText('Tempo aprendido por etapa')).toBeVisible();
  await expect(page.getByText('Prontas para separação')).toBeVisible();
});

test('mantém a gestão rica, separa o posto e não move a página ao abrir a sidebar', async ({ page }) => {
  await serveStaticBuild(page);
  await mockSupabase(page);
  await page.goto('login');

  await page.getByLabel(/E-mail Corporativo/i).fill('operador.teste@leo.com.br');
  await page.getByLabel('Senha', { exact: true }).fill('SenhaTeste123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page).toHaveURL(/\/ac-prod\/?$/);
  await page.goto('reposicao');

  await expect(page.getByRole('heading', { name: 'Reposição MES', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir posto', exact: true })).toBeVisible();
  await expect(page.getByText('Solicitadas', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Histórico e concluídas', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Código de barras da peça substituta')).toHaveCount(0);

  const sidebar = page.getByRole('complementary', { name: 'Navegação principal' });
  const main = page.locator('main');
  const initialSidebar = await sidebar.boundingBox();
  const initialMain = await main.boundingBox();
  expect(initialSidebar?.width).toBeLessThanOrEqual(66);

  await sidebar.hover();
  await page.waitForTimeout(240);
  const expandedSidebar = await sidebar.boundingBox();
  const expandedMain = await main.boundingBox();
  expect(expandedSidebar?.width).toBeGreaterThanOrEqual(238);
  // A altura pode variar com o aviso de importação do PCP; a posição e a largura, não.
  expect(expandedMain?.x).toBe(initialMain?.x);
  expect(expandedMain?.width).toBe(initialMain?.width);

  // Tira o cursor do menu, que aberto cobre a borda esquerda da página.
  await page.mouse.move(900, 300);
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBeLessThanOrEqual(66);
  await page.getByRole('button', { name: 'Abrir posto', exact: true }).click();
  await expect(page).toHaveURL(/\/reposicao\/posto$/);
  await expect(page.getByRole('heading', { name: 'Acesso autorizado à reposição' })).toBeVisible();
  await expect(page.getByLabel('Código de barras da peça substituta')).toHaveCount(0);
});

