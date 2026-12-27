import { peopleAdminDesignFixture } from './people-admin-design-fixture';
import { localNetworkFence } from './page-interactivity-fixture';
import { LSM, CS } from './pcp-fixture';
const uuid = value => `20000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
export async function block3AdminFixture(page, baseURL, theme) {
  const fence = await localNetworkFence(page, baseURL);
  const base = await peopleAdminDesignFixture(page, theme);
  const writes = [],
    unknownWrites = [];
  const allProfiles = [...base.profiles.map((row, index) => ({
    ...row,
    created_at: `2026-11-02T12:${String(10 - index).padStart(2, '0')}:00Z`
  })), ...Array.from({
    length: 9
  }, (_, index) => ({
    id: uuid(index + 1),
    name: `Conta sintética ${String(index + 1).padStart(2, '0')}`,
    email: `account${index}@example.test`,
    role: 'viewer',
    active: index !== 8,
    managed_cells: [base.cells[index % 3].name],
    permissions: {
      view_users: true
    },
    created_at: `2026-10-${String(index + 1).padStart(2, '0')}T12:00:00Z`
  }))];
  const profiles = allProfiles.slice(0, 6);
  const machines = [{
    id: uuid(30),
    name: 'Serra sintética 01',
    station_name: 'Corte 01',
    cell_id: base.cells[0].id,
    cell_name: base.cells[0].name,
    metric_unit: 'pieces',
    active: true
  }];
  const sectors = [{
    id: LSM,
    name: 'LSM',
    description: 'Linha de serragem e montagem do cenário de teste.',
    active: true,
    cells: base.cells,
    operators: base.operators,
    profile_ids: profiles.map(row => row.id),
    updated_at: '2026-11-01T12:00:00Z'
  }, {
    id: CS,
    name: 'CS',
    description: 'Centro de separação do cenário de teste.',
    active: true,
    cells: [],
    operators: [],
    profile_ids: [base.profiles[0].id],
    updated_at: '2026-11-01T12:00:00Z'
  }];
  const employers = [1, 2, 3].map(index => ({
    id: uuid(100 + index),
    name: `Empregador sintético ${index}`,
    establishment_name: index === 1 ? 'Unidade matriz' : `Unidade ${index}`,
    timezone: 'America/Sao_Paulo',
    corporate_registration: `Documento de teste ${index}`,
    validated: index !== 3,
    calendar_id: uuid(200 + index),
    revision: 1
  }));
  const snapshot = {
    sector_id: LSM,
    complete: true,
    revision: 1,
    config: {
      pilot_enabled: true,
      rules_homologated: false,
      calendar_homologated: false,
      balances_homologated: false,
      official_approvals_enabled: false,
      revision: 4
    },
    permissions: {
      view_capacity: true,
      manage_hr_records: true,
      manage_schedules: true,
      manage_configuration: true,
      approve_vacations: true
    },
    employers,
    calendars: [1, 2, 3].map(index => ({
      id: uuid(200 + index),
      name: `Calendário sintético ${index}`,
      timezone: 'America/Sao_Paulo',
      days: [],
      validation_status: index === 1 ? 'validated' : 'pending',
      revision: 1
    })),
    skills: [1, 2, 3].map(index => ({
      id: uuid(300 + index),
      name: `Competência sintética ${index}`,
      critical: index === 1,
      revision: 1
    })),
    employees: [],
    employee_skills: [],
    employments: [],
    allocations: [],
    schedules: [],
    vacations: [],
    vacation_periods: [],
    absences: [],
    capacity_models: [],
    scenarios: []
  };
  const json = (route, data, status = 200) => route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(data)
  });
  const receipt = (request, name, args) => writes.push({
    name,
    method: request.method(),
    sector: request.headers()['x-client-info'],
    args
  });
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(),
      url = new URL(request.url()),
      name = url.pathname.split('/').pop();
    const args = request.method() === 'POST' || request.method() === 'PATCH' ? request.postDataJSON() : null;
    if (name === 'record_client_activity_v1') return route.fallback();
    if (name === 'save_sector_v1') {
      receipt(request, name, args);
      const row = sectors.find(item => item.id === args.p_payload.id);
      if (!row || args.p_payload.expected_updated_at !== row.updated_at) return json(route, {
        message: 'SECTOR_EDIT_CONFLICT',
        code: '40001'
      }, 409);
      Object.assign(row, {
        name: args.p_payload.name,
        description: args.p_payload.description,
        active: args.p_payload.active,
        updated_at: '2026-11-02T12:00:00Z'
      });
      return json(route, row);
    }
    if (name === 'hr_command_v1') {
      receipt(request, name, args);
      if (args.p_entity !== 'employer' || args.p_operation !== 'save' || !args.p_request_id) return json(route, {
        message: 'Unsupported synthetic command'
      }, 403);
      const record = {
        ...args.p_payload,
        id: uuid(150),
        sector_id: LSM,
        revision: 1
      };
      snapshot.employers.push(record);
      return json(route, {
        sector_id: LSM,
        record
      });
    }
    if (name === 'production_machines' && request.method() === 'PATCH') {
      receipt(request, name, args);
      const row = machines.find(item => `eq.${item.id}` === url.searchParams.get('id'));
      if (!row) return json(route, {
        message: 'Machine not found'
      }, 404);
      Object.assign(row, args);
      return json(route, row);
    }
    if (!['GET', 'HEAD'].includes(request.method()) && !url.pathname.includes('/rpc/') || url.pathname.includes('/rpc/') && !/^(get_|list_|can_|has_|current_)/.test(name)) {
      unknownWrites.push({
        name,
        method: request.method()
      });
      return json(route, {
        message: 'Unknown fixture mutation blocked'
      }, 403);
    }
    if (name === 'profiles') return json(route, request.headers().accept?.includes('object+json') ? profiles[0] : url.searchParams.has('id') ? [profiles[0]] : profiles);
    if (name === 'production_machines') return json(route, machines);
    if (name === 'list_sectors_v1') return json(route, sectors);
    if (name === 'get_sector_options_v1') return json(route, {
      cells: base.cells,
      operators: base.operators,
      profiles
    });
    if (['get_people_control_workspace_v1', 'get_hr_workspace_v1'].includes(name)) return json(route, snapshot);
    return route.fallback();
  });
  await page.route('**/functions/v1/**', async route => {
    const request = route.request(),
      name = new URL(request.url()).pathname.split('/').pop(),
      args = request.postDataJSON();
    if (name === 'admin-users' && args.action === 'update_profile') {
      receipt(request, name, args);
      const row = profiles.find(item => item.id === args.userId);
      if (!row) return json(route, {
        success: false,
        error: 'Profile not found'
      }, 404);
      Object.assign(row, args.payload);
      return json(route, {
        success: true,
        user: row
      });
    }
    unknownWrites.push({
      name,
      args
    });
    return json(route, {
      success: false,
      error: 'Unknown fixture function blocked'
    }, 403);
  });
  return {
    writes,
    unknownWrites,
    fence,
    profiles,
    machines,
    sectors,
    snapshot,
    expandProfiles: () => {
      profiles.push(...allProfiles.slice(6));
      sectors[0].profile_ids = profiles.map(row => row.id);
    }
  };
}
export async function captureAdminReference(page, {
  output,
  reference,
  width,
  theme
}) {
  const scroller = page.getByTestId('app-content');
  await scroller.evaluate(node => {
    node.scrollTop = 0;
  });
  await page.mouse.move(0, 0);
  const metrics = await scroller.evaluate(node => ({
    height: node.clientHeight,
    contentHeight: node.scrollHeight,
    width: node.clientWidth,
    contentWidth: node.scrollWidth
  }));
  const prefix = `reference-${reference}-${width}-${theme}`;
  await page.screenshot({
    path: `${output}/${prefix}.png`,
    animations: 'disabled'
  });
  const segments = [{
    filename: `${prefix}.png`,
    scrollTop: 0
  }];
  for (let requested = Math.floor(metrics.height * .8); requested < metrics.contentHeight; requested += Math.floor(metrics.height * .8)) {
    const scrollTop = await scroller.evaluate((node, top) => {
      node.scrollTop = top;
      return node.scrollTop;
    }, requested);
    if (scrollTop === segments.at(-1).scrollTop) break;
    const filename = `${prefix}-scroll-${segments.length}.png`;
    await page.screenshot({
      path: `${output}/${filename}`,
      animations: 'disabled'
    });
    segments.push({
      filename,
      scrollTop
    });
    if (scrollTop + metrics.height >= metrics.contentHeight - 1) break;
  }
  await scroller.evaluate(node => {
    node.scrollTop = 0;
  });
  if (width < 700 && [2, 5].includes(reference)) {
    const table = page.locator(reference === 2 ? '.user-accounts-table-wrap' : '.b3-cells-table-scroll');
    if (await table.count()) {
      await table.scrollIntoViewIfNeeded();
      await table.evaluate(node => {
        node.scrollLeft = node.scrollWidth;
      });
      await page.screenshot({
        path: `${output}/${prefix}-table-actions.png`,
        animations: 'disabled'
      });
      await table.evaluate(node => {
        node.scrollLeft = 0;
      });
      await scroller.evaluate(node => {
        node.scrollTop = 0;
      });
    }
  }
  return {
    reference,
    metrics,
    segments
  };
}
