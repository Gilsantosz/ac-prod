import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SectorWorkspaceContext } from "@/components/sectors/sectorWorkspaceContext";
import PeopleOverview from "@/pages/people/PeopleOverview";
import VacationPlanning from "@/pages/people/VacationPlanning";
import PeopleCalendar from "@/pages/people/PeopleCalendar";
import Absences from "@/pages/people/Absences";
import PeopleRecordEditor from "./PeopleRecordEditor";
import { addCivilDays } from "@/lib/peopleCapacityDomain";
import { peoplePlanningWindow } from '@/lib/peopleDashboardNavigation';
import { civilToday } from './peoplePresentation';

const state = vi.hoisted(() => ({
  data: {},
  command: vi.fn(),
  refetch: vi.fn(),
  scope: {},
  queries: [],
}));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ SectorSwitcher: () => null }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => state.scope,
}));
vi.mock("@/hooks/usePeopleWorkspace", () => ({
  usePeopleWorkspace: (query) => {
    state.queries.push(query);
    return {
      data: state.data,
      command: state.command,
      refetch: state.refetch,
      isLoading: false,
      isSaving: false,
    };
  },
}));
vi.mock("@/hooks/usePeopleDashboardSources", () => ({
  usePeopleDashboardSources: () => ({ sources: { production: { state: "unavailable" }, pcp: { state: "unavailable" } }, refetch: vi.fn() }),
}));
vi.mock("@/components/people/PeopleCapacityExport", () => ({
  default: () => null,
}));
vi.mock("@/lib/peopleScenarios", () => ({ simulatePeopleScenario: vi.fn() }));
const permissions = {
  view_capacity: true,
  manage_schedules: true,
  manage_hr_records: true,
  approve_vacations: true,
};
const tree = (
  component,
  path = "/pessoas-capacidade?from=2026-10-01&to=2026-10-31",
) => <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[path]}>{component}</MemoryRouter></QueryClientProvider>;
beforeEach(() => {
  state.scope = {
    id: "lsm",
    name: "LSM",
    generation: 1,
    cells: [{ id: "cut", name: "Corte" }],
  };
  state.data = {
    sector_id: "lsm",
    permissions,
    config: { pilot_enabled: false, official_approvals_enabled: false },
    employees: [
      { id: "person", name: "Ana Silva", corporate_id: "RH-1", active: true },
    ],
    employments: [
      {
        id: "employment",
        employee_id: "person",
        admission_date: null,
        regime: null,
        validation_status: "pending",
      },
    ],
    allocations: [],
    schedules: [],
    vacation_periods: [],
    vacations: [],
    absences: [],
    capacity: {
      rows: [],
      totals: {},
      incomplete: true,
      issues: ["Escala pendente"],
    },
  };
  state.command.mockReset();
  state.refetch.mockReset();
  state.queries = [];
});
describe("native people screens", () => {
  it('exposes supervisor assignment only to administrators authorized by the server snapshot', async () => {
    state.data.permissions = { ...permissions, manage_supervisors: true };
    render(tree(<PeopleOverview />, '/pessoas-capacidade?view=team&from=2026-10-01&to=2026-10-31'));
    expect(screen.getAllByRole('button', { name: 'Vincular gestor de Ana Silva' })).toHaveLength(2);
  });
  it('keeps supervisor assignment unavailable to a supervisor even with HR editing permission', () => {
    state.data.permissions = { ...permissions, manage_supervisors: false };
    render(tree(<PeopleOverview />, '/pessoas-capacidade?view=team&from=2026-10-01&to=2026-10-31'));
    expect(screen.queryByRole('button', { name: /Vincular gestor/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Novo colaborador' })).not.toBeInTheDocument();
  });
  it.each([VacationPlanning, PeopleOverview])('shows a future confirmed vacation when opening directly on either device', (Component) => {
    const today = civilToday();
    const range = peoplePlanningWindow(today);
    const future = new Date(`${today}T12:00:00Z`); future.setUTCMonth(future.getUTCMonth() + 3); future.setUTCDate(11);
    const start = future.toISOString().slice(0, 10);
    state.data.vacations = [{ id: 'saved-on-pc', employee_id: 'person', employment_id: 'employment', start_date: start, end_date: addCivilDays(start, 19), status: 'draft', control_confirmed: true }];
    render(tree(<Component />, Component === VacationPlanning ? '/ferias' : '/pessoas-capacidade'));
    expect(state.queries.at(-1)).toMatchObject(range);
    expect(screen.getByLabelText('De')).toHaveValue(range.from);
    expect(screen.getByLabelText('Até')).toHaveValue(range.to);
    expect(screen.getAllByText('Ana Silva').length).toBeGreaterThan(0);
    if (Component === VacationPlanning) expect(screen.getByRole('tab', { name: 'Reservas da equipe' })).toHaveAttribute('aria-selected', 'true');
  });
  it('vindo da Capacidade, "Planejar férias" abre o planejamento com a pessoa ligada ao operador', async () => {
    state.data.employees[0].operator_id = 'op-ana';
    render(tree(<VacationPlanning />, '/ferias?novo=ferias&operator=op-ana&sector=lsm'));
    expect(await screen.findByLabelText('Colaborador', { selector: 'select' })).toHaveValue('person');
  });
  it('vindo da Capacidade com alguém fora da equipe, o planejamento avisa e não abre um cadastro vazio', async () => {
    const user = userEvent.setup();
    render(tree(<VacationPlanning />, '/ferias?novo=ferias&operator=op-outro&sector=lsm'));
    expect(await screen.findByText('Essa pessoa não está na equipe que você acompanha aqui')).toBeInTheDocument();
    expect(screen.queryByLabelText('Colaborador', { selector: 'select' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver as férias de toda a equipe' }));
    expect(screen.queryByText('Essa pessoa não está na equipe que você acompanha aqui')).not.toBeInTheDocument();
  });
  it('keeps complete vacation history static while cell, shift and person search still filter the authorized records', async () => {
    const user = userEvent.setup();
    state.data.allocations = [{ id: 'allocation', employee_id: 'person', employment_id: 'employment', cell_id: 'cut', cell_name: 'Corte', shift: '1º Turno', valid_from: '2000-01-01' }];
    state.data.vacations = [{ id: 'historical', employee_id: 'person', employment_id: 'employment', start_date: '2001-03-01', end_date: '2001-03-14', status: 'completed' }];
    render(tree(<VacationPlanning />, '/ferias?from=2001-03-01&to=2001-03-31&tab=history&employee=person'));
    expect(screen.getByText('Histórico completo', { exact: true })).toBeVisible();
    expect(screen.queryByLabelText('De', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Até', { exact: true })).not.toBeInTheDocument();
    expect(screen.getAllByText(/01\/03\/2001/).length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('Célula', { exact: true }), 'Corte');
    await user.selectOptions(screen.getByLabelText('Turno', { exact: true }), '1º Turno');
    expect(state.queries.filter(query => query.enabled !== false).at(-1)).toMatchObject({ ...peoplePlanningWindow(civilToday()), cell: ['Corte'], shift: ['1º Turno'] });
    await user.type(screen.getByLabelText('Pesquisar cadastros', { exact: true }), 'Ana');
    expect(screen.getAllByText(/01\/03\/2001/).length).toBeGreaterThan(0);
    await user.clear(screen.getByLabelText('Pesquisar cadastros', { exact: true }));
    await user.type(screen.getByLabelText('Pesquisar cadastros', { exact: true }), 'Outra pessoa');
    expect(screen.queryByText(/01\/03\/2001/)).not.toBeInTheDocument();
    expect(state.command).not.toHaveBeenCalled();
  });
  it('opens vacation actions outside the clipped panel and shares the original schedule without a command', async () => {
    const user = userEvent.setup();
    state.data.vacations = [{ id: 'plan', employee_id: 'person', employment_id: 'employment', start_date: '2026-10-10', end_date: '2026-10-23', status: 'draft', revision: 4 }];
    render(tree(<VacationPlanning />));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Mais ações de Ana Silva', exact: true })[0]);
    const menu = await screen.findByRole('menu', { name: 'Ações de Ana Silva', exact: true });
    expect(menu.closest('.people-panel')).toBeNull();
    expect(menu).toHaveAttribute('data-ui-layer', 'popup');
    await user.click(within(menu).getByRole('menuitem', { name: 'Compartilhar calendário', exact: true }));
    expect(await screen.findByRole('dialog', { name: 'Compartilhar datas e calendário', exact: true })).toBeVisible();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByText('Matrícula: RH-1', { exact: true })).toBeVisible();
    expect(state.command).not.toHaveBeenCalled();
  });
  it('keeps ongoing vacations on the fixed query range without ignored date controls or a date validation error', () => {
    render(tree(<VacationPlanning />, '/ferias?from=2001-01-01&to=2099-12-31&tab=ongoing'));
    expect(screen.getByText('Férias em andamento', { exact: true, selector: 'span' })).toBeVisible();
    expect(screen.queryByLabelText('De', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Até', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText('Escolha um intervalo válido de até 366 dias.')).not.toBeInTheDocument();
    expect(state.queries.filter(query => query.enabled !== false).at(-1)).toMatchObject({ ...peoplePlanningWindow(civilToday()), enabled: true });
    expect(state.command).not.toHaveBeenCalled();
  });
  it('preserves explicit date filters and restores the same planning horizon on demand', async () => {
    render(tree(<VacationPlanning />));
    expect(state.queries.at(-1)).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    await userEvent.click(screen.getByText('Orientações e atualização', { selector: 'summary' }));
    await userEvent.click(screen.getByRole('button', { name: 'Próximos 12 meses' }));
    expect(state.queries.filter(query => query.enabled !== false).at(-1)).toMatchObject(peoplePlanningWindow(civilToday()));
  });
  it.each([PeopleOverview, VacationPlanning, Absences, PeopleCalendar])("hides cached current-sector data and disables reads for a foreign-sector origin", (Component) => {
    render(tree(<Component />, "/pessoas-capacidade?from=2026-10-05&to=2026-10-21&sector=cs&tab=references"));
    // Sem acesso ao setor do link: nada do setor atual aparece e as leituras ficam desligadas.
    expect(screen.getByText("Este link é de um setor que você não acessa")).toBeInTheDocument();
    expect(screen.queryByText("Ana Silva")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo colaborador" })).not.toBeInTheDocument();
    expect(state.queries.at(-1).enabled).toBe(false);
  });
  it("troca sozinho para o setor do link quando o usuário tem acesso a ele", async () => {
    const changeSector = vi.fn(async () => {});
    render(<SectorWorkspaceContext.Provider value={{ sectors: [{ id: "lsm", name: "LSM" }, { id: "cs", name: "Corte e Serra" }], changeSector, switching: false, error: "" }}>
      {tree(<VacationPlanning />, "/ferias?from=2026-10-05&to=2026-10-21&sector=cs")}
    </SectorWorkspaceContext.Provider>);
    expect(await screen.findByText(/Abrindo o setor Corte e Serra/)).toBeInTheDocument();
    expect(changeSector).toHaveBeenCalledWith("cs");
    expect(changeSector).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Ana Silva")).not.toBeInTheDocument();
  });
  it("opens references within the people flow and preserves the date and cell filters", async () => {
    const user = userEvent.setup();
    render(
      tree(
        <PeopleOverview />,
        "/pessoas-capacidade?from=2026-10-05&to=2026-10-21&cell=cut",
      ),
    );
    // Configurações é uma aba visível da visão geral.
    await user.click(screen.getByRole("tab", { name: "Configurações" }));
    expect(
      await screen.findByRole("heading", { name: "Referências de pessoas" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Empregadores e estabelecimentos', exact: true })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Resumo da equipe" }));
    expect(
      screen.getByRole("heading", { name: "Pessoas e capacidade" }),
    ).toBeInTheDocument();
    expect(state.queries.at(-1)).toMatchObject({
      from: "2026-10-05",
      to: "2026-10-21",
      cell: "cut",
    });
  });
  it("applies suggested vacation dates to the real form and persists only after an explicit draft save", async () => {
    const user = userEvent.setup();
    state.data.employments[0] = {
      ...state.data.employments[0],
      regime: "CLT",
      validation_status: "validated",
      calendar_id: "calendar",
    };
    state.data.vacation_periods = [
      {
        id: "period",
        employment_id: "employment",
        acquisition_start: "2025-01-01",
        acquisition_end: "2025-12-31",
        concession_end: "2026-12-31",
        entitlement_days: 30,
        available_days: 30,
        reserved_days: 0,
        validation_status: "validated",
      },
    ];
    state.data.calendars = [
      {
        id: "calendar",
        revision: 1,
        validation_status: "validated",
        days: Array.from({ length: 31 }, (_, offset) => ({
          date: addCivilDays("2026-10-01", offset),
          is_workday: true,
          holiday: false,
          weekly_rest: false,
          compensatory_rest: false,
        })),
      },
    ];
    state.command.mockResolvedValue({ record: { revision: 1 } });
    render(
      <PeopleRecordEditor
        entity="vacation"
        preset={{
          employment_id: "employment",
          period_id: "period",
          start_date: "2026-10-01",
          end_date: "2026-10-05",
          notice_date: "2026-09-01",
        }}
        workspace={{ data: state.data, command: state.command }}
        filters={{ from: "2026-10-01", to: "2026-10-31" }}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Sugerir datas" }));
    await user.click(
      screen.getAllByRole("button", { name: "Usar no rascunho" })[1],
    );
    expect(screen.getByLabelText("Primeiro dia de gozo *")).toHaveValue(
      "2026-10-02",
    );
    expect(
      screen.getByLabelText("Último dia de gozo (inclusivo) *"),
    ).toHaveValue("2026-10-06");
    expect(state.command).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    await waitFor(() => expect(state.command).toHaveBeenCalled());
    expect(state.command.mock.calls[0][0]).toMatchObject({
      entity: "vacation",
      operation: "save",
      payload: {
        start_date: "2026-10-02",
        end_date: "2026-10-06",
        status: "draft",
      },
    });
    expect(state.command.mock.calls[0][0].payload).not.toHaveProperty("days");
  });
  it("keeps an unsuccessful save open, with its inputs and explicit server error", async () => {
    const user = userEvent.setup();
    state.command.mockRejectedValue(
      new Error("O vínculo mudou; confira a revisão atual."),
    );
    render(tree(<PeopleOverview />));
    await user.click(screen.getByRole("tab", { name: "Colaboradores" }));
    await user.click(screen.getByRole("button", { name: "Novo colaborador" }));
    await user.type(await screen.findByLabelText("Nome completo *"), "Bruno Pereira");
    await user.click(screen.getByRole("button", { name: "Salvar cadastro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O vínculo mudou",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Nome completo *")).toHaveValue(
      "Bruno Pereira",
    );
    expect(state.command).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: "employee",
        operation: "save",
        payload: expect.objectContaining({
          name: "Bruno Pereira",
          corporate_id: null,
        }),
      }),
    );
  });
  it("discards the old sector editor and its unsaved identity when the workspace changes", async () => {
    const user = userEvent.setup();
    const app = render(tree(<PeopleOverview />));
    await user.click(screen.getByRole("tab", { name: "Colaboradores" }));
    await user.click(screen.getByRole("button", { name: "Novo colaborador" }));
    await user.type(
      await screen.findByLabelText("Nome completo *"),
      "Cadastro do LSM",
    );
    state.scope = { id: "cs", name: "CS", generation: 2, cells: [] };
    state.data = {
      ...state.data,
      sector_id: "cs",
      employees: [],
      employments: [],
    };
    app.rerender(tree(<PeopleOverview />));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Ana Silva")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Colaboradores" }));
    await user.click(screen.getByRole("button", { name: "Novo colaborador" }));
    expect(screen.getByLabelText("Nome completo *")).toHaveValue("");
    expect(state.command).not.toHaveBeenCalled();
  });
  it("preserves a zero entitlement and never offers official approval while its gate is closed", async () => {
    const user = userEvent.setup();
    state.data.vacation_periods = [
      {
        id: "period",
        employment_id: "employment",
        acquisition_start: "2025-01-01",
        acquisition_end: "2025-12-31",
        entitlement_days: 0,
        available_days: 0,
        reserved_days: 0,
        validation_status: "validated",
      },
    ];
    state.data.vacations = [
      {
        id: "vacation",
        employment_id: "employment",
        period_id: "period",
        start_date: "2026-10-10",
        end_date: "2026-10-21",
        days: 12,
        status: "requested",
        revision: 1,
      },
    ];
    render(tree(<VacationPlanning />));
    await user.click(screen.getByText("Saldos e registros anteriores"));
    await user.click(screen.getByRole("button", { name: "Períodos aquisitivos" }));
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
    expect(screen.queryByText("30")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Solicitações anteriores" }));
    await user.click(screen.getAllByLabelText('Mais ações de Ana Silva')[0]);
    await user.click(
      screen.getAllByRole("menuitem", { name: "Alterar situação" })[0],
    );
    expect(
      within(await screen.findByRole("dialog")).queryByRole("option", {
        name: "Aprovar oficialmente",
      }),
    ).not.toBeInTheDocument();
    expect(state.command).not.toHaveBeenCalled();
  });
  it("omits absence categories and hides record actions from the operational view", () => {
    state.data.permissions = { view_capacity: true, manage_hr_records: false };
    state.data.absences = [
      {
        id: "absence",
        employment_id: "employment",
        type: "afastamento",
        starts_at: "2026-10-05T09:00:00Z",
        ends_at: null,
        status: "open",
        restricted_reason: "Dado médico restrito",
      },
    ];
    render(tree(<Absences />));
    expect(screen.getAllByText("Indisponibilidade").length).toBeGreaterThan(0);
    expect(screen.queryByText("Dado médico restrito")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Registrar ausência" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Editar / encerrar" }),
    ).not.toBeInTheDocument();
  });
  it("saves explicit business-zone instants and preserves preexisting additional breaks", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    state.command.mockResolvedValue({ id: "schedule" });
    state.data.allocations = [
      {
        id: "allocation",
        employment_id: "employment",
        cell_id: "cut",
        cell_name: "Corte",
        shift: "1º Turno",
        valid_from: "2026-10-01",
      },
    ];
    const record = {
      id: "schedule",
      revision: 3,
      allocation_id: "allocation",
      employment_id: "employment",
      cell_id: "cut",
      shift: "1º Turno",
      work_date: "2026-10-05",
      starts_at: "2026-10-05T09:00:00Z",
      ends_at: "2026-10-05T17:00:00Z",
      break_intervals: [
        { start: "2026-10-05T12:00:00Z", end: "2026-10-05T12:30:00Z" },
        { start: "2026-10-05T15:00:00Z", end: "2026-10-05T15:15:00Z" },
      ],
    };
    render(
      <PeopleRecordEditor
        entity="schedule"
        record={record}
        workspace={{ data: state.data, command: state.command }}
        onClose={onClose}
      />,
    );
    expect(screen.getByLabelText("Início da jornada *")).toHaveValue(
      "2026-10-05T06:00",
    );
    await user.click(screen.getByRole("button", { name: "Salvar cadastro" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const saved = state.command.mock.calls[0][0];
    expect(saved).toMatchObject({ entity: "schedule", expectedRevision: 3 });
    expect(Date.parse(saved.payload.starts_at)).toBe(
      Date.parse(record.starts_at),
    );
    expect(
      saved.payload.break_intervals.map((item) => [
        Date.parse(item.starts_at),
        Date.parse(item.ends_at),
      ]),
    ).toEqual(
      record.break_intervals.map((item) => [
        Date.parse(item.start),
        Date.parse(item.end),
      ]),
    );
    expect(saved.payload.revision).toBeUndefined();
    expect(saved.payload.break_minutes).toBe(45);
  });
  it("uses annual data and exposes clickable navigation for the wide employee calendar", async () => {
    const user = userEvent.setup();
    render(tree(<PeopleCalendar />, "/calendario-pessoas?year=2026"));
    await user.click(screen.getByRole("tab", { name: "Ano completo" }));
    expect(state.queries.filter(query => query.enabled).at(-1)).toMatchObject({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(
      screen.getByRole("button", {
        name: "01/01/2026, 0 intervalos cadastrados",
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("tab", { name: "Faixa por colaborador" }),
    );
    expect(
      screen.getByRole("button", { name: "Mover calendário para a direita" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Mover calendário para a esquerda" }),
    ).toBeInTheDocument();
  });
  it("filters and edits explicit operator/profile UUID links without using credentials or name matching", async () => {
    const user = userEvent.setup();
    state.data.employees = [
      {
        id: "person",
        name: "Ana Silva",
        corporate_id: "RH-1",
        employer_id: "employer",
        operator_id: "operator-a",
        profile_id: null,
        active: true,
        revision: 1,
      },
      {
        id: "other",
        name: "Outro colaborador",
        operator_id: "operator-b",
        active: true,
      },
    ];
    state.data.employers = [{ id: "employer", name: "Empresa conferida" }];
    state.data.operators = [
      { id: "operator-a", name: "Operador A" },
      { id: "operator-b", name: "Operador B" },
    ];
    state.data.profiles = [{ id: "profile-a", name: "Conta administrativa A" }];
    state.command.mockResolvedValue({ record: { revision: 2 } });
    render(
      tree(
        <PeopleOverview />,
        "/pessoas-capacidade?from=2026-10-01&to=2026-10-31&operator=operator-a",
      ),
    );
    expect(screen.queryByText("Outro colaborador")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Colaboradores" }));
    await user.click(
      screen.getAllByRole("button", { name: "Editar Ana Silva" })[0],
    );
    await user.selectOptions(
      await screen.findByLabelText("Usuário administrativo vinculado (opcional)"),
      "profile-a",
    );
    await user.click(screen.getByRole("button", { name: "Salvar cadastro" }));
    await waitFor(() => expect(state.command).toHaveBeenCalled());
    expect(state.command.mock.calls[0][0].payload).toMatchObject({
      operator_id: "operator-a",
      profile_id: "profile-a",
      employer_id: "employer",
    });
    expect(state.command.mock.calls[0][0].payload.registration).toBeUndefined();
  });
});
vi.mock('@/hooks/usePeopleLsmSource', () => ({ usePeopleLsmSource: () => ({ data: { available: false } }), fetchPeopleLsmSource: vi.fn() }));

