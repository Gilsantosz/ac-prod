import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, CS } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
test.setTimeout(60000);
const native = (sector) => ({
  id:
    sector === LSM
      ? '10000000-0000-4000-8000-000000000001'
      : '10000000-0000-4000-8000-000000000002',
  sector_id: sector,
  native_key: 'retention_cut',
  name: 'Peças paradas · Corte',
  kind: 'retention',
  stage: 'cut',
  cell: '',
  threshold_minutes: 240,
  threshold_count: 1,
  window_minutes: 60,
  grace_days: 0,
  severity: 'warning',
  use_priority: false,
  active: true,
  revision: 1,
});
async function setup(page) {
  await page.route('**/*', (route) =>
    [
      '127.0.0.1',
      'localhost',
      'leoflow.net',
      'uozuzdfvnufsjsonswag.supabase.co',
    ].includes(new URL(route.request().url()).hostname)
      ? route.continue()
      : route.abort()
  );
  await page.routeWebSocket('**supabase.co**', (socket) => socket.close());
  await pcpFixture(page);
  const state = {
    rules: { [LSM]: [native(LSM)], [CS]: [native(CS)] },
    writes: [],
    diagnostics: 0,
    metricRules: [
      {
        id: '40000000-0000-4000-8000-000000000001',
        name: 'Queda de produtividade',
        trigger_type: 'efficiency_drop',
        threshold: 10,
        condition: 'drop',
        action_type: 'alert',
        recipient: 'Operadores',
        active: false,
      },
    ],
  };
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      name = url.pathname.split('/').pop(),
      sector = req.headers()['x-client-info']?.slice(19);
    const response = (data, count = 0) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'content-range': `0-0/${count}`,
          'access-control-expose-headers': 'content-range',
        },
        body: JSON.stringify(data),
      });
    if (name === 'get_mes_alert_configuration_v1')
      return response({
        complete: true,
        count: state.rules[sector]?.length || 0,
        rules: state.rules[sector] || [],
        rules_version: 'v' + sector,
      });
    if (name.replace(/^ws_data_/, '') === 'automation_rules') {
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON();
        state.writes.push({ body, sector, metric: true });
        state.metricRules = state.metricRules.map((r) => ({ ...r, ...body }));
      }
      return response(state.metricRules, state.metricRules.length);
    }
    if (name === 'mes_alert_rules') {
      const body = req.postDataJSON();
      state.writes.push({
        body,
        sector,
        revision: url.searchParams.get('revision'),
      });
      if (req.method() === 'PATCH')
        state.rules[sector] = state.rules[sector].map((r) =>
          r.id === url.searchParams.get('id')?.slice(3)
            ? { ...r, ...body, revision: r.revision + 1 }
            : r
        );
      else
        state.rules[sector].push({
          ...body,
          id: '30000000-0000-4000-8000-000000000001',
          native_key: null,
          revision: 1,
        });
      return response([{ id: body.id || 'saved' }]);
    }
    if (name === 'reconcile_mes_alert_config_batch_v1') {
      state.diagnostics++;
      return response({ success: true, detected_count: 0 });
    }
    if (name === 'current_profile_has_global_cell_access')
      return response(true);
    if (name === 'get_mes_diagnostic_pieces_v1')
      return response({ complete: true, count: 0, pieces: [] });
    if (
      [
        'production_lots',
        'promob_import_batches',
        'rework_orders',
        'production_collection_events',
        'production_stage_readings',
        'replacement_orders',
      ].includes(name)
    )
      return response([], 0);
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  await page.goto('configuracoes?tab=alerts');
  await expect(
    page.getByRole('button', { name: 'Editar Peças paradas · Corte' })
  ).toBeVisible();
  return state;
}
test('a configuração edita, pausa, reativa, cria regras e mantém LSM independente de CS', async ({
  page,
}) => {
  const state = await setup(page);
  await expect(
    page.getByRole('heading', { name: 'Regras MES · LSM' })
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Editar Peças paradas · Corte' })
    .click();
  await expect(page.getByLabel('Condição')).toBeDisabled();
  await page.getByText('Parâmetros avançados',{exact:true}).click();
  await page.getByLabel('Tempo limite (minutos)').fill('180');
  await page.getByRole('button', { name: 'Salvar regra', exact: true }).click();
  await expect(page.getByText(/mais de 180 min/)).toBeVisible();
  expect(state.writes[0].revision).toBe('eq.1');
  await page
    .getByRole('button', { name: 'Pausar Peças paradas · Corte' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Ativar Peças paradas · Corte' })
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Ativar Peças paradas · Corte' })
    .click();
  await page.getByRole('button', { name: 'Nova regra', exact: true }).click();
  await page
    .getByLabel('Nome da regra', { exact: true })
    .fill('Rejeições em 30 minutos');
  await page.getByLabel('Condição').selectOption('high_rejections');
  await page.getByLabel('Quantidade mínima').fill('3');
  await page.getByLabel('Período observado (minutos)').fill('30');
  await page.getByRole('button', { name: 'Salvar regra', exact: true }).click();
  await expect(
    page.getByRole('button', {name:'Editar Rejeições em 30 minutos', exact:true})
  ).toBeVisible();
  expect(state.rules[LSM]).toHaveLength(2);
  expect(state.rules[LSM][1].name).toBe('Rejeições em 30 minutos');
  expect(state.rules[LSM][1]).toMatchObject({
    threshold_count: 3,
    window_minutes: 30,
  });
  await page.getByRole('button', { name: 'Opções de Rejeições em 30 minutos' }).click();
  await page.getByRole('menuitem', { name: 'Editar regra', exact: true }).click();
  await page.getByLabel('Nome da regra', { exact: true }).fill('Rejeições revisadas');
  await page.getByRole('button', { name: 'Salvar regra', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Editar Rejeições revisadas', exact: true })).toBeVisible();
  expect(state.rules[LSM]).toHaveLength(2);
  expect(state.rules[LSM][1].name).toBe('Rejeições revisadas');
  await page.getByLabel('Trocar setor').selectOption(CS);
  await expect(
    page.getByRole('heading', { name: 'Regras MES · CS' })
  ).toBeVisible();
  await expect(page.getByText(/mais de 240 min/)).toBeVisible();
  await expect(
    page.getByRole('button', {name:'Editar Rejeições em 30 minutos', exact:true})
  ).toHaveCount(0);
});
test('o endereço dedicado abre a configuração e o formulário cabe no celular', async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto('automacoes');
  await expect(page).toHaveURL(/\/configuracoes\?tab=alerts$/);
  await expect(page.getByRole('tab', { name: 'Alertas e automações', exact: true })).toHaveAttribute('data-state', 'active');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Nova regra', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Editor da regra MES', exact: true });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('heading', { name: 'Nova regra de alerta', exact: true })).toBeVisible();
  await expect(editor.getByLabel('Tempo limite (minutos)')).toBeVisible();
  await expect(
    editor.getByRole('button', { name: 'Salvar regra', exact: true })
  ).toBeVisible();
  const width = await editor.evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(390);
  expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await editor.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(editor.getByRole('heading', { name: 'Nova regra de alerta', exact: true })).toHaveCount(0);
  await expect(editor.getByRole('heading', { name: 'Editar regra', exact: true })).toBeVisible();
  await expect(editor.getByLabel('Tempo limite (minutos)')).toHaveValue('240');
  expect(state.writes).toEqual([]);
});

test('editar uma automação existente mantém sua pausa e usa o cadastro atual', async ({
  page,
}) => {
  const state = await setup(page);
  await page
    .getByRole('tab', { name: 'Automações de apontamentos', exact: true })
    .click();
  await expect(
    page.getByRole('tab', { name: 'Automações de apontamentos', exact: true })
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByText('Queda de produtividade', { exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Editar Queda de produtividade', exact: true }).click();
  await page.getByLabel('Valor limite', { exact: true }).fill('12');
  await page
    .getByRole('button', { name: 'Salvar alterações', exact: true })
    .click();
  await expect.poll(() => state.metricRules[0].threshold).toBe(12);
  await expect(
    page.getByRole('button', { name: 'Ativar Queda de produtividade' })
  ).toBeVisible();
  expect(state.metricRules[0]).toMatchObject({ threshold: 12, active: false });
  expect(state.writes.find((w) => w.metric).body.active).toBeUndefined();
});

