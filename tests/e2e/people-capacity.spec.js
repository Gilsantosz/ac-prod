import { expect, test } from "playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

// The entire Supabase HTTP boundary is intercepted. No real people, HR records,
// credentials, goals or production writes are used by this suite.
const ADMIN = "00000000-0000-4000-8000-000000000001";
const LSM = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const CS = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const DAY = "2026-10-05";
const NEXT_DAY = "2026-10-06";
const uuid = (value) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const routes = [
  ["pessoas-capacidade", "Pessoas e capacidade"],
  ["ferias", "Férias e planejamento"],
  ["calendario-pessoas", "Calendário de pessoas"],
  ["ausencias", "Ausências"],
  ["capacidade-turno", "Capacidade"],
];
const analysisRoute = ["pessoas-analise", "Análise de pessoas"];
const params = `?from=${DAY}&to=${DAY}`;

function seedSector(sectorId, name, count) {
  const cellId = sectorId === LSM ? uuid(100) : uuid(200);
  const cell = sectorId === LSM ? "Corte" : "Corte CS";
  const cells = [{ id: cellId, name: cell, active: true }];
  if (sectorId === LSM)
    cells.push({ id: uuid(101), name: "Bordo", active: true });
  const employees = Array.from({ length: count }, (_, index) => ({
    id: uuid((sectorId === LSM ? 300 : 600) + index),
    name: `Pessoa sintética ${name} ${String(index + 1).padStart(2, "0")}`,
    corporate_id: `SYNTHETIC-${name}-${index + 1}`,
    employer_id: uuid(900),
    active: true,
    revision: 1,
  }));
  const employments = employees.map((person, index) => ({
    id: uuid((sectorId === LSM ? 400 : 700) + index),
    employee_id: person.id,
    admission_date: "2024-01-02",
    termination_date: null,
    employer_id: uuid(900),
    status: "active",
    regime: "clt",
    validation_status: "validated",
    revision: 1,
  }));
  const schedules = employees.flatMap((person, index) =>
    [DAY, NEXT_DAY].map((date, dayIndex) => ({
      id: uuid((sectorId === LSM ? 1000 : 2000) + index * 2 + dayIndex),
      sector_id: sectorId,
      employee_id: person.id,
      employment_id: employments[index].id,
      cell_id: cellId,
      cell_name: cell,
      work_date: date,
      shift: "1º Turno",
      starts_at: `${date}T06:00:00-03:00`,
      ends_at: `${date}T14:00:00-03:00`,
      break_minutes: 0,
      break_intervals: [],
      revision: 1,
    })),
  );
  return {
    sector_id: sectorId,
    timezone: "America/Sao_Paulo",
    complete: true,
    updated_at: "2026-10-05T18:00:00.123456+00:00",
    config: { pilot_enabled: true, official_approvals_enabled: false },
    permissions: {
      view_capacity: true,
      manage_hr_records: true,
      manage_schedules: true,
      approve_vacations: false,
      export_capacity: true,
    },
    cells,
    employees,
    employments,
    employers: [
      {
        id: uuid(900),
        name: "Estabelecimento sintético",
        timezone: "America/Sao_Paulo",
      },
    ],
    calendars: [],
    allocations: [],
    schedules,
    skills: [],
    employee_skills: [],
    vacation_periods: [],
    vacations:
      sectorId === LSM
        ? employees.slice(0, 2).map((person, index) => ({
            id: uuid(3000 + index),
            employee_id: person.id,
            employment_id: employments[index].id,
            start_date: DAY,
            end_date: DAY,
            status: "approved",
            revision: 1,
          }))
        : [],
    absences:
      sectorId === LSM
        ? [
            {
              id: uuid(3100),
              employee_id: employees[2].id,
              employment_id: employments[2].id,
              type: "falta_parcial",
              starts_at: `${DAY}T06:00:00-03:00`,
              ends_at: `${DAY}T10:00:00-03:00`,
              status: "confirmed",
              revision: 1,
            },
          ]
        : [],
    capacity_models: [
      {
        id: uuid(sectorId === LSM ? 3200 : 3201),
        sector_id: sectorId,
        cell_id: cellId,
        cell_name: cell,
        shift: "1º Turno",
        metric_unit: "pieces",
        model_type: "linear",
        rate_per_labor_hour: sectorId === LSM ? "10" : "5",
        min_staff: 1,
        required_skill_ids: [],
        nominal_capacity: sectorId === LSM ? "1000" : "50",
        valid_from: "2026-07-01",
        valid_until: null,
        validation_status: "validated",
        calibration_source: "Estudo inteiramente sintético",
        revision: 3,
      },
    ],
    scenarios: [],
    operators: [],
    profiles: [],
    goals: [
      {
        id: uuid(sectorId === LSM ? 3300 : 3301),
        date: "2026-07-01",
        cell_name: cell,
        shift: "1º Turno",
        metric_unit: "pieces",
        target: sectorId === LSM ? 750 : 30,
        capacity: sectorId === LSM ? 1000 : 50,
        updated_at: "2026-07-01T00:00:00Z",
      },
    ],
  };
}

// Motor de capacidade (cap_*) sintético da página Capacidade: duas máquinas, T1 com uma ausência
// parcial na coladeira (gargalo) e T2 completo. Só leitura; qualquer comando cap_* é recusado.
const CAP_CUT = uuid(5101), CAP_EDGE = uuid(5102);
function seedCapacityEngine(sectorId) {
  const operators = [
    { id: uuid(5201), name: "Operador sintético corte", registration: "CAP-1", shift_code: "T1" },
    { id: uuid(5202), name: "Operador sintético bordo", registration: "CAP-2", shift_code: "T1" },
  ];
  const board = (date, shift) => {
    const absent = shift === "T1";
    return {
      date, shift_code: shift, pieces_per_cover: 380, bottleneck: "colagem",
      line_capacity: absent ? 1875 : 2500, line_covers: absent ? 4.93 : 6.58,
      stages: [
        { stage_code: "corte", available: 3000, nominal: 3000, machines: 1, fraction: 1, target: null },
        { stage_code: "colagem", available: absent ? 1875 : 2500, nominal: 2500, machines: 1, fraction: 1, target: 2200 },
      ],
      machines: [
        { machine_id: CAP_CUT, machine_name: "Seccionadora sintética", stage_code: "corte", coverage: 1, scheduled_minutes: 435, rate_per_hour: 500, rate_source: "tipo", efficiency: 0.85, available_capacity: 3000, nominal_capacity: 3000, target: null },
        { machine_id: CAP_EDGE, machine_name: "Coladeira sintética", stage_code: "colagem", coverage: absent ? 0.75 : 1, scheduled_minutes: 435, rate_per_hour: 400, rate_source: "maquina", efficiency: 0.85, available_capacity: absent ? 1875 : 2500, nominal_capacity: 2500, target: 2200 },
      ],
      suggestions: [],
    };
  };
  return {
    setup: {
      sector_id: sectorId,
      permissions: { view: true, manage: true, approve: true, configure: true },
      configured: true,
      settings: { pieces_per_cover: 380 },
      shift_templates: [
        { id: uuid(5001), code: "T1", name: "1º turno", starts: "06:00:00", ends: "14:00:00", breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 },
        { id: uuid(5002), code: "T2", name: "2º turno", starts: "14:30:00", ends: "22:30:00", breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 },
      ],
      machine_types: [],
      machines: [
        { machine_id: CAP_CUT, name: "Seccionadora sintética", cell_name: "Corte", unit: "pecas", configured: true },
        { machine_id: CAP_EDGE, name: "Coladeira sintética", cell_name: "Bordo", unit: "pecas", configured: true },
      ],
      operators,
      skills: [],
      staffing: [
        { id: uuid(5301), operator_id: operators[0].id, machine_id: CAP_CUT, shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null },
        { id: uuid(5302), operator_id: operators[1].id, machine_id: CAP_EDGE, shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null },
      ],
      proposal: { shift_templates: [], staffing: [] },
    },
    board,
    calendar: (from, to) => {
      const days = [];
      for (let day = new Date(`${from}T12:00:00Z`); day.toISOString().slice(0, 10) <= to; day.setUTCDate(day.getUTCDate() + 1))
        if (![0, 6].includes(day.getUTCDay()))
          for (const shift of ["T1", "T2"]) {
            const date = day.toISOString().slice(0, 10), row = board(date, shift);
            days.push({ date, shift_code: shift, line_capacity: row.line_capacity, nominal_line: 2500, target_line: 2200, bottleneck: "colagem" });
          }
      return { timezone: "America/Sao_Paulo", absences: [], days };
    },
  };
}

async function fixture(page, { manageHr = true, failGoals = false, sharedState, capacity = false } = {}) {
  const state = sharedState || {
    sectors: {
      [LSM]: seedSector(LSM, "LSM", 10),
      [CS]: seedSector(CS, "CS", 1),
    },
    requests: [],
    writes: [],
    failCommand: false,
    failGoals,
  };
  if (capacity && !state.capacity)
    state.capacity = Object.fromEntries(Object.keys(state.sectors).map((id) => [id, seedCapacityEngine(id)]));
  if (!manageHr) {
    for (const data of Object.values(state.sectors)) {
      data.permissions.manage_hr_records = false;
      data.permissions.manage_schedules = false;
      data.permissions.export_capacity = false;
      data.absences = data.absences.map((row) => ({
        ...row,
        type: "ausencia",
      }));
    }
  }
  const user = {
    id: ADMIN,
    email: "people.fixture@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: { provider: "email" },
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
  // An administrative role alone must not grant the independent HR permission.
  const profile = {
    ...user,
    name: "Administrador sintético",
    role: "admin",
    active: true,
    permissions: manageHr ? {manage_hr_records:true,manage_people_schedules:true} : {},
  };
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: ADMIN, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture-only`;
  const sectors = Object.values(state.sectors).map((data) => ({
    id: data.sector_id,
    name: data.sector_id === LSM ? "LSM" : "CS",
    cells: data.cells,
    active: true,
    updated_at: "fixture-1",
    operators: [],
    operator_ids: [],
    profile_ids: [ADMIN],
  }));
  // Mock Realtime as well as HTTP. Not calling connectToServer keeps every
  // Supabase WebSocket frame inside this synthetic fixture.
  await page.routeWebSocket("**://*.supabase.co/**", (socket) => {
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message));
      const reply = { status: "ok", response: {} };
      socket.send(
        JSON.stringify(
          Array.isArray(frame)
            ? [frame[0], frame[1], frame[2], "phx_reply", reply]
            : { ...frame, event: "phx_reply", payload: reply },
        ),
      );
    });
  });
  await page.route("**://*.supabase.co/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const name = url.pathname
      .split("/")
      .pop()
      .replace(/^ws_data_/, "");
    const info = request.headers()["x-client-info"];
    const sector = info?.startsWith("acprod-workspace/1/")
      ? info.slice(19)
      : null;
    const body = request.method() === "POST" ? request.postDataJSON() : null;
    state.requests.push({ name, sector, method: request.method(), body });
    const respond = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { "content-range": "0-0/1" },
        body: status === 204 ? "" : JSON.stringify(data),
      });
    if (url.pathname.includes("/auth/v1/")) {
      if (name === "token")
        return respond({
          access_token: token,
          refresh_token: "synthetic-refresh",
          token_type: "bearer",
          expires_in: 3600,
          user,
        });
      if (name === "user") return respond(user);
      return respond({}, 204);
    }
    if (name === "profiles")
      return respond(
        request.headers().accept?.includes("object+json") ? profile : [profile],
      );
    if (name === "list_sectors_v1") return respond(sectors);
    if (name === "get_sector_access_status_v1")
      return respond({ enforced: true, can_manage: true });
    if (name === "get_workspace_release_v1")
      return respond({ version: 1, scoped_relations: [] });
    if (name === "get_active_sector_context_v1")
      return respond(sectors.find((row) => row.id === body?.p_sector_id));
    if (name === "logout_operator_session") return respond({ success: true });
    if (url.pathname.includes("/functions/v1/"))
      return respond({ success: true });
    const data = state.sectors[sector];
    // Sem state.capacity o motor responde vazio (banco sem o motor): a página mostra "Em preparação".
    if (state.capacity && name === "get_capacity_engine_release_state")
      return respond({ schema_ready: true, migration_version: "20261211200000", release_version: "20261211_capacity_engine_absences_v3" });
    if (state.capacity && name.startsWith("cap_")) {
      const engine = state.capacity[sector];
      if (!engine) return respond({ message: "CAP_ACCESS_DENIED", code: "42501" }, 403);
      if (name === "cap_setup_state_v1") return respond(engine.setup);
      if (name === "cap_board_v1") {
        if (state.capacity.failBoard) return respond({ message: "Falha sintética ao calcular o turno", code: "XX000" }, 500);
        return respond(engine.board(body.p_date, body.p_shift_code));
      }
      if (name === "cap_calendar_v1") return respond(engine.calendar(body.p_from, body.p_to));
      state.writes.push({ sector, body, name });
      return respond({ message: "CAP_COMMAND_DENIED", code: "42501" }, 403);
    }
    if (name === 'get_hr_lsm_source_v1') return respond(state.source && sector===LSM ? {...state.source,archive:body.p_archive ? state.source.archive : null} : { sector_id: sector, available: false });
    if(name==='update_hr_lsm_planning_v1') {
      state.writes.push({sector,body});
      if(state.failCommand)return respond({message:'HR_STALE_REVISION',code:'40001'},409);
      if(!state.source||sector!==LSM)return respond({message:'HR_RESOURCE_OUTSIDE_SECTOR'},403);
      if(body.p_category){const row=state.source.data[body.p_category]?.find(r=>r.source_index===body.p_source_index);if(row)Object.assign(row,body.p_patch);}
      if(body.p_planning_active!==null)state.source.planning_active=body.p_planning_active;
      state.source.revision++;data.revision++;
      return respond({entity:'source_workbook',record:{id:state.source.id,sector_id:LSM,revision:state.source.revision,planning_active:state.source.planning_active},revision:data.revision});
    }
    if (["get_hr_workspace_v1", "get_people_control_workspace_v1"].includes(name)) {
      if (!data) return respond({ message: "synthetic sector required" }, 403);
      const result = structuredClone(data);
      delete result.goals;
      if (name === "get_people_control_workspace_v1") {
        result.control_mode = true;
        for (const key of ["vacation_periods", "calendars", "skills", "employee_skills", "scenarios", "import_batches"]) result[key] = [];
      }
      result.schedules = result.schedules.filter(
        (row) => row.work_date >= body.p_from && row.work_date <= body.p_to,
      );
      // The authorized vacation registry includes every date; pages apply their
      // own period view, while History must retain past and future records.
      result.absences = result.absences.filter(
        (row) =>
          row.starts_at.slice(0, 10) <= body.p_to &&
          (!row.ends_at || row.ends_at.slice(0, 10) >= body.p_from),
      );
      return respond(result);
    }
    if (name === "save_people_control_vacation_v1") {
      state.writes.push({ sector, body });
      if (state.failCommand) return respond({ message: "HR_STALE_REVISION", code: "40001" }, 409);
      if (!data || !(data.permissions.manage_hr_records || data.permissions.manage_schedules)) return respond({ message: "HR_COMMAND_DENIED", code: "42501" }, 403);
      const old = data.vacations.find(row => row.id === body.p_payload.id);
      const record = { ...(old || { id: uuid(9950 + state.writes.length), status: 'draft', revision: 0 }), ...body.p_payload, revision: (old?.revision || 0) + 1 };
      if (record.cancel) { record.status = 'cancelled'; record.control_confirmed = false; }
      if (record.approve) { record.status = 'approved'; record.control_confirmed = true; delete record.approve; }
      if (old) Object.assign(old, record); else data.vacations.push(record);
      return respond({ entity: 'vacation', record, revision: 1, request_id: body.p_request_id });
    }
    if (name === "hr_command_v1") {
      state.writes.push({ sector, body });
      if (state.failCommand)
        return respond({ message: "HR_STALE_REVISION", code: "40001" }, 409);
      if (!data || !data.permissions.manage_hr_records)
        return respond({ message: "HR_COMMAND_DENIED", code: "42501" }, 403);
      if (body.p_entity === "employee") {
        const old=data.employees.find(e=>e.id===body.p_payload.id);
        if(old) Object.assign(old,body.p_payload,{revision:old.revision+1});
        else data.employees.push({ id: uuid(9900), revision: 1, ...body.p_payload });
      }
      if (body.p_entity==='vacation' && body.p_operation==='cancel') {
        const old=data.vacations.find(v=>v.id===body.p_payload.id);
        if(old) Object.assign(old,{status:'cancelled',revision:old.revision+1});
      }
      if (body.p_entity === 'vacation' && ['save', 'transition'].includes(body.p_operation)) {
        const old = data.vacations.find(row => row.id === body.p_payload.id);
        if (old && old.revision !== body.p_expected_revision) return respond({ message: 'HR_STALE_REVISION', code: '40001' }, 409);
        const employment = data.employments.find(row => row.id === body.p_payload.employment_id);
        const record = { ...(old || { id: uuid(9940), sector_id: sector, status: 'draft', revision: 0, employee_id: employment?.employee_id }), ...body.p_payload, revision: (old?.revision || 0) + 1 };
        if (old) Object.assign(old, record); else data.vacations.push(record);
        data.revision++;
        return respond({ entity: 'vacation', record, revision: data.revision, request_id: body.p_request_id });
      }
      if(['capacity_model','scenario'].includes(body.p_entity)) {
        const rows=data[body.p_entity==='capacity_model'?'capacity_models':'scenarios'];
        const old=rows.find(row=>row.id===body.p_payload.id);
        if(old)Object.assign(old,body.p_payload,{revision:old.revision+1});
        else rows.push({id:uuid(9800),sector_id:sector,revision:1,...body.p_payload});
      }
      return respond({ success: true, revision: 1 });
    }
    if (name === "production_daily_goals") {
      if(state.goalGate) await state.goalGate;
      if (state.failGoals)
        return respond(
          { message: "synthetic goal read failure", code: "XX000" },
          500,
        );
      const to = url.searchParams.get("date")?.replace(/^lte\./, "");
      const rows = (data?.goals || []).filter((row) => !to || row.date <= to);
      const offset = Number(
        request.headers().range?.split("-")[0] ||
          url.searchParams.get("offset") ||
          0,
      );
      return respond(rows.slice(offset, offset + 1000));
    }
    if (name === "cells") return respond(data?.cells || []);
    if (url.pathname.includes("/rest/v1/"))
      return respond(
        request.headers().accept?.includes("object+json") ? {} : [],
      );
    return respond({});
  });
  await page.goto("login");
  await page.getByLabel(/E-mail Corporativo/i).fill(user.email);
  await page.getByLabel("Senha", { exact: true }).fill("SyntheticFixture123!");
  await page.getByRole("button", { name: /Entrar no Leo Flow/i }).click();
  await page
    .getByRole("button", { name: "Entrar no setor LSM", exact: true })
    .click();
  await expect(page.getByLabel("Trocar setor")).toHaveValue(LSM);
  return state;
}

async function openControlPage(page, route, query = params) {
  await page.goto(route + query);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: [...routes, analysisRoute].find(([path]) => path === route)[1],
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Carregando a base autorizada do setor...", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Não foi possível carregar pessoas e capacidade", {
      exact: true,
    }),
  ).toHaveCount(0);
  return page.locator("main.people-page");
}
async function openPeopleSection(page, title, content) {
  const summary = page.locator('main.people-page summary').filter({ hasText: title });
  const disclosure = summary.locator('..');
  // Closing another tab can start focus revalidation after the storage refresh.
  // Re-read the current disclosure after focus returns.
  await expect(async () => {
    await expect(summary).toBeVisible({ timeout: 500 });
    if (await disclosure.getAttribute('open') === null) await summary.click({ timeout: 1000 });
    await expect(disclosure).toHaveAttribute('open', '', { timeout: 250 });
    await expect(content || disclosure.locator(':scope > :not(summary)').first()).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 5000, intervals: [100, 250, 500] });
}
async function vacationAction(scope, name) {
  const disclosure=scope.locator('details.people-vacation-more-actions');
  if(await disclosure.count()){
    await expect(disclosure).toHaveCount(1);
    if(await disclosure.getAttribute('open')===null)await disclosure.locator(':scope > summary').click();
    await expect(disclosure).toHaveAttribute('open','');
    const action=disclosure.getByRole('button',{name,exact:true});
    await expect(action).toBeVisible();
    return action;
  }
  await scope.getByRole('button',{name:/^Mais ações de /}).click();
  const menu=scope.page().getByRole('menu',{name:/^Ações de /});
  await expect(menu).toBeVisible();
  const action=menu.getByRole('menuitem',{name,exact:true});
  await expect(action).toBeVisible();
  return action;
}
async function peopleNavigation(page, destination) {
  const navigation = page.getByRole('navigation', { name: 'Pessoas e capacidade' });
  // A navegação do módulo fica sempre visível (não há mais seção recolhida).
  await expect(navigation).toBeVisible();
  if (destination) await expect(navigation.getByRole('link', { name: destination, exact: true })).toBeVisible();
  return navigation;
}
async function navigatePeoplePage(page, name) {
  const navigation = await peopleNavigation(page, name);
  await navigation.getByRole('link', { name, exact: true }).click();
}
// Existing analytical scenarios explicitly open the secondary tools. The
// operational tests below use openControlPage and exercise the default UI.
async function openAnalysisPage(page, route, query = params) {
  const selected = new URLSearchParams(query);
  // A análise tem página própria; a Visão geral continua em /pessoas-capacidade.
  if (route === 'pessoas-capacidade') route = 'pessoas-analise';
  const main = await openControlPage(page, route, '?' + selected);
  if (route === 'calendario-pessoas') await page.getByRole('tab', { name: 'Ano completo', exact: true }).click();
  if (route === 'pessoas-analise' && await page.locator('summary').filter({ hasText: 'Cadastro, jornadas, vínculos e indicadores complementares' }).count()) {
    await openPeopleSection(page, 'Cadastro, jornadas, vínculos e indicadores complementares');
    await openPeopleSection(page, 'Indicadores, confiança e origem das decisões');
    if (selected.get('tab') === 'industrial') {
      await openPeopleSection(page, 'Planejamento industrial e integração com a produção');
      await openPeopleSection(page, 'Fonte LSM e referências do planejamento');
    }
  }
  return main;
}
const panel = (page, title) =>
  page
    .locator("section.people-panel:visible")
    .filter({ has: page.getByRole("heading", { name: title, exact: true, includeHidden: true }) });
const hrReads = (state) =>
  state.requests.filter((row) => ["get_hr_workspace_v1", "get_people_control_workspace_v1"].includes(row.name));
async function captureDesign(page, name) {
  const destination =
    process.env.PEOPLE_DESIGN_OUTPUT_DIR ||
    test.info().outputPath("people-design");
  await mkdir(destination, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: resolve(destination, `people-native-${name}-desktop.png`),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: resolve(destination, `people-native-${name}-mobile.png`),
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
}

test.describe("Pessoas e capacidade — integração nativa sintética", () => {
  test('reservas salvas no celular reaparecem no computador e no histórico completo do servidor', async ({page,browser}) => {
    await page.clock.setFixedTime(new Date('2026-10-27T12:00:00Z'));
    const state=await fixture(page),data=state.sectors[LSM];
    const [cleber,vivian,camila]=data.employees.slice(3,6);
    cleber.name='Cleber sintético';vivian.name='Vivian sintética';camila.name='Camila sintética';
    data.vacations=[
      {id:uuid(9801),employee_id:camila.id,employment_id:data.employments[5].id,start_date:'2025-12-22',end_date:'2026-01-04',status:'completed',revision:1},
      {id:uuid(9802),employee_id:camila.id,employment_id:data.employments[5].id,start_date:'2026-10-26',end_date:'2026-11-10',status:'approved',control_confirmed:true,historical_fact:true,source:'LSM-Ferias sintética',compliance_status:'pending',revision:1},
    ];
    await openControlPage(page,'ferias','?from=2026-10-01&to=2026-10-31&tab=history');
    await expect(page.getByLabel('De',{exact:true})).toHaveCount(0);
    await expect(panel(page,'Histórico de férias')).toContainText('22/12/2025');
    const mobileContext=await browser.newContext({viewport:{width:390,height:844},locale:'pt-BR',baseURL:test.info().project.use.baseURL});
    try {
      const mobile=await mobileContext.newPage();
      await mobile.clock.setFixedTime(new Date('2026-10-27T12:00:00Z'));
      await fixture(mobile,{sharedState:state});
      data.permissions.approve_vacations=true;
      await openControlPage(mobile,'ferias');
      for(const [person,start,days] of [[cleber,'2027-01-11','20'],[vivian,'2027-01-04','30']]) {
        await mobile.getByRole('button',{name:'Planejar férias',exact:true}).click();
        const editor=mobile.getByRole('dialog');
        await editor.getByLabel('Colaborador',{exact:true}).selectOption(person.id);
        await editor.getByLabel('Primeiro dia de férias').fill(start);
        await editor.getByLabel('Quantidade de dias corridos').fill(days);
        await expect(editor.getByRole('region',{name:'Prévia das férias na equipe'})).toBeVisible();
        await editor.getByRole('button',{name:'Salvar e aprovar',exact:true}).click();
        await expect(editor).toHaveCount(0);
      }
      // Each approval saves the dates and then records the approval.
      expect(state.writes).toHaveLength(4);
      await page.bringToFront(); await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      const history=panel(page,'Histórico de férias');
      await expect(history).toContainText('Cleber sintético');
      await expect(history).toContainText('Vivian sintética');
      await expect(history).toContainText('30/01/2027');
      await expect(history).toContainText('02/02/2027');
      const ongoingRow=history.locator('tbody tr').filter({hasText:'Camila sintética'}).filter({hasText:'26/10/2026'});
      await ongoingRow.getByRole('button',{name:'Visualizar',exact:true}).click();
      const ongoingDetails=page.getByRole('dialog',{name:'Férias · Camila sintética',exact:true});
      await expect(ongoingDetails).toContainText('Em andamento');
      await ongoingDetails.getByRole('button',{name:'Fechar',exact:true}).click();
      await expect(ongoingDetails).toHaveCount(0);
      await page.reload();
      await expect(panel(page,'Histórico de férias').locator('tbody tr')).toHaveCount(4);
      await mobile.getByRole('tab',{name:'Histórico',exact:true}).click();
      await expect(panel(mobile,'Histórico de férias')).toContainText('Cleber sintético');
      await expect(panel(mobile,'Histórico de férias')).toContainText('22/12/2025');
      await mobile.getByRole('tab',{name:'Em andamento',exact:true}).click();
      await expect(panel(mobile,'Férias em andamento')).toContainText('Camila sintética');
      await expect(panel(mobile,'Férias em andamento')).toContainText('Importadas · conferir');
    } finally {await mobileContext.close();}
  });

  test('vínculo salvo em outra aba atualiza equipe aberta e páginas já consultadas sem recarregar', async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-10-05T12:00:00Z'));
    const state=await fixture(page),data=state.sectors[LSM],second=data.employees[1];
    data.employees=data.employees.slice(0,1);
    // A equipe cadastrada fica na Visão geral (a página Capacidade usa a escala do motor, não o cadastro de RH).
    await openControlPage(page,'pessoas-capacidade');
    await expect(page.locator('.people-kpi').filter({hasText:'Equipe cadastrada'}).locator('strong')).toHaveText('1colaboradores');
    await navigatePeoplePage(page, 'Calendário');
    await openPeopleSection(page, /^Conflitos de férias ·/);
    await expect(page.getByRole('heading',{name:'Conflitos de férias · 0',exact:true})).toBeVisible();
    await navigatePeoplePage(page, 'Visão geral');
    await page.getByRole('tab',{name:'Colaboradores',exact:true}).click();
    await expect(panel(page,'Colaboradores')).not.toContainText(second.name);
    data.employees.push(second);
    const sender=await page.context().newPage();
    await sender.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Vínculo confirmado</title>'}));
    await sender.goto(new URL('confirmed-team-refresh',page.url()).href);
    await sender.evaluate(({sectorId})=>localStorage.setItem('leoflow:people-registry-refresh:v1',JSON.stringify({sectorId,profileId:'other-supervisor',nonce:crypto.randomUUID()})),{sectorId:LSM});
    await expect(panel(page,'Colaboradores')).toContainText(second.name);
    await sender.close();
    await page.bringToFront();
    await expect(page.locator('.people-kpi').filter({hasText:'Equipe cadastrada'}).locator('strong')).toHaveText('2colaboradores');
    await navigatePeoplePage(page, 'Calendário');
    await openPeopleSection(page, /^Conflitos de férias ·/);
    await expect(page.getByRole('heading',{name:'Conflitos de férias · 1',exact:true})).toBeVisible();
    expect(state.writes).toHaveLength(0);
  });

  for (const width of [1440,390]) test(`operational navigation ${width}: today, conflicts, automatic native capacity and distinct vacation stages`, async ({page},testInfo) => {
    await page.setViewportSize({width,height:1000});
    await page.clock.setFixedTime(new Date('2026-10-05T12:00:00Z'));
    const state=await fixture(page,{capacity:true});
    const designOutput = testInfo.outputPath('people-design');
    await mkdir(designOutput,{recursive:true});
    await openControlPage(page,'calendario-pessoas');
    await expect(page.locator('[aria-current="date"]')).toHaveAttribute('data-today','true');
    await openPeopleSection(page, /^Conflitos de férias ·/);
    const conflicts=panel(page,'Conflitos de férias · 1');
    await expect(conflicts).toBeVisible(); await expect(conflicts).toContainText('Pessoa sintética LSM 01 e Pessoa sintética LSM 02');
    await page.getByRole('button',{name:/Hoje ·/}).click();
    await expect(page.locator('[aria-current="date"]')).toBeVisible();
    await page.screenshot({path:resolve(designOutput,`calendario-${width}.png`),fullPage:true});
    // Capacidade do turno: o motor calcula a linha a partir da escala e das ausências do dia.
    await openControlPage(page,'capacidade-turno',`${params}&shift=T1`);
    await expect(page.getByText('Gargalo: Colagem de borda',{exact:true})).toBeVisible();
    await expect(page.getByRole('table',{name:'Máquinas do turno'})).toContainText('Coladeira sintética');
    expect(state.requests.filter(r=>r.name==='cap_board_v1').at(-1).body).toEqual({p_date:DAY,p_shift_code:'T1'});
    await page.screenshot({path:resolve(designOutput,`capacidade-${width}.png`),fullPage:true});
    await openControlPage(page,'ferias');
    await expect(page.getByRole('tab',{name:'Férias definitivas',exact:true})).toHaveAttribute('aria-selected','true');
    await page.getByRole('tab',{name:'Planejamentos',exact:true}).click();
    await expect(page.getByRole('tab',{name:'Planejamentos',exact:true})).toHaveAttribute('aria-selected','true');
    expect(state.writes).toHaveLength(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.screenshot({path:resolve(designOutput,`ferias-${width}.png`),fullPage:true});
  });

  test('ausências manuais mostram o histórico, o vínculo pendente e a origem sem duplicar gravações', async ({ page }) => {
    const state = await fixture(page);
    const data = state.sectors[LSM];
    const manual = { id:uuid(9901),source:'manual_daily_report',sector_id:LSM,source_report_date:DAY,source_edit_date:DAY,reported_name:'Nome do relatório sintético',employee_id:null,employment_id:null,identity_status:'pending',cell_id:data.cells[0].id,cell_name:'Corte',shift:'1º Turno',started_on:DAY,ended_on:NEXT_DAY,starts_at:`${DAY}T00:00:00-03:00`,ends_at:`${NEXT_DAY}T00:00:00-03:00`,type:'falta',interval_basis:'work_date',status:'confirmed',revision:1};
    data.absences.push(manual,{...manual,id:uuid(9902),employee_id:data.employees[3].id,reported_name:data.employees[3].name,identity_status:'linked',type:'falta_parcial',interval_basis:'reported_hours',reported_hours:2});
    await openControlPage(page,'ausencias');
    const table = panel(page,'Registros de ausência');
    const row = table.locator('tbody tr').filter({hasText:manual.reported_name});
    await expect(row).toContainText('Vínculo a conferir no relatório');
    await expect(row).toContainText('Relatório manual');
    const information=row.getByRole('button',{name:'Mais informações de '+manual.reported_name,exact:true});
    await information.click();
    const metadata=page.getByRole('dialog',{name:'Informações de '+manual.reported_name,exact:true});
    await expect(metadata).toContainText('Relatório manual · Revisão 1');
    await expect(metadata).toContainText('Corte · 1º Turno');
    await expect(metadata.getByRole('button',{name:/Editar|Salvar|Excluir/,includeHidden:true})).toHaveCount(0);
    await information.click();
    await expect(metadata).toHaveCount(0);
    await expect(row.getByRole('link',{name:'Abrir relatório de origem'})).toHaveAttribute('href',new RegExp(`date=${DAY}.*manual=1.*sector=${LSM}`));
    await expect(row.getByRole('button',{name:'Editar / encerrar',includeHidden:true})).toHaveCount(0);
    await expect(table).toContainText('2 h informadas');
    expect(state.writes).toHaveLength(0);
    await captureDesign(page,'manual-absences');
    data.absences = data.absences.filter(item=>item.id!==manual.id);
    await page.reload();
    await expect(table.getByText(manual.reported_name,{exact:true})).toHaveCount(0);
    expect(state.writes).toHaveLength(0);
    await openControlPage(page,'ausencias',`?from=${NEXT_DAY}&to=${NEXT_DAY}`);
    await expect(table.getByText('2 h informadas',{exact:false})).toHaveCount(0);
  });
  test('simula sem gravar, salva o planejamento futuro e reabre para edição', async ({ page }) => {
    const state = await fixture(page);
    await openControlPage(page, 'ferias');
    await page.getByText('Saldos e registros anteriores', {exact:true}).click();
    await page.getByRole('button', { name: 'Simulação detalhada', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Colaborador e vínculo', { exact: true }).selectOption(state.sectors[LSM].employments[3].id);
    await dialog.getByLabel('Primeiro dia de férias', { exact: true }).fill('2027-01-11');
    await dialog.getByLabel('Quantidade de dias corridos', { exact: true }).fill('14');
    await (await vacationAction(dialog,'Simular período sem gravar')).click();
    await expect(dialog.getByLabel('Quantidade de dias corridos',{exact:true})).toHaveValue('14');
    await expect(dialog.getByLabel('Último dia de gozo',{exact:true})).toHaveValue('2027-01-24');
    await expect(dialog.getByText('Impacto na equipe (simulação)',{exact:true})).toBeVisible();
    expect(state.writes).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Salvar planejamento', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].body).toMatchObject({ p_entity: 'vacation', p_operation: 'save', p_payload: { status: 'draft', start_date: '2027-01-11', end_date: '2027-01-24' } });
    await expect(page.getByRole('status').filter({ hasText: 'Planejamento salvo.' })).toBeVisible();
    await expect(page.getByLabel('De', { exact: true })).toHaveValue('2027-01-11');
    await (await vacationAction(page.locator('tbody tr').filter({hasText:state.sectors[LSM].employees[3].name}),'Editar agendamento')).click();
    await expect(dialog.getByLabel('Primeiro dia de férias', { exact: true })).toHaveValue('2027-01-11');
    await captureDesign(page, 'vacation-simulation');
    expect(state.writes).toHaveLength(1);
  });
  for (const width of [1440,390]) test(`compartilha matrícula na imagem, texto e calendário sem escrever durante a prévia · ${width}`, async ({page}) => {
    await page.clock.setFixedTime(new Date('2026-10-05T12:00:00Z'));
    await page.setViewportSize({width,height:1000});
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__vacationCopiedText = text; } } });
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async payload => { window.__vacationSharedText = payload.text; } });
    });
    const state = await fixture(page);
    const employee = state.sectors[LSM].employees[3];
    employee.corporate_id = '000123';
    await openControlPage(page, 'ferias');
    await page.getByRole('button', {name:'Planejar férias',exact:true}).click();
    const editor = page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Planejar férias',exact:true})});
    await editor.getByLabel('Colaborador',{exact:true}).selectOption(state.sectors[LSM].employees[3].id);
    await editor.getByLabel('Primeiro dia de férias').fill('2026-10-26');
    await editor.getByLabel('Quantidade de dias corridos').fill('16');
    await expect(editor).toContainText('10/11/2026');
    await expect(editor.getByRole('button',{name:'Salvar planejamento',exact:true})).toBeEnabled();
    await captureDesign(page,'vacation-simple-form');
    await editor.getByRole('button',{name:'Compartilhar',exact:true}).click();
    const calendar = page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Compartilhar datas e calendário',exact:true})});
    await expect(calendar.getByAltText(/^Calendário de férias de/)).toBeVisible();
    await expect(calendar.getByText('Matrícula: 000123', {exact:true})).toBeVisible();
    const svg = decodeURIComponent(await calendar.getByAltText(/^Calendário de férias de/).getAttribute('src'));
    expect(svg).toContain('Matrícula: 000123');
    await captureDesign(page,'vacation-share-calendar');
    await page.setViewportSize({width,height:1000});
    await calendar.getByRole('button',{name:'Copiar datas',exact:true}).click();
    await expect(calendar.getByRole('status')).toHaveText('Datas copiadas.');
    expect(await page.evaluate(() => window.__vacationCopiedText)).toContain('Matrícula: 000123');
    await calendar.getByRole('button',{name:'Compartilhar imagem',exact:true}).click();
    await expect.poll(() => page.evaluate(() => window.__vacationSharedText)).toContain('Matrícula: 000123');
    const pngEvent = page.waitForEvent('download');
    await calendar.getByRole('button',{name:'Baixar imagem',exact:true}).click();
    const pngDownload = await pngEvent;
    const png = await readFile(await pngDownload.path());
    if (process.env.PEOPLE_DESIGN_OUTPUT_DIR) {
      await mkdir(process.env.PEOPLE_DESIGN_OUTPUT_DIR, {recursive:true});
      await pngDownload.saveAs(resolve(process.env.PEOPLE_DESIGN_OUTPUT_DIR, `vacation-shared-registration-${width}.png`));
    }
    expect(png.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(840); expect(png.readUInt32BE(20)).toBe(782);
    const icsEvent = page.waitForEvent('download');
    await calendar.getByRole('button',{name:'Baixar calendário (.ics)',exact:true}).click();
    const ics = await readFile(await (await icsEvent).path(),'utf8');
    expect(ics).toContain('DTEND;VALUE=DATE:20261111');
    expect(ics.replace(/\r\n /g,'')).toContain('Matrícula: 000123');
    expect(state.writes).toHaveLength(0);
    await calendar.getByRole('button',{name:'Fechar calendário',exact:true}).click();
    await editor.getByRole('button',{name:'Salvar planejamento',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].body.p_payload).toMatchObject({start_date:'2026-10-26',end_date:'2026-11-10',control_confirmed:false});
    const savedRow = page.locator(width < 768 ? '.md\\:hidden > .space-y-2' : 'tbody tr').filter({hasText:employee.name});
    await (await vacationAction(savedRow,'Compartilhar calendário')).click();
    await expect(page.getByRole('dialog').getByAltText(/^Calendário de férias de/)).toBeVisible();
    await expect(page.getByRole('dialog').getByText('Matrícula: 000123',{exact:true})).toBeVisible();
    expect(decodeURIComponent(await page.getByRole('dialog').getByAltText(/^Calendário de férias de/).getAttribute('src'))).toContain('Matrícula: 000123');
    expect(state.writes).toHaveLength(1);
  });
  test('corrige o início importado já passado sem carregar referências legais',async({page})=>{
    await page.clock.setFixedTime(new Date('2026-10-27T12:00:00Z'));
    const state = await fixture(page), data=state.sectors[LSM];
    data.vacations.push({id:uuid(9980),employee_id:data.employees[3].id,employment_id:data.employments[3].id,status:'approved',revision:1,start_date:'2026-10-19',end_date:'2026-11-03',historical_fact:true,source:'LSM-Ferias · datas efetivas reconciliadas, pendente de conferência',compliance_status:'pending',legal_validation:{}});
    await openControlPage(page,'ferias','?from=2026-10-01&to=2026-11-30');
    await page.getByRole('tab',{name:'Reservas da equipe',exact:true}).click();
    const row = page.locator('tbody tr').filter({hasText:data.employees[3].name});
    await expect(row).toBeVisible();
    await (await vacationAction(row,'Editar agendamento')).click();
    const editor = page.getByRole('dialog');
    await expect(editor.getByLabel('Quantidade de dias corridos')).toHaveValue('16');
    await editor.getByLabel('Primeiro dia de férias').fill('2026-10-26');
    await expect(editor).toContainText('10/11/2026');
    await editor.getByLabel('Motivo da correção').fill('Conferência sintética das datas importadas');
    await editor.getByRole('button',{name:'Salvar correção',exact:true}).click();
    await expect(editor).toHaveCount(0);
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].body.p_payload).toMatchObject({start_date:'2026-10-26',end_date:'2026-11-10'});
    expect(state.writes[0].body.p_payload).not.toHaveProperty('status');
    expect(state.requests.filter(item=>item.name==='get_hr_workspace_v1')).toHaveLength(0);
  });
  test('controle usa leitura leve, ausências carregam jornadas e capacidade consulta só o motor de capacidade', async ({page}) => {
    const state = await fixture(page,{capacity:true});
    for (const [route] of routes) {
      const before=state.requests.length;
      const main = await openControlPage(page, route);
      await peopleNavigation(page);
      await expect(main.getByRole('navigation', {name:'Pessoas e capacidade'})).toBeVisible();
      const reads=state.requests.slice(before);
      const full=reads.filter(row=>row.name==='get_hr_workspace_v1');
      if(route==='capacidade-turno'){
        // A página Capacidade lê só o motor (release, configuração e painel do dia), sem o cadastro de RH nem metas.
        await expect(page.getByText('Gargalo: Colagem de borda',{exact:true})).toBeVisible();
        expect(hrReads({requests:reads})).toHaveLength(0);
        expect(reads.filter(row=>row.name==='production_daily_goals')).toHaveLength(0);
        expect(reads.map(row=>row.name)).toEqual(expect.arrayContaining(['get_capacity_engine_release_state','cap_setup_state_v1','cap_board_v1']));
        expect(reads.filter(row=>row.name.startsWith('cap_')).every(row=>row.sector===LSM)).toBe(true);
        expect(reads.find(row=>row.name==='cap_board_v1').body.p_date).toBe(DAY);
      }else if(route==='ausencias'){
        expect(full).toHaveLength(1);
        expect(full[0]).toMatchObject({sector:LSM,body:{p_from:DAY,p_to:DAY}});
        expect(reads.filter(row=>row.name==='production_daily_goals')).toHaveLength(0);
      }else expect(full).toHaveLength(0);
    }
    expect(state.requests.filter(row => row.name === 'get_hr_workspace_v1')).toHaveLength(1);
    expect(hrReads(state).every(row => ['get_people_control_workspace_v1','get_hr_workspace_v1'].includes(row.name) && row.sector === LSM)).toBe(true);
    expect(state.writes).toHaveLength(0);
    await captureDesign(page, 'control-capacity');
    // A produção por máquina (metas e apontamentos) só é consultada quando a aba Máquinas abre.
    const beforeMachines=state.requests.length;
    await page.getByRole('tab',{name:'Produção por máquina',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Capacidade real por máquina',exact:true})).toBeVisible();
    await expect(page).toHaveURL(/aba=maquinas/);
    expect(hrReads({requests:state.requests.slice(beforeMachines)})).toHaveLength(0);
  });
  test('férias confirmadas no controle atualizam a cobertura e mantêm o calendário navegável', async ({page}) => {
    const state = await fixture(page);
    state.sectors[LSM].permissions.approve_vacations = true;
    await openControlPage(page, 'ferias');
    await page.getByRole('button', {name:'Planejar férias', exact:true}).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Colaborador', {exact:true}).selectOption(state.sectors[LSM].employees[3].id);
    await dialog.getByLabel('Primeiro dia de férias').fill(DAY);
    await dialog.getByLabel('Quantidade de dias corridos').fill('1');
    await dialog.getByRole('button', {name:'Salvar e aprovar',exact:true}).click();
    await expect(dialog).toHaveCount(0);
    expect(state.writes.at(-2).body.p_payload).toMatchObject({employee_id:state.sectors[LSM].employees[3].id,control_confirmed:true});
    expect(state.writes.at(-1).body.p_payload).toMatchObject({employee_id:state.sectors[LSM].employees[3].id,approve:true});
    expect(state.writes.at(-2).body.p_payload.status).toBeUndefined();
    await openControlPage(page, 'pessoas-capacidade');
    await expect(page.locator('.people-kpi').filter({hasText:'Maior saída por férias'}).locator('strong')).toHaveText('3colaboradores');
    await expect(page.locator('.people-kpi').filter({hasText:'Menor equipe prevista'}).locator('strong')).toHaveText('7colaboradores');
    await navigatePeoplePage(page, 'Calendário');
    await expect(page.getByRole('tab', {name:'Mês',exact:true})).toHaveAttribute('aria-selected','true');
    await expect(page.getByRole('heading',{name:'Calendário de pessoas',exact:true})).toBeVisible();
    expect(state.sectors[LSM].vacations.at(-1).status).toBe('approved');
  });
  for(const route of ['pessoas-capacidade'])test(`${route} permanece visível quando referências chegam antes das metas`,async({page})=>{
    const state=await fixture(page);let releaseGoals;
    state.goalGate=new Promise(resolve=>{releaseGoals=resolve;});
    state.source={sector_id:LSM,available:true,id:uuid(9901),revision:1,planning_active:true,planning_controls_enabled:true,metadata:{sheet_count:1,workbook_revision:6},confirmed_at:'2026-10-05T12:00:00Z',data:{capacity:[{source_index:1,celula:'Corte',cell_id:state.sectors[LSM].cells[0].id,turno:'Turno 1',metric_unit:'pieces',equipeideal:10,horasliquidasmes:176,oee:.85,produtividadepadraounidh:18}],scenarios:[]}};
    try {
      await openAnalysisPage(page,route,`${params}&tab=industrial`);
      await expect(page.getByRole('heading',{name:'Planejamento industrial vinculado às metas',exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'Base LSM completa e referências industriais',exact:true})).toBeVisible();
      delete state.goalGate;releaseGoals();
      await expect(panel(page,'Planejamento industrial vinculado às metas').getByRole('link',{name:'750',exact:true}).first()).toBeVisible();
      await expect(page.locator('main.people-page')).toBeVisible();
    } finally {delete state.goalGate;releaseGoals();}
  });
  test('edita referência, alterna meta coletiva/individual e pausa a base sem perder o cadastro',async({page})=>{
    const state=await fixture(page),data=state.sectors[LSM];
    data.allocations=data.employees.map((person,index)=>({id:uuid(2800+index),employee_id:person.id,employment_id:data.employments[index].id,sector_id:LSM,cell_id:data.cells[0].id,cell_name:'Corte',shift:'1º Turno',valid_from:'2026-07-01',revision:1}));
    state.source={sector_id:LSM,available:true,id:uuid(9901),revision:1,planning_active:true,planning_controls_enabled:true,metadata:{sheet_count:1,workbook_revision:6},confirmed_at:'2026-10-05T12:00:00Z',
      data:{capacity:[{source_index:1,celula:'Corte',turno:'Turno 1',equipeminima:3,equipeideal:10,equipemaxima:12,horasliquidasmes:176,oee:.85,produtividadepadraounidh:18}],scenarios:[]}};
    // Referências industriais são editadas na análise de pessoas (fonte LSM), não mais na página de capacidade.
    await openAnalysisPage(page,'pessoas-capacidade',`${params}&tab=industrial`);
    const sourcePanel=panel(page,'Base LSM completa e referências industriais');
    await sourcePanel.getByRole('button',{name:'Editar referência',exact:true}).click();
    await page.getByLabel('Unidade vinculada').selectOption('pieces');
    await page.getByLabel('Como a célula produz').selectOption('team');
    await page.getByLabel('Equipe de referência do grupo').fill('9');
    await page.getByLabel('Produção por hora da equipe',{exact:true}).fill('100');
    await page.getByLabel('Distribuição da meta').selectOption('equal');
    await page.getByRole('button',{name:'Salvar referência',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(state.source.data.capacity[0]).toMatchObject({production_basis:'team',team_rate_per_hour:100,reference_team_size:9,goal_distribution:'equal',cell_id:data.cells[0].id});
    await page.getByRole('button',{name:'Ver metas por pessoa'}).click();
    await expect(page.getByRole('dialog')).toContainText('Meta da célula: 750');
    await expect(page.getByRole('dialog')).toContainText('Pessoa sintética LSM');
    await page.getByRole('button',{name:'Fechar',exact:true}).click();
    await sourcePanel.getByRole('button',{name:'Pausar referência',exact:true}).click();
    await expect(sourcePanel.getByRole('button',{name:'Ativar referência',exact:true})).toBeVisible();
    expect(state.source.data.capacity[0].active).toBe(false);
    await sourcePanel.getByRole('button',{name:'Ativar referência',exact:true}).click();
    await sourcePanel.getByRole('button',{name:'Pausar base no planejamento',exact:true}).click();
    await expect(sourcePanel.getByRole('button',{name:'Ativar base no planejamento',exact:true})).toBeVisible();
    expect(state.source.planning_active).toBe(false);
    await sourcePanel.getByRole('button',{name:'Ativar base no planejamento',exact:true}).click();
    await expect(sourcePanel.getByRole('button',{name:'Pausar base no planejamento',exact:true})).toBeVisible();
    expect(state.source.planning_active).toBe(true);
    await sourcePanel.getByRole('button',{name:'Editar referência',exact:true}).click();
    await page.getByLabel('Distribuição da meta').selectOption('collective');
    await page.getByRole('button',{name:'Salvar referência',exact:true}).click();
    await expect(page.getByRole('button',{name:'Ver metas por pessoa',includeHidden:true})).toHaveCount(0);
    expect(state.sectors[LSM].employees).toHaveLength(10);
  });
  test('endereços antigos de Capacidade e cobertura abrem a aba equivalente da página Capacidade',async({page})=>{
    const state=await fixture(page,{capacity:true});
    for(const [legacy,expected,tab] of [
      [`capacidade-pessoas${params}&tab=models&sector=${LSM}`,`/capacidade-turno?aba=configurar&sector=${LSM}`,'Configurar'],
      [`capacidade-pessoas${params}&tab=scenarios`,'/capacidade-turno?aba=configurar','Configurar'],
      [`capacidade-pessoas${params}&tab=coverage&editor=allocation`,'/capacidade-turno?aba=configurar','Configurar'],
      [`capacidade-pessoas${params}&tab=machines`,'/capacidade-turno?aba=maquinas','Produção por máquina'],
      [`capacidade-pessoas${params}&tab=coverage`,'/capacidade-turno','Painel do turno'],
    ]){
      await page.goto(legacy);
      await expect(page.getByRole('heading',{level:1,name:'Capacidade',exact:true})).toBeVisible();
      await expect.poll(()=>{const url=new URL(page.url());return url.pathname.replace(/^.*(\/capacidade-turno)$/,'$1')+url.search;}).toBe(expected);
      await expect(page.getByRole('tab',{name:tab,exact:true})).toHaveAttribute('aria-selected','true');
    }
    // O menu não oferece mais a página antiga.
    await expect(page.getByRole('navigation',{name:'Pessoas e capacidade'}).getByRole('link',{name:'Capacidade',exact:true})).toHaveAttribute('href',/\/capacidade-turno/);
    await expect(page.locator('a[href*="capacidade-pessoas"]')).toHaveCount(0);
    expect(state.writes).toHaveLength(0);
  });
  test('gráficos de rosca, barras, pizza e linha abrem o mesmo recorte e a base original é consultável', async ({page}) => {
    const state=await fixture(page);
    state.source={sector_id:LSM,available:true,id:uuid(9901),revision:1,metadata:{sheet_count:1,workbook_revision:6},confirmed_at:'2026-10-05T12:00:00Z',
      data:{capacity:[{celula:'Corte',turno:'Turno 1',equipeminima:3,equipeideal:5,horasliquidasmes:176,oee:0.85}],plans:[]},archive:[{name:'Cadastro',matrix:[['Somente dados sintéticos'],['Matrícula fictícia']]}]};
    await openAnalysisPage(page,'pessoas-capacidade');
    await expect(page.getByRole('img',{name:'Gráfico de rosca das situações de férias'})).toBeVisible();
    await expect(page.getByRole('group',{name:'Gráfico de barras da equipe por célula'})).toBeVisible();
    await expect(page.getByRole('img',{name:'Gráfico de colunas de férias por mês'})).toBeVisible();
    await page.getByRole('button',{name:'Pizza',exact:true}).click();
    await expect(page.getByRole('img',{name:'Gráfico de pizza da equipe por célula'})).toBeVisible();
    await page.getByRole('button',{name:'Linha',exact:true}).click();
    await expect(page.getByRole('img',{name:'Gráfico de linha de férias por mês'})).toBeVisible();
    await openPeopleSection(page, 'Fonte LSM e referências do planejamento');
    await page.getByRole('button',{name:'Consultar 1 abas'}).click();
    await expect(page.getByLabel('Aba original')).toHaveValue('Cadastro');
    await expect(page.getByRole('cell',{name:'Matrícula fictícia',exact:true})).toBeVisible();
    const monthLink = page.getByRole('link',{name:/10\/2026:/});
    await monthLink.focus();
    await monthLink.click();
    await expect(page).toHaveURL(/detail=outside/);
    await expect(page).toHaveURL(new RegExp(`sector=${LSM}`));
    await expect(page).toHaveURL(new RegExp(`from=${DAY}`));
  });
  test('exclusão confirma o cancelamento do plano e retira o colaborador do cadastro ativo', async ({page}) => {
    const state=await fixture(page),data=state.sectors[LSM];
    data.vacations.push({id:uuid(9902),employee_id:data.employees[0].id,employment_id:data.employments[0].id,start_date:DAY,end_date:DAY,status:'draft',revision:1});
    await openAnalysisPage(page,'ferias',`${params}&tab=planning`);
    await (await vacationAction(page.locator('tbody tr').filter({hasText:data.employees[0].name}),'Excluir planejamento')).click();
    expect(state.writes).toHaveLength(0);
    await page.getByRole('button',{name:'Confirmar exclusão'}).click();
    await expect(page.getByText('Nenhum período de férias nesta situação',{exact:false})).toBeVisible();
    expect(data.vacations.find(v=>v.id===uuid(9902)).status).toBe('cancelled');
    await openAnalysisPage(page,'pessoas-capacidade');
    const people=panel(page,'Colaboradores');
    await people.getByRole('button',{name:'Excluir colaborador'}).first().click();
    await page.getByRole('button',{name:'Confirmar exclusão'}).click();
    await expect(people.locator('tbody tr')).toHaveCount(9);
    await people.getByLabel('Mostrar excluídos / inativos').check();
    await expect(people.locator('tbody tr')).toHaveCount(10);
    expect(data.employees.filter(p=>p.active===false)).toHaveLength(1);
  });
  // The production CSP deliberately allows only known deployment projects.
  // This fully intercepted suite uses a fictitious project in CI; bypassing
  // that policy here lets the mock receive requests without relaxing the app.
  test.use({ serviceWorkers: "block", bypassCSP: true });
  // Each full native route restores the authenticated workspace before reading.
  // This allowance covers five sequential routes; assertions still wait on UI.
  test.setTimeout(90_000);

  test("dashboard abre evidências de cobertura com filtros, pessoas e restrições do mesmo recorte", async ({ page }) => {
    const state = await fixture(page);
    state.sectors[LSM].capacity_models[0].min_staff = 9;
    await openAnalysisPage(page, "pessoas-capacidade", `${params}&cell=Corte&shift=1%C2%BA+Turno`);
    const card = page.getByRole("link", { name: "Como está a cobertura?: ver detalhes e origem" });
    await expect(card).toContainText("Estimativa");
    await expect(card).toHaveAttribute("href", new RegExp(`detail=coverage`));
    await card.click();
    await expect(page.getByRole("heading", { name: "Como está a cobertura?", exact: true })).toBeVisible();
    const url = new URL(page.url());
    expect(url.searchParams.get("from")).toBe(DAY);
    expect(url.searchParams.get("to")).toBe(DAY);
    expect(url.searchParams.get("sector")).toBe(LSM);
    expect(url.searchParams.get("cell")).toBe("Corte");
    await page.getByRole("tab", { name: "Pessoas escaladas", exact: true }).click();
    await expect(page.locator("main.people-page")).toContainText("Pessoa sintética LSM 01");
    await expect(page.locator("main.people-page")).toContainText("Pessoa sintética LSM 10");
    await expect(page.locator("main.people-page")).toContainText("Sem horas disponíveis");
    await page.getByRole("tab", { name: "Restrições", exact: true }).click();
    await expect(page.locator("main.people-page")).toContainText("Pessoas disponíveis");
    await captureDesign(page, "dashboard-coverage");
    expect(state.writes).toHaveLength(0);
  });

  test("situações de férias abrem a aba correta e os atalhos de horizonte refazem a consulta", async ({ page }) => {
    const state = await fixture(page);
    await openAnalysisPage(page, "pessoas-capacidade");
    const approved = page.getByRole("link", { name: /Férias aprovadas.*ver registros/ });
    await expect(approved).toContainText("2");
    await approved.click();
    await page.getByRole("tab", { name: "Fontes e origem", exact: true }).click();
    const origin = page.getByRole("link", { name: /^Férias aprovadas: abrir origem/ });
    await expect(origin).toHaveAttribute("href", /tab=approved/);
    await origin.click();
    await expect(page.getByRole("tab", { name: "Férias definitivas", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(panel(page, "Férias definitivas").locator("tbody tr")).toHaveCount(2);
    await openAnalysisPage(page, "pessoas-capacidade");
    await page.getByLabel('Escolher período',{exact:true}).click();
    await page.getByRole("button", { name: "Hoje", exact: true }).click();
    await expect(page.getByRole('button',{name:'Hoje',exact:true})).toHaveCount(0);
    await page.getByLabel('Escolher período',{exact:true}).click();
    await expect(page.getByRole('button',{name:'Hoje',exact:true})).toHaveAttribute('aria-pressed','true');
    const from = new URL(page.url()).searchParams.get("from");
    expect(new URL(page.url()).searchParams.get("to")).toBe(from);
    await expect.poll(() => hrReads(state).some(row => row.body.p_from === from && row.body.p_to === from)).toBe(true);
    expect(state.writes).toHaveLength(0);
  });

  test("fontes sem escala e modelo ficam indisponíveis sem ocultar os cadastros conhecidos", async ({ page }) => {
    const state = await fixture(page);
    state.sectors[LSM].schedules = [];
    state.sectors[LSM].capacity_models = [];
    await openAnalysisPage(page, "pessoas-capacidade");
    await expect(page.getByRole("link", { name: "Pessoas cadastradas: ver registros" })).toContainText("10");
    await expect(page.getByRole("link", { name: "Como está a cobertura?: ver detalhes e origem" })).toContainText("Aguardando dados");
    await expect(page.getByRole("link", { name: "A previsão acompanha a realização?: ver detalhes e origem" })).toContainText("Aguardando dados");
    await page.getByRole("link", { name: "Quem está fora?: ver detalhes e origem" }).click();
    await expect(page.locator("main.people-page")).toContainText("Pessoa sintética LSM 01");
    expect(state.writes).toHaveLength(0);
  });

  test("link de outro setor não consulta sua base e cartões se adaptam ao celular", async ({ page }) => {
    const state = await fixture(page);
    // Quem tem acesso ao setor do link entra nele sozinho, sem confirmação.
    await openAnalysisPage(page, "pessoas-capacidade", `${params}&sector=${CS}`);
    await expect(page.getByLabel("Trocar setor")).toHaveValue(CS);
    await expect(page.getByText("O link pertence a outro setor", { exact: true })).toHaveCount(0);
    await page.getByLabel("Selecionar setor do painel").selectOption(LSM);
    await expect(page.getByLabel("Trocar setor")).toHaveValue(LSM, { timeout: 15000 });
    await openPeopleSection(page,'Indicadores, confiança e origem das decisões');
    await expect(page.getByRole("link", { name: "Pessoas cadastradas: ver registros" })).toContainText("10");
    await captureDesign(page, "dashboard");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".people-decision-registry-card")).toHaveCount(6);
    await expect(page.locator(".people-decision-card")).toHaveCount(6);
    expect(await page.locator("main.people-page").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(state.writes).toHaveLength(0);
  });

  test('o cabeçalho abre as ações e troca o setor sem misturar registros; filtro por UUID permanece legível', async ({ page }) => {
    const state = await fixture(page);
    await openAnalysisPage(page, 'pessoas-capacidade', `${params}&cell=${state.sectors[LSM].cells[0].id}`);
    await expect(page.getByLabel('Célula', { exact: true })).toHaveValue('Corte');
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Migrar base' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Referências e configurações' }).click();
    await expect(page.getByRole('heading', { name: 'Referências de pessoas', exact: true })).toBeVisible();
    await (await peopleNavigation(page, 'Análise')).getByRole('link', { name: 'Análise', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Análise de pessoas', exact: true })).toBeVisible();
    // The switch is refused while a save is still running; retry until it is accepted.
    await expect(async () => {
      await page.getByLabel('Selecionar setor do painel').selectOption(CS);
      await expect(page.getByLabel('Trocar setor')).toHaveValue(CS, { timeout: 3000 });
    }).toPass({ timeout: 30000 });
    await expect(page.getByLabel('Trocar setor')).toBeEnabled();
    // Open the team registry of the new sector before asserting its people.
    await navigatePeoplePage(page, 'Visão geral');
    await page.getByRole('tab', { name: 'Colaboradores', exact: true }).click();
    await expect(panel(page, 'Colaboradores')).toContainText('Pessoa sintética CS 01');
    await expect(panel(page, 'Colaboradores')).not.toContainText('Pessoa sintética LSM 01');
    expect(state.writes).toHaveLength(0);
  });

  test("as cinco rotas carregam os dados autorizados e a navegação preserva o período", async ({
    page,
  }) => {
    const state = await fixture(page);
    await openAnalysisPage(page, "pessoas-capacidade");
    const main = page.locator("main.people-page");
    await peopleNavigation(page);
    await expect(
      panel(page, "Colaboradores").getByRole("cell", {
        name: "Pessoa sintética LSM 01",
        exact: true,
      }),
    ).toBeVisible();
    for (const [route, heading] of routes.slice(1)) {
      const names = {ferias:'Férias', 'calendario-pessoas':'Calendário', ausencias:'Ausências', 'capacidade-turno':'Capacidade'};
      const link = main.getByRole('navigation', {name:'Pessoas e capacidade'}).getByRole("link", { name: names[route], exact: true });
      await expect(link).toHaveAttribute(
        "href",
        new RegExp(`/${route}.*from=${DAY}.*to=${DAY}`),
      );
    }
    await captureDesign(page, "overview");
    for (const [route] of routes.slice(1))
      await openAnalysisPage(
        page,
        route,
        route === "calendario-pessoas" ? "?year=2026" : params,
      );
    // Capacidade usa o motor de capacidade; as outras quatro páginas leem a base de pessoas.
    expect(hrReads(state).length).toBeGreaterThanOrEqual(4);
    expect(hrReads(state).every((row) => row.sector === LSM)).toBe(true);
    expect(state.writes).toHaveLength(0);
  });

  test("Capacidade mostra linha, gargalo e perda do turno e exporta PDF, Excel e CSV do mesmo painel", async ({
    page,
  }) => {
    const state = await fixture(page, { capacity: true });
    await openControlPage(page, "capacidade-turno", `${params}&shift=T1`);
    const metric = (label) => page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
    await expect(metric("Linha do turno")).toContainText("1.875");
    await expect(metric("Linha do turno")).toContainText("Gargalo: Colagem de borda");
    await expect(metric("Perda por ausências")).toContainText("625");
    await expect(metric("Máquinas descobertas")).toContainText("1 de 2");
    // O painel abre só com o que pede atenção; "Todas" mostra as duas máquinas do turno.
    const machineRows = page.getByRole("table", { name: "Máquinas do turno" }).getByRole("row");
    await expect(machineRows).toHaveCount(2);
    await page.getByRole("group", { name: "Quais máquinas mostrar" }).getByRole("button", { name: /Todas/ }).click();
    await expect(machineRows).toHaveCount(3);
    await captureDesign(page, "capacity");
    for (const [label, extension] of [["PDF — Relatório", "pdf"], ["Excel — Relatório editável", "xlsx"], ["CSV — Dados brutos", "csv"]]) {
      await page.getByRole("button", { name: /Exportar/ }).click();
      const download = page.waitForEvent("download");
      await page.getByRole("menuitem", { name: new RegExp(label) }).click();
      const file = await download;
      expect(file.suggestedFilename()).toBe(`leo-flow-${extension === "csv" ? "dados" : "relatorio"}-capacidade-${DAY}-${DAY}.${extension}`);
      if (extension === "csv") {
        const csv = await readFile(await file.path(), "utf8");
        expect(csv).toContain(`${DAY};T1;Coladeira sintética;Colagem de borda;Operador sintético bordo;0.75;400;taxa da máquina;1875;2500;625;Sim`);
      }
    }
    expect(state.writes).toHaveLength(0);
  });

  test("falha ao cadastrar conserva o formulário e a base; uma confirmação posterior recarrega o cadastro", async ({
    page,
  }) => {
    const state = await fixture(page);
    state.failCommand = true;
    await openAnalysisPage(page, "pessoas-capacidade");
    await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Novo colaborador', exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Nome completo", { exact: false })
      .fill("Pessoa nova inteiramente sintética");
    await dialog
      .getByLabel("Identificador corporativo de RH", { exact: true })
      .fill("SYNTHETIC-NEW");
    await dialog
      .getByLabel("Empregador / estabelecimento", { exact: false })
      .selectOption(uuid(900));
    await dialog.getByRole("button", { name: /Salvar/ }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Este registro mudou em outro acesso",
    );
    await expect(
      dialog.getByLabel("Nome completo", { exact: false }),
    ).toHaveValue("Pessoa nova inteiramente sintética");
    await expect(
      dialog.getByLabel("Identificador corporativo de RH", { exact: true }),
    ).toHaveValue("SYNTHETIC-NEW");
    expect(state.sectors[LSM].employees).toHaveLength(10);
    expect(state.writes).toHaveLength(1);
    const readsBefore = hrReads(state).length;
    state.failCommand = false;
    await dialog.getByRole("button", { name: /Salvar/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      panel(page, "Colaboradores").getByRole("cell", {
        name: "Pessoa nova inteiramente sintética",
        exact: true,
      }),
    ).toBeVisible();
    expect(hrReads(state).length).toBeGreaterThan(readsBefore);
    expect(state.writes[0].body.p_request_id).toBe(
      state.writes[1].body.p_request_id,
    );
    expect(state.writes.every((row) => row.sector === LSM)).toBe(true);
  });

  test("o calendário anual consulta o ano completo, troca de ano e navega dezembro para janeiro", async ({
    page,
  }) => {
    const state = await fixture(page);
    await openAnalysisPage(page, "calendario-pessoas", "?year=2026");
    await expect(
      page.getByRole("button", {
        name: /^\d{2}\/\d{2}\/2026, \d+ intervalos cadastrados$/,
      }),
    ).toHaveCount(365);
    expect(
      hrReads(state).some(
        (row) =>
          row.body.p_from === "2026-01-01" && row.body.p_to === "2026-12-31",
      ),
    ).toBe(true);
    await page.getByLabel("Ano", { exact: true }).fill("2027");
    await expect(
      page.getByRole("button", {
        name: /^\d{2}\/\d{2}\/2027, \d+ intervalos cadastrados$/,
      }),
    ).toHaveCount(365);
    await expect
      .poll(() =>
        hrReads(state).some(
          (row) =>
            row.body.p_from === "2027-01-01" && row.body.p_to === "2027-12-31",
        ),
      )
      .toBe(true);
    await page.getByRole("tab", { name: "Mês", exact: true }).click();
    await page.getByLabel("Mês do calendário").selectOption("12");
    await expect
      .poll(() =>
        hrReads(state).some(
          (row) =>
            row.body.p_from === "2027-12-01" && row.body.p_to === "2027-12-31",
        ),
      )
      .toBe(true);
    await page
      .getByRole("button", { name: "Próximo mês", exact: true })
      .click();
    await expect(page.getByLabel("Ano", { exact: true })).toHaveValue("2028");
    await expect(page.getByLabel("Mês do calendário")).toHaveValue("01");
    await expect
      .poll(() =>
        hrReads(state).some(
          (row) =>
            row.body.p_from === "2028-01-01" && row.body.p_to === "2028-01-31",
        ),
      )
      .toBe(true);
    await expect(
      page.getByRole("button", {
        name: /^\d{2}\/01\/2028, \d+ intervalos cadastrados$/,
      }),
    ).toHaveCount(31);
  });

  test("trocar LSM por CS remove as pessoas e a previsão LSM e consulta apenas o novo setor", async ({
    page,
  }) => {
    const state = await fixture(page);
    const cs=state.sectors[CS];
    const csDaySchedules=cs.schedules.filter(row=>row.work_date===DAY);
    expect(cs.employees).toHaveLength(1);
    expect(csDaySchedules).toHaveLength(1);
    expect(csDaySchedules[0]).toMatchObject({employee_id:cs.employees[0].id,break_minutes:0,break_intervals:[]});
    const csHours=(Date.parse(csDaySchedules[0].ends_at)-Date.parse(csDaySchedules[0].starts_at))/3_600_000;
    expect(csHours).toBe(8);
    expect(cs.capacity_models[0].rate_per_labor_hour).toBe('5');
    expect(csHours*Number(cs.capacity_models[0].rate_per_labor_hour)).toBe(40);
    await openAnalysisPage(page, "pessoas-capacidade");
    await expect(
      panel(page, "Colaboradores").getByRole("cell", {
        name: "Pessoa sintética LSM 01",
        exact: true,
      }),
    ).toBeVisible();
    const before = state.requests.length;
    await page.getByLabel("Trocar setor").selectOption(CS);
    await expect(page.getByLabel("Trocar setor")).toHaveValue(CS);
    // Sector changes clear record filters; reopen the explicit historical window
    // before asserting a forecast for this synthetic day.
    await openAnalysisPage(page, "pessoas-capacidade");
    await expect(
      panel(page, "Colaboradores").getByRole("cell", {
        name: "Pessoa sintética CS 01",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("main.people-page")).not.toContainText(
      "Pessoa sintética LSM",
    );
    const preview=panel(page,'Capacidade prevista e meta');
    const cellIndex=await preview.getByRole('columnheader',{name:'Célula',exact:true}).evaluate(element=>element.cellIndex);
    const forecastIndex=await preview.getByRole('columnheader',{name:'Capacidade prevista',exact:true}).evaluate(element=>element.cellIndex);
    const previewRow=preview.locator('tbody tr').first();
    await expect(previewRow.getByRole('cell').nth(cellIndex)).toHaveText(/^Corte CS\s*05\/10\/2026 · 1º Turno$/);
    await expect(previewRow.getByRole('cell').nth(forecastIndex)).toHaveText(/^40\s*peças$/);
    await expect(page.locator('.people-kpi').filter({hasText:'Horas disponíveis'}).locator('strong')).toHaveText('8h');
    expect(
      state.requests
        .slice(before)
        .filter((row) =>
          ["get_hr_workspace_v1", "production_daily_goals"].includes(row.name),
        )
        .every((row) => row.sector === CS),
    ).toBe(true);
    expect(state.writes).toHaveLength(0);
  });

  test("administrador sem autorização RH consulta as cinco páginas mas não recebe ações de edição", async ({
    page,
  }) => {
    const state = await fixture(page, { manageHr: false });
    for (const [route] of routes) {
      const main = await openAnalysisPage(
        page,
        route,
        route === "calendario-pessoas" ? "?year=2026" : params,
      );
      await peopleNavigation(page);
      await expect(main.getByRole('navigation', {name:'Pessoas e capacidade'})).toBeVisible();
      const rowMenus=main.getByRole('button',{name:/^Mais ações de /});
      for(let index=0;index<await rowMenus.count();index++){
        await rowMenus.nth(index).click();
        const menu=page.getByRole('menu',{name:/^Ações de /});
        await expect(menu).toBeVisible();
        await expect(menu.getByRole('menuitem',{name:/Editar|Excluir|Cancelar|Aprovar|Salvar/,includeHidden:true})).toHaveCount(0);
        await rowMenus.nth(index).click();
        await expect(menu).toHaveCount(0);
      }
      await expect(
        main.getByRole("button", {
          name: /Novo colaborador|Migrar base|Planejar férias|Registrar ausência|Simular cenário|Novo modelo|Editar|Novo vínculo|Nova jornada/,
          includeHidden: true,
        }),
      ).toHaveCount(0);
      await expect(main.getByRole('menuitem',{name:/Novo colaborador|Migrar base/,includeHidden:true})).toHaveCount(0);
    }
    expect(state.writes).toHaveLength(0);
  });

  test("trocar dia e turno consulta o painel daquele turno e voltar restaura o turno anterior sem cache vazio", async ({
    page,
  }) => {
    const state = await fixture(page, { capacity: true });
    await openControlPage(page, "capacidade-turno", `${params}&shift=T1`);
    const line = page.locator("dl > div").filter({ has: page.getByText("Linha do turno", { exact: true }) });
    await expect(line).toContainText("1.875");
    const shifts = page.getByRole("group", { name: "Turno do painel" });
    await shifts.getByRole("button", { name: "T2", exact: true }).click();
    await expect(line).toContainText("2.500");
    await expect(page.getByText("Turno completo", { exact: true })).toBeVisible();
    await shifts.getByRole("button", { name: "T1", exact: true }).click();
    await expect(line).toContainText("1.875");
    await page.getByLabel("Dia do painel", { exact: true }).fill(NEXT_DAY);
    await expect
      .poll(() => state.requests.filter((row) => row.name === "cap_board_v1").map((row) => row.body))
      .toEqual(expect.arrayContaining([{ p_date: DAY, p_shift_code: "T2" }, { p_date: NEXT_DAY, p_shift_code: "T1" }]));
    await expect(line).toContainText("1.875");
    expect(state.requests.filter((row) => row.name.startsWith("cap_")).every((row) => row.sector === LSM)).toBe(true);
  });

  test("falha no cálculo do turno avisa sem inventar números e a exportação fica bloqueada", async ({
    page,
  }) => {
    const state = await fixture(page, { capacity: true });
    state.capacity.failBoard = true;
    await openControlPage(page, "capacidade-turno", `${params}&shift=T1`);
    await expect(page.getByText("Não foi possível calcular o turno", { exact: true })).toBeVisible();
    await expect(page.locator("main.people-page")).toContainText("Falha sintética ao calcular o turno");
    await expect(page.getByText("Linha do turno", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Exportar/ })).toBeDisabled();
    expect(state.writes).toHaveLength(0);
  });
});

for (const width of [1440,390]) test('planeja grupo com trava e escolha individual de abono · '+width, async ({page}) => {
  await page.setViewportSize({width,height:1000});
  await page.clock.setFixedTime(new Date('2026-11-24T12:00:00Z'));
  const state=await fixture(page), data=state.sectors[LSM];
  data.vacations=[];data.absences=[];data.schedules=[];data.capacity_models=[];
  data.vacation_periods=data.employments.map((employment,index)=>({id:uuid(15000+index),employment_id:employment.id,
    acquisition_start:'2025-01-01',acquisition_end:'2025-12-31',concession_end:'2027-12-31',
    entitlement_days:30,available_days:30,validation_status:'validated'}));
  await openControlPage(page,'ferias','?from=2027-01-01&to=2027-04-30&tab=planning');
  await page.getByRole('button',{name:'Planejar férias em grupo',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Simular e planejar férias em grupo'});
  await expect(dialog).toBeVisible();
  const ana=data.employees[3],bia=data.employees[4];
  for(const employee of [ana,bia]) await dialog.getByRole('checkbox',{name:employee.name+' · '+employee.corporate_id,exact:true}).check();
  await dialog.getByRole('button',{name:'Sugerir datas para os selecionados'}).click();
  const first=dialog.getByRole('group',{name:ana.name,exact:true}), second=dialog.getByRole('group',{name:bia.name,exact:true});
  await expect(first.getByLabel('Dias de descanso')).toHaveValue('30',{timeout:30000});
  expect(state.writes).toHaveLength(0);
  await first.getByLabel('Dias de descanso').fill('20');
  await expect(first.getByText('O colaborador quer vender os 10 dias restantes de férias?')).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Salvar planejamentos',exact:true})).toBeDisabled();
  await first.getByLabel('Sim, quer vender').check();
  await second.getByLabel('Dias de descanso').fill('0');
  await first.getByLabel('Início sugerido').fill('2027-04-20');
  await expect(first.getByText('Todo o descanso deve ficar dentro do período permitido.')).toBeVisible();
  await first.getByLabel('Início sugerido').fill('2027-02-01');
  await dialog.getByRole('button',{name:'Atualizar impacto conjunto'}).click();
  await expect(dialog.getByRole('region',{name:'Impacto conjunto'})).toBeVisible({timeout:30000});
  await expect(dialog.getByText('Estimativa produtiva pendente.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  await dialog.getByRole('button',{name:'Salvar planejamentos',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].body.p_payload).toMatchObject({employment_id:data.employments[3].id,period_id:uuid(15003),start_date:'2027-02-01',end_date:'2027-02-20',abono_days:10,status:'draft'});
});
