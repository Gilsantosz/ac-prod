import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  scope: { id: "s1", generation: 1, accountId: "u1", name: "LSM", cells: [] },
  setup: null,
  board: null,
  saved: [],
}));

vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1", role: "admin", active: true, permissions: {} } }) }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceContext: () => state.scope,
}));
vi.mock("@/lib/capacityEngineService", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCapacityRelease: vi.fn(async () => ({ ready: true, version: "20261211_capacity_engine_setup_state_v2" })),
  fetchCapacitySetupState: vi.fn(async () => state.setup),
  fetchCapacityBoard: vi.fn(async () => state.board),
  saveCapacitySetup: vi.fn(async ({ items }) => { state.saved.push(items); return { count: items.length, results: [] }; }),
}));

import CapacityEngine from "./CapacityEngine";

const machines = [
  { machine_id: "m1", name: "Biesse 1", cell_name: "Corte", unit: "pecas", configured: false },
  { machine_id: "m2", name: "Homag", cell_name: "Bordo", unit: "pecas", configured: false },
];
const baseSetup = {
  sector_id: "s1",
  workspace: { id: "s1", generation: 1 },
  permissions: { view: true, manage: true, approve: true, configure: true },
  configured: false,
  settings: null,
  shift_templates: [],
  machine_types: [],
  machines,
  operators: [{ id: "o1", name: "Ana", shift_code: "T1" }, { id: "o2", name: "Bruno", shift_code: "T1" }],
  skills: [],
  staffing: [],
  proposal: { shift_templates: [{ code: "T1", starts: "06:00", ends: "14:00" }], staffing: [{ operator_id: "o1", machine_id: "m1", shift_code: "T1", source: "operators" }] },
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/capacidade-turno"]}><CapacityEngine /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Capacidade do turno", () => {
  beforeEach(() => { state.saved = []; });

  it("sem configuração, abre o assistente preenchido e salva tudo de uma vez", async () => {
    state.setup = baseSetup;
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText("Configure o piloto")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Painel do turno/ })).toBeDisabled();
    expect(screen.getByLabelText("Início do T1")).toHaveValue("06:00");

    await user.click(screen.getByRole("button", { name: /Escala padrão/ }));
    const biesse = screen.getByText("Biesse 1").closest("div");
    expect(within(biesse).getAllByRole("listitem")[0]).toHaveTextContent("Ana");
    const homag = screen.getByText("Homag").closest("div");
    expect(within(homag).getByText("Sem operador neste turno")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Adicionar operador em Homag (Bordo)"), "o2");
    expect(within(homag).getAllByRole("listitem")[0]).toHaveTextContent("Bruno");

    await user.click(screen.getByRole("button", { name: /Conferir e salvar/ }));
    expect(screen.getByText("Pronto para salvar.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Salvar configuração/ }));
    await waitFor(() => expect(state.saved).toHaveLength(1));
    const items = state.saved[0];
    expect(items.filter((i) => i.entity === "machine")).toHaveLength(2);
    expect(items.filter((i) => i.entity === "staffing").map((i) => i.payload.operator_id).sort()).toEqual(["o1", "o2"]);
  });

  it("configurado, mostra linha do turno, gargalo, perda e sugestões", async () => {
    state.setup = {
      ...baseSetup,
      configured: true,
      shift_templates: [{ id: "t1", code: "T1", starts: "06:00:00", ends: "14:00:00", breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 }],
    };
    state.board = {
      date: "2026-12-14", shift_code: "T1", pieces_per_cover: 380, line_capacity: 1875, line_covers: 4.93, bottleneck: "colagem",
      stages: [
        { stage_code: "corte", available: 3000, nominal: 3000, machines: 1, fraction: 1, target: null },
        { stage_code: "colagem", available: 1875, nominal: 2500, machines: 4, fraction: 1, target: null },
      ],
      machines: [
        { machine_id: "m1", machine_name: "Biesse 1", stage_code: "corte", coverage: 1, scheduled_minutes: 435, rate_per_hour: 500, rate_source: "tipo", available_capacity: 3000, nominal_capacity: 3000, efficiency: 0.85 },
        { machine_id: "m2", machine_name: "Homag", stage_code: "colagem", coverage: 0, scheduled_minutes: 435, rate_per_hour: 105, rate_source: "sem_taxa", available_capacity: 0, nominal_capacity: 625, efficiency: 0.85 },
      ],
      suggestions: [{ operator_id: "o1", operator_name: "Ana", from_machine_id: "m1", from_machine_name: "Biesse 1", to_machine_id: "m2", to_machine_name: "Homag", level: 3, with_support: false, gain_pieces: 525, event: { minutes: 435 } }],
    };
    renderPage();
    expect(await screen.findByText("Gargalo: Colagem de borda")).toBeInTheDocument();
    expect(screen.getAllByText("1.875")).toHaveLength(2); // linha e etapa gargalo
    expect(screen.getByText("Perda por ausências").nextElementSibling).toHaveTextContent("625 peças"); // 2.500 possíveis − 1.875
    expect(screen.getByText("gargalo")).toBeInTheDocument();
    expect(screen.getByText(/\+525 peças na linha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeEnabled();
    expect(screen.getByText("Máquinas sem taxa")).toBeInTheDocument();
  });
});
