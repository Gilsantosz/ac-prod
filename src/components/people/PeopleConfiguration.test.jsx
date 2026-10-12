import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PeopleConfiguration from "./PeopleConfiguration";
const state = vi.hoisted(() => ({ command: vi.fn(), data: {} }));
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
  usePeopleWorkspace: () => ({
    data: state.data,
    command: state.command,
    refetch: vi.fn(),
    isLoading: false,
    isSaving: false,
  }),
}));
beforeEach(() => {
  state.command.mockReset();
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
  it("does not let an administrator without RH permission claim homologation or create private records", () => {
    render(<PeopleConfiguration />);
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
    render(<PeopleConfiguration />);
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
    render(<PeopleConfiguration />);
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
});
