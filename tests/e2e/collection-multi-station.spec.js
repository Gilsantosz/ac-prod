import { sectorFixture } from './sector-fixture';
import { expect, test } from 'playwright/test';
import { PRODUCTION_REALTIME_TABLES } from '../../src/lib/productionRealtimePolicy.js';

test.setTimeout(60_000);

const RECEIVED_AT_DB = new Date().toISOString();

const PERSONAS = {
  corte: {
    key: 'corte',
    userId: '10000000-0000-4000-8000-000000000001',
    operatorId: '10000000-0000-4000-8000-000000000101',
    login: 'operador.corte.e2e',
    registration: 'matricula-corte-e2e',
    name: 'Operador Corte E2E',
    cellId: '10000000-0000-4000-8000-000000000201',
    cellName: 'Corte',
    machineId: '10000000-0000-4000-8000-000000000301',
    machineName: 'Nanshing E2E',
    code: '09950101',
    activeContext: {
      active_pcp_import_batch_id: '10000000-0000-4000-8000-000000000401',
      active_general_lot_code: 'GER-CORTE-01',
      active_lot_id: '10000000-0000-4000-8000-000000000501',
      active_lot_code: 'CLI-CORTE-01',
      customer_name: 'Cliente Corte E2E',
      progress_percent: 25,
    },
  },
  bordo: {
    key: 'bordo',
    userId: '20000000-0000-4000-8000-000000000001',
    operatorId: '20000000-0000-4000-8000-000000000101',
    login: 'operador.bordo.e2e',
    registration: 'matricula-bordo-e2e',
    name: 'Operador Bordo E2E',
    cellId: '20000000-0000-4000-8000-000000000201',
    cellName: 'Bordo',
    machineId: '20000000-0000-4000-8000-000000000301',
    machineName: 'Coladeira E2E',
    code: '09950201',
    activeContext: {
      active_pcp_import_batch_id: '20000000-0000-4000-8000-000000000401',
      active_general_lot_code: 'GER-BORDO-01',
      active_lot_id: '20000000-0000-4000-8000-000000000501',
      active_lot_code: 'CLI-BORDO-01',
      customer_name: 'Cliente Bordo E2E',
      progress_percent: 40,
    },
  },
};

function encodeJwt(persona) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: persona.userId,
    email: `sistema.${persona.key}@example.invalid`,
    role: 'authenticated',
    exp: Math.floor(Date.now() / 1000) + 3600,
    user_metadata: { name: `Sistema ${persona.cellName} E2E`, role: 'operator', cell: persona.cellName },
  })}.test-signature`;
}

function createSharedBackend() {
  const state = {
    activeByCell: new Map(Object.values(PERSONAS).map((persona) => [
      persona.cellName,
      { ...persona.activeContext },
    ])),
    receiptContextByCell: new Map(),
    contextConfirmations: [],
    ingested: [],
    seenDomainReads: new Set(),
    seenClientEventIds: new Set(),
    duplicateClientEventIds: [],
    loginCount: 0,
    inFlight: 0,
    maxInFlight: 0,
    inFlightByProfile: new Map(),
    maxInFlightByProfile: new Map(),
    queryCounts: { snapshot: 0, history: 0, historyCount: 0, shiftKpis: 0 },
    historyRows: [],
    queryCountsByPage: new Map(),
    realtimeSubscriptions: new Map(),
    realtimeJoins: [],
  };

  const beginIngress = (profile) => {
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    const current = (state.inFlightByProfile.get(profile) || 0) + 1;
    state.inFlightByProfile.set(profile, current);
    state.maxInFlightByProfile.set(
      profile,
      Math.max(state.maxInFlightByProfile.get(profile) || 0, current),
    );
  };

  const endIngress = (profile) => {
    state.inFlight -= 1;
    state.inFlightByProfile.set(profile, (state.inFlightByProfile.get(profile) || 1) - 1);
  };

  return { state, beginIngress, endIngress };
}

function profileFor(persona) {
  return {
    id: persona.userId,
    email: `sistema.${persona.key}@example.invalid`,
    name: `Sistema ${persona.cellName} E2E`,
    role: 'operator',
    cell: persona.cellName,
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
}

function userFor(persona) {
  return {
    id: persona.userId,
    email: `sistema.${persona.key}@example.invalid`,
    aud: 'authenticated',
    role: 'authenticated',
    user_metadata: { name: `Sistema ${persona.cellName} E2E`, role: 'operator', cell: persona.cellName },
    app_metadata: { provider: 'email' },
    created_at: RECEIVED_AT_DB,
  };
}

function snapshotFor(backend, persona) {
  const active = backend.state.activeByCell.get(persona.cellName);
  return {
    state_version: `${persona.key}-${active.active_general_lot_code}`,
    lot_kpis: {
      expected: 100,
      approved: 20,
      rejected: 1,
      pending: 79,
      rework: 0,
      replacement: 0,
    },
    active_context: {
      cell_id: persona.cellId,
      cell_name: persona.cellName,
      machine_id: persona.machineId,
      ...active,
    },
    active_general_lots: [{
      id: active.active_pcp_import_batch_id,
      general_lot_code: active.active_general_lot_code,
      lot_id: active.active_lot_id,
      lot_code: active.active_lot_code,
      customer_name: active.customer_name,
      progress_percent: active.progress_percent,
    }],
  };
}

function resultFor(persona, active, event, decision) {
  const approved = decision === 'approved';
  return {
    success: approved,
    status: decision,
    message: approved ? 'Peça liberada pelo pipeline imediato.' : 'Leitura duplicada na mesma etapa.',
    quantity: event.quantity,
    client_event_id: event.client_event_id,
    committed_at: new Date().toISOString(),
    lot: {
      id: active.active_lot_id,
      lot_code: active.active_lot_code,
      pcp_import_batch_id: active.active_pcp_import_batch_id,
      general_lot_code: active.active_general_lot_code,
    },
    general_lot: {
      id: active.active_pcp_import_batch_id,
      general_lot_code: active.active_general_lot_code,
      progress_percent: active.progress_percent,
    },
    order: { customer_name: active.customer_name, order_number: `OP-${persona.key}` },
    step_code: persona.key === 'corte' ? 'cut' : 'edge',
    item: { id: `${persona.key}-${event.raw_value}`, piece_uid: event.raw_value, piece_name: 'Peça E2E',
      current_stage: persona.key === 'corte' ? 'edge' : 'separation',
      route_steps: ['cut', 'edge', 'separation'],
      completed_steps: persona.key === 'corte' ? ['cut'] : ['cut', 'edge'],
    },
    reading: { tag_value: event.raw_value, cell_name: persona.cellName },
  };
}

async function installBrowserObservers(context) {
  await context.addInitScript(() => {
    window.__collectionApprovalAudioStarts = 0;
    window.__collectionVibrations = 0;
    window.__collectionTerminalResults = [];
    window.addEventListener('collection-batch-result', (event) => {
      const detail = event.detail || {};
      if (!['APPROVED', 'REJECTED', 'BLOCKED', 'DUPLICATED', 'PENDING_REVIEW', 'DEAD_LETTERED']
        .includes(detail.state)) return;
      window.__collectionTerminalResults.push({
        state: detail.state,
        client_event_id: detail.event?.client_event_id || detail.result?.client_event_id || null,
        operator_session_id: detail.event?.operator_session_id
          || detail.event?.operatorSessionId
          || null,
      });
    });

    class FakeAudioContext {
      constructor() {
        this.currentTime = 0;
        this.destination = {};
      }

      createOscillator() {
        return {
          connect() {},
          frequency: { setValueAtTime() {} },
          onended: null,
          start() { window.__collectionApprovalAudioStarts += 1; },
          stop() { this.onended?.(); },
        };
      }

      createGain() {
        return {
          connect() {},
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        };
      }

      close() { return Promise.resolve(); }
    }

    window.AudioContext = FakeAudioContext;
    window.webkitAudioContext = FakeAudioContext;
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => {
        window.__collectionVibrations += 1;
        return true;
      },
    });
  });
}

async function trackRealtimeSubscriptions(page, backend, station) {
  // Mock the transport locally so join/leave requests are observable, without
  // opening a connection to production. Socket creation alone is not a
  // production subscription: a login-route socket can finish opening after
  // navigation and authorized profile/workspace channels may share it.
  await page.routeWebSocket('**supabase.co/realtime/v1/websocket*', socket => {
    const connection = Symbol(station);
    socket.onMessage(message => {
      let frame;
      try { frame = JSON.parse(String(message)); } catch { return; }
      const arrayFrame = Array.isArray(frame);
      const [joinRef, ref, topic, event, payload] = arrayFrame
        ? frame : [frame.join_ref, frame.ref, frame.topic, frame.event, frame.payload];
      const key = `${station}:${topic}`;
      if (event === 'phx_join') {
        backend.state.realtimeJoins.push({ station, topic });
        backend.state.realtimeSubscriptions.set(key, {
          station, page, topic, connection, postgresChanges: payload?.config?.postgres_changes || [],
        });
      }
      if (event === 'phx_leave') backend.state.realtimeSubscriptions.delete(key);
      if (!['phx_join', 'phx_leave', 'heartbeat'].includes(event)) return;
      const response = event === 'phx_join' ? { postgres_changes: (payload?.config?.postgres_changes || [])
        .map((binding, index) => ({ ...binding, id: index + 1 })) } : {};
      const reply = { status: 'ok', response };
      socket.send(JSON.stringify(arrayFrame ? [joinRef, ref, topic, 'phx_reply', reply]
        : { join_ref: joinRef, ref, topic, event: 'phx_reply', payload: reply }));
    });
    socket.onClose(() => {
      for (const [key, subscription] of backend.state.realtimeSubscriptions)
        if (subscription.connection === connection) backend.state.realtimeSubscriptions.delete(key);
    });
  });
}

function collectionRealtimeSubscriptions(backend) {
  return [...backend.state.realtimeSubscriptions.values()]
    .filter(({ page, topic, postgresChanges }) => /\/coleta(?:[/?#]|$)/.test(page.url())
      && (/^realtime:(?:production-realtime-sync|production:sector:|collection:)/.test(topic)
        || postgresChanges.some(binding => PRODUCTION_REALTIME_TABLES.includes(binding.table))))
    .map(({ station, topic, postgresChanges }) => ({ station, topic, postgresChanges }));
}

async function installSupabaseMock(context, backend, persona, browserProfile) {
  const user = userFor(persona);
  const profile = profileFor(persona);

  await context.route('**://*.supabase.co/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const requestPath = url.pathname;
    const method = request.method();
    const countQuery = (key) => {
      backend.state.queryCounts[key] += 1;
      const page = request.frame().page();
      const counts = backend.state.queryCountsByPage.get(page)
        || { snapshot: 0, history: 0, historyCount: 0, shiftKpis: 0 };
      counts[key] += 1;
      backend.state.queryCountsByPage.set(page, counts);
    };
    const headers = { 'content-type': 'application/json', 'content-range': '0-0/1' };
    const fulfill = (body, status = 200) => route.fulfill({
      status,
      headers,
      body: body == null ? '' : JSON.stringify(body),
    });

    const workspace = sectorFixture(requestPath, {id:persona.cellId,name:persona.cellName});
    if (workspace !== undefined) return fulfill(workspace);

    if (requestPath.endsWith('/auth/v1/token')) {
      return fulfill({
        access_token: encodeJwt(persona),
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: `refresh-${browserProfile}`,
        user,
      });
    }
    if (requestPath.endsWith('/auth/v1/user')) return fulfill(user);
    if (requestPath.endsWith('/auth/v1/logout')) return fulfill(null, 204);
    if (requestPath.includes('/functions/v1/')) return fulfill({ success: true });

    if (requestPath.endsWith('/rest/v1/profiles')) {
      const wantsObject = request.headers().accept?.includes('object+json');
      return fulfill(wantsObject ? profile : [profile]);
    }
    if (requestPath.endsWith('/rest/v1/cells')) {
      return fulfill([{
        id: persona.cellId,
        name: persona.cellName,
        active: true,
        shift_hours: { shift1: 8, shift2: 8, shift3: 8 },
        notes: '',
      }]);
    }
    if (requestPath.endsWith('/rest/v1/production_machines')) {
      return fulfill([{
        id: persona.machineId,
        name: persona.machineName,
        station_name: persona.cellName,
        cell_name: persona.cellName,
        cell_id: persona.cellId,
        active: true,
      }]);
    }
    if (requestPath.endsWith('/rest/v1/rpc/operator_login_v2')) {
      const payload = request.postDataJSON();
      if (payload.p_login_name !== persona.login || payload.p_registration !== persona.registration) {
        return fulfill({ success: false, error: 'Credencial de teste inválida.' });
      }
      backend.state.loginCount += 1;
      const loginNumber = backend.state.loginCount;
      return fulfill({
        success: true,
        session_id: `${persona.key}-session-${loginNumber}`,
        session_token: `${persona.key}-token-${loginNumber}`,
        expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
        operator: {
          id: persona.operatorId,
          name: persona.name,
          login_name: persona.login,
          registration_masked: '***e2e',
          shift: '1º Turno',
          primary_cell_id: persona.cellId,
          primary_machine_id: persona.machineId,
          cells: [{ id: persona.cellId, name: persona.cellName, is_primary: true }],
          machines: [{
            id: persona.machineId,
            name: persona.machineName,
            cell_id: persona.cellId,
            cell_name: persona.cellName,
            is_primary: true,
          }],
        },
      });
    }
    if (requestPath.endsWith('/rest/v1/rpc/set_operator_session_context')) {
      const payload = request.postDataJSON();
      backend.state.contextConfirmations.push({ browserProfile, ...payload });
      return fulfill({
        success: true,
        cell_name: persona.cellName,
        machine_name: persona.machineName,
      });
    }
    if (requestPath.endsWith('/rest/v1/rpc/logout_operator_session')
      || requestPath.endsWith('/rest/v1/rpc/heartbeat_operator_session')) {
      return fulfill({
        success: true,
        expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
      });
    }
    if (requestPath.endsWith('/rest/v1/rpc/get_collection_pipeline_flags_v3')) {
      return fulfill({
        collection_pipeline_v3_ingress: {
          enabled: true,
          rollout_scope: {
            all: true,
            immediate_rpc: 'ingest_collection_batch_immediate_v3',
            immediate_max_events: 5,
          },
        },
        collection_pipeline_v3_broadcast: { enabled: false, rollout_scope: { all: true } },
      });
    }
    if (requestPath.endsWith('/rest/v1/rpc/get_collection_dashboard_snapshot_v2')) {
      countQuery('snapshot');
      return fulfill(snapshotFor(backend, persona));
    }
    if (requestPath.endsWith('/rest/v1/rpc/get_collection_history')) {
      countQuery('history');
      const { p_status, p_limit, p_offset } = request.postDataJSON();
      const rows = backend.state.historyRows.filter(row => !p_status || row.event_status === p_status);
      return fulfill(rows.slice(p_offset, p_offset + p_limit));
    }
    if (requestPath.endsWith('/rest/v1/rpc/get_collection_history_count')) {
      countQuery('historyCount');
      const { p_status } = request.postDataJSON();
      return fulfill(backend.state.historyRows.filter(row => !p_status || row.event_status === p_status).length);
    }
    if (requestPath.endsWith('/rest/v1/rpc/get_operator_shift_kpis_v2')) {
      countQuery('shiftKpis');
      return fulfill({ approved: 20, rejected: 1, blocked: 1 });
    }
    if (requestPath.endsWith('/rest/v1/rpc/ingest_collection_batch_immediate_v3')) {
      const payload = request.postDataJSON();
      const startedAt = performance.now();
      backend.beginIngress(browserProfile);
      // Mantém a chamada aberta por um instante para provar serialização entre
      // abas do mesmo dispositivo e paralelismo entre estações independentes.
      await new Promise((resolve) => setTimeout(resolve, 750));
      const active = backend.state.receiptContextByCell.get(persona.cellName)
        || backend.state.activeByCell.get(persona.cellName);
      const results = payload.p_events.events.map((event) => {
        if (backend.state.seenClientEventIds.has(event.client_event_id)) {
          backend.state.duplicateClientEventIds.push(event.client_event_id);
        }
        backend.state.seenClientEventIds.add(event.client_event_id);
        const domainKey = `${persona.cellName}:${event.raw_value}`;
        const decision = backend.state.seenDomainReads.has(domainKey) ? 'duplicated' : 'approved';
        backend.state.seenDomainReads.add(domainKey);
        return {
          client_event_id: event.client_event_id,
          persisted: true,
          received_at_db: RECEIVED_AT_DB,
          decision,
          decided_at: new Date().toISOString(),
          projection_status: 'pending',
          result: resultFor(persona, active, event, decision),
        };
      });
      backend.endIngress(browserProfile);
      backend.state.ingested.push({
        browserProfile,
        startedAt,
        endedAt: performance.now(),
        batchId: payload.p_batch_id,
        deviceId: payload.p_device_id,
        envelope: payload.p_events,
        results,
      });
      return fulfill({
        batch_id: payload.p_batch_id,
        device_id: payload.p_device_id,
        received_at_db: RECEIVED_AT_DB,
        results,
      });
    }
    if (requestPath.endsWith('/rest/v1/coletas_producao')) return fulfill([]);

    if (requestPath.startsWith('/rest/v1/')) {
      if (method === 'GET' || method === 'HEAD') return fulfill([]);
      const wantsObject = request.headers().accept?.includes('object+json');
      return fulfill(wantsObject ? {} : [{}]);
    }
    return fulfill({});
  });
}

async function loginSystem(page, persona) {
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(`sistema.${persona.key}@example.invalid`);
  await page.getByLabel('Senha', { exact: true }).fill('credencial-sintetica-e2e');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page).toHaveURL(/\/ac-prod\/?$/);
}

async function loginOperator(page, persona) {
  await page.goto('coleta');
  await page.getByLabel('Nome/Login do operador').fill(persona.login);
  await page.getByLabel('Matrícula').fill(persona.registration);
  await page.getByRole('button', { name: 'Entrar na Produção' }).click();
  const scanner = page.getByLabel('Identificação produtiva');
  await expect(scanner).toBeEnabled({ timeout: 10_000 });
  // Em um navegador com várias páginas, o Playwright não garante que a aba
  // recém-autenticada seja a janela ativa. Foca explicitamente o campo como o
  // coletor físico faria antes de injetar os oito dígitos.
  await scanner.focus();
  await expect(scanner).toBeFocused();
  return scanner;
}

async function expectLot(page, context) {
  const banner = page.getByTestId('collection-lot-banner').first();
  await expect(banner).toContainText(context.active_general_lot_code);
  await expect(banner).toContainText(context.active_lot_code);
  await expect(banner).toContainText(context.customer_name);
}

async function feedbackState(page) {
  return page.locator('[role="status"][data-collection-state]').getAttribute('data-collection-state');
}

async function expectIntegrityMetric(page, label, value) {
  const panel = page.getByTestId('collection-integrity-panel');
  const card = panel.getByText(label, { exact: true }).locator('..');
  await expect(card).toContainText(String(value));
}

test('Coleta em 1416 px reproduz a referência e mantém leitura, histórico e foco operacionais', async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 1480, height: 950 });
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  const backend = createSharedBackend();
  const persona = PERSONAS.corte;
  backend.state.historyRows = ['approved', 'duplicated', 'rejected', 'approved', 'approved'].map((event_status, index) => {
    const code = String(58024176 - index);
    return {
      id: `design-reading-${index}`, raw_value: code, traceability_code: code, event_status,
      created_at: new Date(Date.now() - index * 60_000).toISOString(),
      piece_name: ['Lateral direita', 'Prateleira fixa', 'Frente de gaveta', 'Painel inferior', 'Travessa'][index],
      cell_name: persona.cellName, shift: '1º Turno',
    };
  });
  await installSupabaseMock(page.context(), backend, persona, 'workstation-reference');
  await loginSystem(page, persona);
  const scanner = await loginOperator(page, persona);
  await expectLot(page, persona.activeContext);
  const workstation = page.locator('.lf-collection-workstation');
  const history = workstation.getByRole('table', { name: 'Leituras recentes da célula' });
  const selectedPiece = workstation.getByRole('region', { name: 'Peça selecionada', exact: true });
  await expect(history.locator('tbody tr')).toHaveCount(4);
  await expect(history.getByText('Lateral direita', { exact: true })).toBeVisible();
  await expect(history.getByText('Duplicada', { exact: true })).toBeVisible();
  await expect(history.getByText('Reprovada', { exact: true })).toBeVisible();
  await expect(workstation.getByText('Turno da estação', { exact: true })).toBeVisible();
  await expectIntegrityMetric(page, 'Previsto', 100);
  await scanner.fill(persona.code);
  await scanner.press('Enter');
  await expect.poll(() => feedbackState(page)).toBe('APPROVED');
  await expect(selectedPiece).toContainText(persona.code);

  const geometry = await workstation.evaluate(element => {
    const surface = element.getBoundingClientRect();
    const bounds = selector => {
      const box = element.querySelector(selector).getBoundingClientRect();
      return { x: Math.round(box.x - surface.x), y: Math.round(box.y - surface.y),
        width: Math.round(box.width), height: Math.round(box.height) };
    };
    return { width: Math.round(surface.width), context: bounds('.lf-collection-context'),
      lot: bounds('[data-testid="collection-lot-banner"]'), scanner: bounds('.lf-scanner-panel'),
      history: bounds('.lf-history-panel'), metrics: bounds('.lf-collection-metrics'), piece: bounds('.lf-collection-piece') };
  });
  expect(geometry.width).toBe(1416);
  const reference = {
    context: { x: 21, y: 85, height: 46 }, lot: { x: 21, y: 145, height: 81 },
    scanner: { x: 21, y: 240, width: 704, height: 303 }, history: { x: 737, y: 240, width: 659, height: 303 },
    metrics: { x: 21, y: 558, height: 132 }, piece: { x: 21, y: 705, height: 90 },
  };
  for (const [section, referenceBounds] of Object.entries(reference)) {
    for (const [property, expected] of Object.entries(referenceBounds)) {
      expect(Math.abs(geometry[section][property] - expected), `${section}.${property}`).toBeLessThanOrEqual(5);
    }
  }
  expect(geometry.scanner.y).toBe(geometry.history.y);
  expect(geometry.scanner.height).toBe(geometry.history.height);
  await testInfo.attach('coleta-geometria-referencia', { body: JSON.stringify(geometry), contentType: 'application/json' });

  await page.mouse.move(1478, 2);
  await workstation.screenshot({ path: testInfo.outputPath('coleta-referencia-1416-claro.png'), animations: 'disabled' });
  await page.evaluate(() => {
    localStorage.setItem('theme', 'dark');
    window.dispatchEvent(new CustomEvent('theme-change', { detail: 'dark' }));
  });
  await expect(page.locator('html')).toHaveClass(/(?:^|\s)dark(?:\s|$)/);
  await workstation.screenshot({ path: testInfo.outputPath('coleta-referencia-1416-escuro.png'), animations: 'disabled' });

  const pieceDetails = selectedPiece.getByLabel('Peça selecionada, abrir detalhes', { exact: true });
  await pieceDetails.click();
  await expect(selectedPiece.getByRole('button', { name: 'Reprovar Peça', exact: true })).toBeVisible();
  await pieceDetails.click();
  await expect(selectedPiece.getByRole('button', { name: 'Reprovar Peça', exact: true })).toBeHidden();
  await selectedPiece.getByRole('button', { name: 'Rastreabilidade', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Histórico de Rastreabilidade MES', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Histórico de Rastreabilidade MES', exact: true })).toBeHidden();

  await workstation.getByRole('button', { name: 'Carregar mais', exact: true }).click();
  await expect(history.getByText('Travessa', { exact: true })).toBeVisible();
  await workstation.getByLabel('Status das leituras', { exact: true }).selectOption('rejected');
  await expect(history.locator('tbody tr')).toHaveCount(1);
  await expect(history.getByText('Frente de gaveta', { exact: true })).toBeVisible();
  await history.getByRole('button', { name: 'Ver leitura 58024174', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Detalhes da leitura', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await workstation.getByRole('button', { name: 'Mais filtros', exact: true }).click();
  await expect(page.getByLabel('Período das leituras', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Mais filtros de leitura' })).toBeHidden();
  await workstation.getByRole('button', { name: 'Modo Foco', exact: true }).click();
  const focusMode = page.getByTestId('collection-fullscreen-kiosk');
  await expect(focusMode).toBeVisible();
  await expect(focusMode.locator('.lf-production-input')).toBeFocused();
  await focusMode.getByRole('button', { name: 'Sair do foco', exact: true }).click();
  await expect(focusMode).toBeHidden();
  await expect(scanner).toBeFocused();
});

test('múltiplas estações isolam contexto, sincronizam lotes e não duplicam fatos sob concorrência', async ({ browser, baseURL }) => {
  const backend = createSharedBackend();
  const corteContext = await browser.newContext({ baseURL, locale: 'pt-BR' });
  const bordoContext = await browser.newContext({ baseURL, locale: 'pt-BR' });

  try {
    await installBrowserObservers(corteContext);
    await installBrowserObservers(bordoContext);
    await installSupabaseMock(corteContext, backend, PERSONAS.corte, 'workstation-corte');
    await installSupabaseMock(bordoContext, backend, PERSONAS.bordo, 'workstation-bordo');

    const corteA = await corteContext.newPage();
    await trackRealtimeSubscriptions(corteA, backend, 'corte-a');
    await loginSystem(corteA, PERSONAS.corte);
    // Positive control: the same observer sees the global production channel
    // on the dashboard before proving that collection releases it.
    await expect.poll(() => backend.state.realtimeJoins.filter(join => join.station === 'corte-a'
      && /^realtime:production-realtime-sync/.test(join.topic)).length).toBeGreaterThan(0);
    const corteScannerA = await loginOperator(corteA, PERSONAS.corte);

    // Uma segunda aba do mesmo perfil compartilha device/localStorage/IndexedDB,
    // mas mantém uma sessão operacional própria em sessionStorage.
    const corteB = await corteContext.newPage();
    await trackRealtimeSubscriptions(corteB, backend, 'corte-b');
    const corteScannerB = await loginOperator(corteB, PERSONAS.corte);

    const bordo = await bordoContext.newPage();
    await trackRealtimeSubscriptions(bordo, backend, 'bordo');
    await loginSystem(bordo, PERSONAS.bordo);
    const bordoScanner = await loginOperator(bordo, PERSONAS.bordo);

    await Promise.all([
      expectLot(corteA, PERSONAS.corte.activeContext),
      expectLot(corteB, PERSONAS.corte.activeContext),
      expectLot(bordo, PERSONAS.bordo.activeContext),
    ]);

    // A confirmação de contexto é idempotente e pode ser repetida após uma
    // retomada/foco. A garantia relevante é que cada sessão distinta tenha o
    // posto certo confirmado pelo servidor.
    expect(new Set(backend.state.contextConfirmations.map((item) => item.p_session_token)).size).toBe(3);
    expect(new Set(backend.state.contextConfirmations.filter((item) => (
      item.p_cell_id === PERSONAS.corte.cellId && item.p_machine_id === PERSONAS.corte.machineId
    )).map((item) => item.p_session_token)).size).toBe(2);
    expect(new Set(backend.state.contextConfirmations.filter((item) => (
      item.p_cell_id === PERSONAS.bordo.cellId && item.p_machine_id === PERSONAS.bordo.machineId
    )).map((item) => item.p_session_token)).size).toBe(1);

    // Aguarda os efeitos de montagem/assinatura. O tráfego medido a seguir
    // pertence somente às decisões de coleta.
    await corteA.waitForTimeout(1_000);
    expect(backend.state.realtimeJoins.length).toBeGreaterThan(0);
    expect(collectionRealtimeSubscriptions(backend)).toEqual([]);
    const queriesBeforeCollection = { ...backend.state.queryCounts };

    const capturedAt = performance.now();
    await Promise.all([
      corteScannerA.fill(PERSONAS.corte.code),
      corteScannerB.fill(PERSONAS.corte.code),
      bordoScanner.fill(PERSONAS.bordo.code),
    ]);

    await expect.poll(async () => {
      const states = await Promise.all([feedbackState(corteA), feedbackState(corteB)]);
      return states.sort();
    }, { timeout: 5_000 }).toEqual(['APPROVED', 'DUPLICATED']);
    await expect.poll(() => feedbackState(bordo), { timeout: 5_000 }).toBe('APPROVED');
    expect(performance.now() - capturedAt).toBeLessThan(5_000);

    const corteAState = await feedbackState(corteA);
    const approvedCortePage = corteAState === 'APPROVED' ? corteA : corteB;
    const duplicatedCortePage = corteAState === 'DUPLICATED' ? corteA : corteB;
    for (const [stationPage, code] of [
      [corteA, PERSONAS.corte.code],
      [corteB, PERSONAS.corte.code],
      [bordo, PERSONAS.bordo.code],
    ]) {
      await expect(stationPage.getByText(code, { exact: true }).first()).toBeVisible();
    }
    await expectIntegrityMetric(approvedCortePage, 'Aprovado', 21);
    await expectIntegrityMetric(approvedCortePage, 'Pendente', 78);
    await expectIntegrityMetric(bordo, 'Aprovado', 21);
    await expectIntegrityMetric(bordo, 'Pendente', 78);
    await expect(bordo.locator('.lf-collection-workstation [data-shift-metric="produced_this_shift"]')).toContainText('22');
    await expect(duplicatedCortePage.locator('.lf-collection-workstation [data-shift-metric="produced_this_shift"]')).toContainText('21');
    await bordo.getByRole('button', { name: `Ver leitura ${PERSONAS.bordo.code}`, exact: true }).click();
    const reading = bordo.getByRole('dialog', { name: 'Detalhes da leitura', exact: true });
    await expect(reading.getByText('Etapa da leitura: Bordo', { exact: true })).toBeVisible();
    await expect(reading.getByText('Etapa atual da peça: Separação', { exact: true })).toBeVisible();
    await expect(bordoScanner).toBeDisabled();
    await bordo.keyboard.press('Escape');
    await expect(reading).toBeHidden();
    await expect(bordoScanner).toBeEnabled();

    // A aba que adquiriu o lock pode transportar o evento da aba irmã, mas
    // cada interface deve receber apenas a decisão de sua própria sessão.
    const [corteATerminals, corteBTerminals, bordoTerminals] = await Promise.all([
      corteA.evaluate(() => window.__collectionTerminalResults),
      corteB.evaluate(() => window.__collectionTerminalResults),
      bordo.evaluate(() => window.__collectionTerminalResults),
    ]);
    expect(corteATerminals).toEqual([expect.objectContaining({
      operator_session_id: 'corte-session-1',
    })]);
    expect(corteBTerminals).toEqual([expect.objectContaining({
      operator_session_id: 'corte-session-2',
    })]);
    expect(bordoTerminals).toEqual([expect.objectContaining({
      operator_session_id: 'bordo-session-3',
      state: 'APPROVED',
    })]);
    await expect.poll(() => approvedCortePage.evaluate(() => ({
      audio: window.__collectionApprovalAudioStarts,
      vibrations: window.__collectionVibrations,
    }))).toEqual({ audio: 1, vibrations: 1 });
    await expect.poll(() => duplicatedCortePage.evaluate(() => ({
      audio: window.__collectionApprovalAudioStarts,
      vibrations: window.__collectionVibrations,
    }))).toEqual({ audio: 0, vibrations: 0 });
    await expect.poll(() => bordo.evaluate(() => ({
      audio: window.__collectionApprovalAudioStarts,
      vibrations: window.__collectionVibrations,
    }))).toEqual({ audio: 1, vibrations: 1 });

    for (const stationPage of [corteA, corteB, bordo]) {
      await expect(stationPage.locator('[data-sonner-toast]').filter({
        hasText: /aguardando (registro|validação|processamento)/i,
      })).toHaveCount(0);
    }
    await corteA.waitForTimeout(1_000);
    expect(backend.state.queryCounts).toEqual(queriesBeforeCollection);

    const ingestedEvents = backend.state.ingested.flatMap((call) => call.envelope.events.map((event) => ({
      ...event,
      operatorSessionId: call.envelope.operator_session_id,
      deviceId: call.deviceId,
      browserProfile: call.browserProfile,
    })));
    expect(ingestedEvents).toHaveLength(3);
    expect(new Set(ingestedEvents.map((event) => event.client_event_id)).size).toBe(3);
    expect(backend.state.duplicateClientEventIds).toEqual([]);
    expect(backend.state.seenDomainReads).toEqual(new Set([
      `${PERSONAS.corte.cellName}:${PERSONAS.corte.code}`,
      `${PERSONAS.bordo.cellName}:${PERSONAS.bordo.code}`,
    ]));

    const corteEvents = ingestedEvents.filter((event) => event.browserProfile === 'workstation-corte');
    expect(corteEvents).toHaveLength(2);
    expect(new Set(corteEvents.map((event) => event.deviceId)).size).toBe(1);
    expect(new Set(corteEvents.map((event) => event.device_sequence)).size).toBe(2);
    expect(new Set(corteEvents.map((event) => event.operatorSessionId)).size).toBe(2);
    expect(backend.state.maxInFlightByProfile.get('workstation-corte')).toBe(1);
    expect(backend.state.maxInFlight).toBeGreaterThanOrEqual(2);

    // A decisão imediata já mudou o cliente, mas a projeção do banco ainda
    // aponta o anterior. Até um GET iniciado depois do ACK deve preservá-lo.
    const immediateContext = { ...PERSONAS.corte.activeContext,
      active_lot_id: '10000000-0000-4000-8000-000000000503',
      active_lot_code: 'CLI-CORTE-IMEDIATO', customer_name: 'Cliente Imediato E2E' };
    backend.state.receiptContextByCell.set(PERSONAS.corte.cellName, immediateContext);
    await approvedCortePage.getByLabel('Identificação produtiva').fill('09950102');
    await expect.poll(() => feedbackState(approvedCortePage)).toBe('APPROVED');
    await expectLot(approvedCortePage, immediateContext);
    const snapshotsBeforeStaleGet = backend.state.queryCounts.snapshot;
    await approvedCortePage.getByRole('button', { name: 'Atualizar leituras', exact: true }).click();
    await expect.poll(() => backend.state.queryCounts.snapshot).toBeGreaterThan(snapshotsBeforeStaleGet);
    await expectLot(approvedCortePage, immediateContext);
    await expectIntegrityMetric(approvedCortePage, 'Aprovado', 22);

    // Troca autoritativa de lote após uma leitura já confirmada: o snapshot
    // atual deve superar o feedback local antigo nos modos normal e foco.
    const nextContext = {
      active_pcp_import_batch_id: '10000000-0000-4000-8000-000000000402',
      active_general_lot_code: 'GER-CORTE-02',
      active_lot_id: '10000000-0000-4000-8000-000000000502',
      active_lot_code: 'CLI-CORTE-02',
      customer_name: 'Cliente Corte Atualizado E2E',
      progress_percent: 5,
      source_client_event_id: 'newer-station-event',
      last_event_occurred_at: new Date().toISOString(),
    };
    backend.state.activeByCell.set(PERSONAS.corte.cellName, nextContext);
    const snapshotsBeforeContextSwitch = backend.state.queryCounts.snapshot;
    await corteA.bringToFront();
    await expect.poll(() => corteA.evaluate(() => document.visibilityState)).toBe('visible');
    await corteA.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => backend.state.queryCounts.snapshot, { timeout: 5_000 })
      .toBeGreaterThan(snapshotsBeforeContextSwitch);
    await expectLot(corteA, nextContext);
    await corteA.waitForTimeout(1_000);
    // Fullscreen can notify sibling tabs of visibility/focus changes. Those
    // tabs must reconcile independently; the focused station must not reload.
    const queriesBeforeKiosk = { ...backend.state.queryCountsByPage.get(corteA) };

    await corteA.getByRole('button', { name: /Modo Foco/i }).click();
    const kiosk = corteA.getByTestId('collection-fullscreen-kiosk');
    await expect(kiosk).toBeVisible();
    await expect(kiosk.getByText(nextContext.active_general_lot_code, { exact: true })).toBeVisible();
    await expect(kiosk.getByText(nextContext.active_lot_code, { exact: true })).toBeVisible();
    const indicators = corteA.getByRole('dialog', { name: 'Indicadores da coleta', exact: true });
    const kioskBanner = indicators.getByTestId('collection-lot-banner');
    await kiosk.getByRole('button', { name: 'Indicadores', exact: true }).click();
    await expect(kioskBanner).toContainText(nextContext.customer_name);
    await corteA.keyboard.press('Escape');
    await expect(indicators).toBeHidden();
    await corteA.waitForTimeout(1_000);
    expect(backend.state.queryCountsByPage.get(corteA)).toEqual(queriesBeforeKiosk);

    // Uma reconciliação compacta do mesmo lote pode omitir seus nomes; ela
    // continua atualizando as métricas sem apagar a identidade já confirmada.
    backend.state.activeByCell.set(PERSONAS.corte.cellName, {
      ...nextContext, active_general_lot_code: null, customer_name: null,
    });
    await kiosk.getByRole('button', { name: 'Histórico', exact: true }).click();
    const history = corteA.getByRole('dialog', { name: 'Histórico da coleta', exact: true });
    await history.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await expect.poll(() => backend.state.queryCountsByPage.get(corteA).snapshot).toBeGreaterThan(queriesBeforeKiosk.snapshot);
    await corteA.keyboard.press('Escape');
    await expect(history).toBeHidden();
    await kiosk.getByRole('button', { name: 'Indicadores', exact: true }).click();
    await expect(kioskBanner).toContainText(nextContext.active_general_lot_code);
    await expect(kioskBanner).toContainText(nextContext.active_lot_code);
    await expect(kioskBanner).toContainText(nextContext.customer_name);

    // O contexto da outra célula não sofre vazamento quando Corte troca lote.
    await expectLot(bordo, PERSONAS.bordo.activeContext);
    expect(collectionRealtimeSubscriptions(backend)).toEqual([]);
  } finally {
    await Promise.allSettled([corteContext.close(), bordoContext.close()]);
  }
});
