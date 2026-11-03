import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PeopleConfiguration from "./PeopleConfiguration";
import { MemoryRouter } from "react-router-dom";
const state = vi.hoisted(() => ({ command: vi.fn(), workspaceOptions: vi.fn(), data: {} }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => ({
    id: "lsm",
    name: "LSM",
    generation: 1,
    cells: [],
  }),
}));
vi.mock("@/lib/peopleScenarios", () => ({ simulatePeopleScenario: vi.fn() }));
vi.mock("@/hooks/usePeopleWorkspace", () => ({
  usePeopleWorkspace: options => {
    state.workspaceOptions(options);
    return {
    data: state.data,
    command: state.command,
    refetch: vi.fn(),
    isLoading: false,
    isSaving: false,
    };
  },
}));
beforeEach(() => {
  state.command.mockReset();
  state.workspaceOptions.mockClear();
  state.data = {
    config: {
      pilot_enabled: true,
      official_approvals_enabled: false,
      rules_homologated: false,
      calendar_homologated: false,
      balances_homologated: false,
      revision: 4,
    },
    permissions: {
      manage_configuration: true,
      manage_hr_records: false,
      manage_schedules: false,
      approve_vacations: false,
    },
    employees: [],
    employers: [],
    calendars: [],
    skills: [],
    employee_skills: [],
  };
});
describe("people setup gates", () => {
  it("does not let an administrator without RH permission claim homologation or create private records", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><PeopleConfiguration /></MemoryRouter>);
    await user.click(screen.getByRole("tab", { name: "Homologação e aprovações", exact: true }));
    expect(
      screen.getByLabelText(
        "Regras e instrumento coletivo homologados pelo RH",
      ),
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Permitir aprovação oficial de férias"),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Novo empregador" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Salvar configuração" }),
    ).toBeDisabled();
    expect(state.command).not.toHaveBeenCalled();
  });
  it("saves configuration only after explicit responsibility confirmation with expected revision", async () => {
    const user = userEvent.setup();
    state.command.mockResolvedValue({ record: { revision: 5 } });
    render(<MemoryRouter><PeopleConfiguration /></MemoryRouter>);
    await user.click(screen.getByRole("tab", { name: "Homologação e aprovações", exact: true }));
    await user.click(
      screen.getByLabelText(
        /Conferi as referências e assumo a responsabilidade/,
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Salvar configuração" }),
    );
    await screen.findByText("Configuração confirmada pelo servidor.");
    expect(state.command).toHaveBeenCalledWith({
      entity: "config",
      operation: "save",
      expectedRevision: 4,
      payload: {
        pilot_enabled: true,
        official_approvals_enabled: false,
        rules_homologated: false,
        calendar_homologated: false,
        balances_homologated: false,
      },
    });
    expect(
      screen.getByRole("button", { name: "Salvar configuração" }),
    ).toBeDisabled();
  });
  it("keeps an employer form open after the server refuses its save", async () => {
    const user = userEvent.setup();
    state.data.permissions.manage_hr_records = true;
    state.command.mockRejectedValue(new Error("Fonte ainda não conferida."));
    render(<MemoryRouter><PeopleConfiguration /></MemoryRouter>);
    await user.click(screen.getByRole("button", { name: "Novo empregador" }));
    await user.type(screen.getByLabelText("Empregador *"), "Empresa de teste");
    await user.click(screen.getByRole("button", { name: "Salvar cadastro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Fonte ainda não conferida",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Empregador *")).toHaveValue(
      "Empresa de teste",
    );
  });
  it("navigates reference tabs with the keyboard without saving configuration", async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><PeopleConfiguration /></MemoryRouter>);
    screen.getByRole('tab', { name: 'Empregadores e estabelecimentos', exact: true }).focus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Homologação e aprovações', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Salvar configuração' })).toBeDisabled();
    await user.keyboard('{Home}{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Calendários aplicáveis', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(state.command).not.toHaveBeenCalled();
  });

  it('filters employers by unaccented name, document and establishment without querying capacity or goals', async () => {
    const user = userEvent.setup();
    state.data.employers = [
      { id: 'a', name: 'Indústria Matriz', establishment_name: 'Unidade A', corporate_registration: '00.000.000/0001-00' },
      { id: 'b', name: 'Oficina Secundária', establishment_name: 'Unidade B', corporate_registration: '00.000.000/0002-00' },
    ];
    render(<MemoryRouter><PeopleConfiguration workspace={{ data: state.data }} /></MemoryRouter>);
    const search = screen.getByLabelText('Buscar referências', { exact: true });
    await user.type(search, 'industria');
    expect(screen.getByRole('button', { name: 'Indústria Matriz', exact: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Oficina Secundária', exact: true })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, '0002-00');
    expect(screen.getByRole('button', { name: 'Oficina Secundária', exact: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Indústria Matriz', exact: true })).not.toBeInTheDocument();
    await user.clear(search);
    await user.selectOptions(screen.getByLabelText('Filtrar referências por unidade', { exact: true }), 'b');
    expect(screen.getByRole('button', { name: 'Oficina Secundária', exact: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Indústria Matriz', exact: true })).not.toBeInTheDocument();
    expect(state.workspaceOptions).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, capacity: false, goals: false }));
    expect(state.command).not.toHaveBeenCalled();
  });

  it('allows consulting references without exposing create, edit or homologation controls to a reader', async () => {
    state.data.permissions = {};
    state.data.employers = [{ id: 'a', name: 'Indústria Matriz' }];
    const user = userEvent.setup();
    render(<MemoryRouter><PeopleConfiguration workspace={{ data: state.data }} /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'Indústria Matriz', exact: true })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Novo empregador' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Ações de Indústria Matriz')).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Homologação e aprovações', exact: true }));
    expect(screen.getByText('Sua conta não possui autorização para alterar a homologação deste setor.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Salvar configuração' })).not.toBeInTheDocument();
    expect(state.command).not.toHaveBeenCalled();
  });

});
