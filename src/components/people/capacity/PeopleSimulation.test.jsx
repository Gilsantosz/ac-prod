import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), calendar: vi.fn(), sectors: [] }));
vi.mock("@/hooks/useSectors", () => ({ useSectors: () => ({ sectors: mocks.sectors }) }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/capacityEngineService", async (original) => ({ ...(await original()), readOtherSector: mocks.rpc, fetchCapacityCalendar: mocks.calendar }));
import PeopleSimulation from "./PeopleSimulation";

const machine = (id, name, stage_code, coverage, nominal_capacity) => ({ machine_id: id, machine_name: name, machine_type_id: `t-${stage_code}`, stage_code, crew_required: 1, scheduled_minutes: 465, coverage, nominal_capacity });
const stage = (stage_code, line_equivalent) => ({ stage_code, line_equivalent, per_piece: 1, comparable: true, unit: "pecas", target: 1000 });
const board = { date: "2026-12-28", shift_code: "T1", by_lot: true, machines: [machine("f1", "Furadeira 1", "furacao", 1, 1000), machine("e1", "Mesa 1", "embalagem", 0, 1000)],
  stages: [stage("furacao", 1000), stage("embalagem", 0)] };
const setup = { shift_templates: [{ code: "T1", starts: "06:00", ends: "14:45" }],
  operators: [{ id: "ana", name: "Ana", shift_code: "T1" }, { id: "bia", name: "Bia", shift_code: "T1" }, { id: "caio", name: "Caio", shift_code: "T1" }],
  staffing: [["ana", "f1"], ["bia", "e1"]].map(([operator_id, machine_id]) => ({ operator_id, machine_id, shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null })),
  skills: [{ operator_id: "caio", machine_type_id: "t-embalagem", machine_id: null, level: 3 }] };
const day = (after) => ({ days: [{ shift_code: "T1", before: { stages: board.stages }, after: { stages: after } }] });
function open(props = {}) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PeopleSimulation board={board} setup={setup} sector={{ id: "lsm", name: "LSM" }} scopeKey={["s", 1, "u"]} {...props} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Simular pessoas" }));
}

describe("simulação de pessoas", () => {
  beforeEach(() => {
    mocks.sectors = [];
    mocks.rpc.mockReset().mockResolvedValue(day([stage("furacao", 1000), stage("embalagem", 1000)]));
    mocks.calendar.mockReset().mockResolvedValue({ timezone: "America/Sao_Paulo", absences: [{ operator_id: "bia", status: "confirmada", starts_at: "2026-12-28T09:00:00Z", ends_at: "2026-12-28T17:45:00Z" }] });
  });

  it("não consulta nada até abrir e, sem mudança, mostra a fábrica como está", async () => {
    render(<QueryClientProvider client={new QueryClient()}><PeopleSimulation board={board} setup={setup} sector={{ id: "lsm", name: "LSM" }} scopeKey={["s"]} /></QueryClientProvider>);
    expect(mocks.calendar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Simular pessoas" }));
    expect(await screen.findByText("Equilíbrio da fábrica")).toBeVisible();
    expect(screen.getByText("0%")).toBeVisible();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("repõe a pessoa ausente com quem tem nível e mostra o antes e o depois", async () => {
    open();
    const away = await screen.findByRole("region", { name: "Ausentes neste turno" });
    expect(away).toHaveTextContent("Bia Mesa 1");
    fireEvent.click(within(away).getByRole("button", { name: "Simular reposição" }));
    expect(await screen.findByText("Caio cobre Bia.")).toBeVisible();
    await waitFor(() => expect(screen.getByText("100%")).toBeVisible());
    expect(mocks.rpc).toHaveBeenCalledWith(expect.objectContaining({ sector: "lsm", name: "cap_simulate_v1", params: expect.objectContaining({ p_events: [expect.objectContaining({ operator_id: "caio", to_machine_id: "e1", minutes: 465 })] }) }));
    expect(within(screen.getByRole("region", { name: "Mudanças simuladas" })).getByText("Caio")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Pessoas que faltam" })).toBeNull();
  });

  it("sem ninguém habilitado diz quantas pessoas faltam e simula com elas", async () => {
    open({ setup: { ...setup, skills: [] } });
    fireEvent.click(await screen.findByRole("button", { name: /Equilibrar com as pessoas/ }));
    expect(screen.getByText(/Nenhuma troca entre as pessoas deste turno melhora a linha/)).toBeVisible();
    const missing = screen.getByRole("region", { name: "Pessoas que faltam" });
    expect(missing).toHaveTextContent("Para passar 1.000 peças ainda falta 1 pessoa");
    fireEvent.click(within(missing).getByRole("button", { name: "Simular com elas" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    expect(mocks.rpc.mock.calls[0][0].params.p_events).toEqual([{ type: "move", work_date: "2026-12-28", shift_code: "T1", to_machine_id: "e1", minutes: 465 }]);
    fireEvent.click(screen.getByRole("button", { name: "Limpar simulação" }));
    expect(screen.getByText("Nenhuma mudança ainda")).toBeVisible();
  });

  it("simula uma falta escolhendo a pessoa e fora do turno", async () => {
    open();
    await screen.findByText("Mudanças simuladas");
    fireEvent.change(screen.getByLabelText("Posto"), { target: { value: "out" } });
    fireEvent.change(screen.getByLabelText("Pessoa"), { target: { value: "ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Incluir" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    expect(mocks.rpc.mock.calls[0][0].params.p_events).toEqual([expect.objectContaining({ operator_id: "ana", from_machine_id: "f1" })]);
    expect(mocks.rpc.mock.calls[0][0].params.p_events[0]).not.toHaveProperty("to_machine_id");
  });

  it("explica quando o banco não consegue calcular", async () => {
    mocks.rpc.mockRejectedValue(new Error("Escolha um intervalo de até dois meses."));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Simular reposição" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível calcular esta simulação. Escolha um intervalo de até dois meses.");
  });

  describe("com outro setor", () => {
    const csMachine = (id, name, stage_code, coverage) => ({ ...machine(id, name, stage_code, coverage, 200), machine_type_id: `cs-${stage_code}` });
    const csBoard = { date: "2026-12-28", shift_code: "T1", by_lot: false, machines: [csMachine("c1", "Mesa CS", "embalagem", 0)], stages: [{ ...stage("embalagem", 0), per_piece: null, target: 200 }] };
    const csSetup = { sector_id: "cs", configured: true, machine_types: [{ id: "cs-embalagem", stage_code: "embalagem" }], shift_templates: setup.shift_templates, operators: [], staffing: [], skills: [] };
    beforeEach(() => { mocks.sectors = [{ id: "lsm", name: "LSM", active: true }, { id: "cs", name: "CS", active: true }]; mocks.calendar.mockResolvedValue({ absences: [] }); });
    const full = { ...board, machines: [machine("f1", "Furadeira 1", "furacao", 1, 1000), machine("e1", "Mesa 1", "embalagem", 1, 1000)], stages: [stage("furacao", 1000), stage("embalagem", 1000)] };

    it("compara os setores, empresta a pessoa livre e simula cada setor no seu", async () => {
      mocks.rpc.mockImplementation(async ({ name, sector }) => {
        if (sector !== "cs") throw new Error("não deveria simular o LSM");
        return { cap_setup_state_v1: csSetup, cap_board_v2: csBoard, cap_calendar_v1: { absences: [] }, cap_simulate_v1: { days: [{ shift_code: "T1", before: {}, after: { stages: [{ ...csBoard.stages[0], line_equivalent: 200 }] } }] } }[name];
      });
      open({ board: full, setup: { ...setup, machine_types: [{ id: "t-embalagem", stage_code: "embalagem" }] }, lotsReady: true });
      fireEvent.click(await screen.findByRole("checkbox", { name: "CS" }));
      expect(await screen.findByText("Equilíbrio entre setores")).toBeVisible();
      expect(screen.getByText("Mais atrasado: CS")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: /Equilibrar os setores/ }));
      await waitFor(() => expect(screen.getByText("100% = todos atendem a mesma parte da própria meta")).toBeVisible());
      expect(within(screen.getByRole("region", { name: "Mudanças simuladas" })).getByText("Caio")).toBeVisible();
      expect(screen.getByRole("region", { name: "Mudanças simuladas" })).toHaveTextContent("Mesa CS (CS)");
      fireEvent.click(screen.getByRole("checkbox", { name: "CS" }));
      expect(await screen.findByText("Linha no turno")).toBeVisible();
      expect(screen.getByText("Nenhuma mudança ainda")).toBeVisible();
    });

    it("avisa o setor sem capacidade configurada e continua com o aberto", async () => {
      mocks.rpc.mockResolvedValue({ sector_id: "cs", configured: false });
      open({ board: full });
      fireEvent.click(await screen.findByRole("checkbox", { name: "CS" }));
      expect(await screen.findByText(/ainda não tem a capacidade configurada/)).toBeVisible();
      expect(screen.getByText("Linha no turno")).toBeVisible();
    });
  });
});
