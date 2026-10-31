import React from "react";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: null,
  scope: null,
  source: null,
  native: null,
  rpc: vi.fn(),
  fail: "",
  gate: null,
  goalContext: null,
}));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc: state.rpc } }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", () => ({
  getWorkspaceContext: () => state.scope,
  workspaceError: () =>
    Object.assign(new Error("Setor ou autorização mudou"), {
      code: "SECTOR_CONTEXT_CHANGED",
    }),
}));
vi.mock("@/lib/goalProgress", async (original) => ({
  ...(await original()),
  fetchGoalProgressContext: async () =>
    JSON.parse(JSON.stringify(state.goalContext)),
}));
vi.mock("@/components/people/PeopleCapacityExport", () => ({
  default: () => null,
}));

import PeopleLsmSourcePanel from "./PeopleLsmSourcePanel";
import PeopleIndustrialPlanningPanel from "./PeopleIndustrialPlanningPanel";
import PeopleIndustrialReferenceEditor from "./PeopleIndustrialReferenceEditor";
import PeopleRecordEditor from "./PeopleRecordEditor";
import PeopleCapacity from "@/pages/people/PeopleCapacity";
import { buildPeopleCapacityPageAnalysis } from '@/lib/peopleCapacityPageAnalysis';
// Browser integration uses a real Worker; jsdom emulates its message boundary.
beforeEach(() => vi.stubGlobal('Worker', class {
  active = true;
  postMessage({ id, input }) { queueMicrotask(() => { if (this.active) this.onmessage?.({ data: { id, result: buildPeopleCapacityPageAnalysis(input) } }); }); }
  terminate() { this.active = false; }
}));
afterEach(() => vi.unstubAllGlobals());
import { buildIndustrialReferencePlanning } from "@/lib/peopleIndustrialPlanning";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const SECTOR = "22222222-2222-4222-8222-222222222222";
const CUT = "33333333-3333-4333-8333-333333333333";
const EDGE = "44444444-4444-4444-8444-444444444444";
const PACK = "55555555-5555-4555-8555-555555555555";
const BOOK = "66666666-6666-4666-8666-666666666666";
const filters = { from: "2026-11-01", to: "2026-11-30", cells: [], shifts: [] };
const clients = new Set();
const clone = (value) => JSON.parse(JSON.stringify(value));
const calls = (name) =>
  state.rpc.mock.calls.filter(([called]) => called === name);
const changed = () => calls("update_hr_lsm_planning_v1");
const commandCalls = () => calls("hr_command_v1");
// Tables render responsive cards too; scope row actions to the desktop table
// instead of counting two equivalent controls in jsdom without Tailwind media.
const primaryTable = () => screen.queryByRole('heading', { name: 'Modelos de capacidade' })?.closest('section')?.querySelector('table') || screen.getByRole('table');
const tableButton = (name) => within(primaryTable()).getByRole('button', { name });
const findTableButton = async (name) =>
  (await waitFor(() => primaryTable()), within(primaryTable()).findByRole('button', { name }));
function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function shell(
  component,
  path = "/capacidade-pessoas?from=2026-11-01&to=2026-11-30",
) {
  if (component.type === PeopleCapacity && !path.includes('tab=')) path += '&tab=coverage';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  });
  clients.add(client);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>{component}</MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}
const sourcePanel = (selected = filters) => (
  <PeopleLsmSourcePanel enabled filters={selected} />
);
async function readyPanel(selected = filters) {
  const view = shell(sourcePanel(selected));
  await screen.findByRole("button", { name: "Pausar base no planejamento" });
  return view;
}
function snapshot() {
  return {
    ...Object.fromEntries(
      [
        "employees",
        "employments",
        "employers",
        "calendars",
        "allocations",
        "schedules",
        "skills",
        "employee_skills",
        "vacation_periods",
        "vacations",
        "absences",
        "scenarios",
      ].map((key) => [key, []]),
    ),
    sector_id: SECTOR,
    revision: 1,
    complete: true,
    config: { pilot_enabled: false, planning_controls_enabled: true },
    permissions: {
      manage_hr_records: true,
      manage_schedules: true,
      view_capacity: true,
    },
    capacity_models: [
      {
        id: "native-model",
        revision: 2,
        cell_id: CUT,
        cell_name: "Corte",
        shift: "1º Turno",
        metric_unit: "pieces",
        model_type: "linear",
        planning_active: true,
        goal_distribution: "collective",
        rate_per_labor_hour: 10,
        min_staff: 1,
        valid_from: "2026-11-01",
        validation_status: "pending",
        team_curve: [],
      },
    ],
  };
}
beforeEach(() => {
  state.user = {
    id: ACCOUNT,
    role: "manager",
    active: true,
    permission_version: 1,
    permissions: {
      manage_hr_records: true,
      manage_people_schedules: true,
      view_people_capacity: true,
    },
  };
  state.scope = {
    id: SECTOR,
    name: "LSM sintético",
    active: true,
    accountId: ACCOUNT,
    generation: 1,
    cells: [
      { id: CUT, name: "Corte" },
      { id: EDGE, name: "Bordo" },
      { id: PACK, name: "Embalagem" },
    ],
  };
  state.source = {
    id: BOOK,
    sector_id: SECTOR,
    available: true,
    revision: 3,
    planning_controls_enabled: true,
    planning_active: true,
    confirmed_at: "2026-10-12T12:00:00Z",
    metadata: { sheet_count: 1, workbook_revision: 6 },
    data: {
      capacity: [
        {
          source_index: 7,
          celula: "Corte",
          cell_id: CUT,
          turno: "Turno 1",
          metric_unit: "pieces",
          equipeideal: 2,
          equipeminima: 1,
          horasliquidasmes: 176,
          oee: 0.85,
          produtividadepadraounidh: 10,
          goal_distribution: "collective",
          active: true,
        },
      ],
      scenarios: [],
    },
  };
  state.native = snapshot();
  state.goalContext = { goals: [], calendar: [] };
  state.fail = "";
  state.gate = null;
  state.rpc.mockReset().mockImplementation((name, parameters) => {
    const promise = Promise.resolve().then(async () => {
      if (name === "get_hr_lsm_source_v1")
        return { data: clone(state.source), error: null };
      if (name === "get_hr_workspace_v1")
        return { data: clone(state.native), error: null };
      if (["update_hr_lsm_planning_v1", "hr_command_v1"].includes(name)) {
        if (state.gate) await state.gate;
        if (state.fail)
          return {
            data: null,
            error: { code: "TEST_REFUSAL", message: state.fail },
          };
        if (name === "update_hr_lsm_planning_v1") {
          if (parameters.p_expected_revision !== state.source.revision)
            return {
              data: null,
              error: { code: "STALE_REVISION", message: "HR_STALE_REVISION" },
            };
          const next = clone(state.source);
          next.revision++;
          if (parameters.p_category == null)
            next.planning_active = parameters.p_planning_active;
          else
            next.data[parameters.p_category] = next.data[
              parameters.p_category
            ].map((row) =>
              row.source_index === parameters.p_source_index
                ? { ...row, ...parameters.p_patch }
                : row,
            );
          state.source = next;
          return {
            data: {
              record: { id: BOOK, sector_id: SECTOR, revision: next.revision },
            },
            error: null,
          };
        }
        const next = clone(state.native),
          payload = parameters.p_payload;
        if (parameters.p_entity === "capacity_model") {
          const saved = {
            ...payload,
            id: payload.id || "new-team-model",
            revision: 3,
          };
          next.capacity_models = payload.id
            ? next.capacity_models.map((row) =>
                row.id === payload.id ? { ...row, ...saved } : row,
              )
            : [...next.capacity_models, saved];
        }
        next.revision++;
        state.native = next;
        return {
          data: {
            entity: parameters.p_entity,
            record: { ...payload, revision: 3 },
            revision: next.revision,
          },
          error: null,
        };
      }
      throw new Error(`RPC inesperado: ${name}`);
    });
    promise.abortSignal = () => promise;
    return promise;
  });
});
afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.clear();
});

describe("controles industriais persistentes pela interface", () => {
  it("salva vínculo por UUID, unidade, vigência e distribuição somente após resposta", async () => {
    const user = userEvent.setup();
    await readyPanel();
    await user.click(tableButton("Editar referência"));
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(
      within(dialog).getByLabelText("Célula vinculada"),
      EDGE,
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Unidade vinculada"),
      "meters",
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Distribuição da meta"),
      "equal",
    );
    await user.clear(within(dialog).getByLabelText("Unidades por pessoa-hora"));
    await user.type(
      within(dialog).getByLabelText("Unidades por pessoa-hora"),
      "15",
    );
    await user.type(
      within(dialog).getByLabelText("Vigente desde"),
      "2026-11-01",
    );
    const wait = deferred();
    state.gate = wait.promise;
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar referência" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Salvando…" }),
    ).toBeDisabled();
    expect(state.source.data.capacity[0].cell_id).toBe(CUT);
    expect(changed()[0][1]).toMatchObject({
      p_workbook_id: BOOK,
      p_expected_revision: 3,
      p_category: "capacity",
      p_source_index: 7,
      p_patch: {
        cell_id: EDGE,
        metric_unit: "meters",
        goal_distribution: "equal",
        produtividadepadraounidh: 15,
        valid_from: "2026-11-01",
      },
    });
    await act(async () => {
      wait.resolve();
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(state.source.revision).toBe(4);
    expect(
      within(screen.getByRole("table")).getByRole("cell", { name: "Bordo" }),
    ).toBeInTheDocument();
  });
  it("recusa preserva diálogo e valores; repetir o mesmo envio conserva request_id", async () => {
    const user = userEvent.setup();
    await readyPanel();
    await user.click(tableButton("Editar referência"));
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("Unidades por pessoa-hora"));
    await user.type(
      within(dialog).getByLabelText("Unidades por pessoa-hora"),
      "22",
    );
    state.fail = "A referência foi alterada no servidor";
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar referência" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(state.fail),
    );
    expect(
      within(dialog).getByLabelText("Unidades por pessoa-hora"),
    ).toHaveValue(22);
    expect(state.source.revision).toBe(3);
    const receipt = changed()[0][1].p_request_id;
    state.fail = "";
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar referência" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(changed()[1][1].p_request_id).toBe(receipt);
    expect(state.source.data.capacity[0].produtividadepadraounidh).toBe(22);
  });
  it("refresh concorrente durante edição conserva a revisão capturada e recusa sobrescrita", async () => {
    const user = userEvent.setup(),
      { client } = await readyPanel();
    await user.click(tableButton("Editar referência"));
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("Unidades por pessoa-hora"));
    await user.type(
      within(dialog).getByLabelText("Unidades por pessoa-hora"),
      "22",
    );
    state.source = {
      ...state.source,
      revision: 4,
      data: {
        ...state.source.data,
        capacity: state.source.data.capacity.map((row) => ({
          ...row,
          oee: 0.9,
        })),
      },
    };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["people-lsm-source"] });
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar referência" }),
    );
    expect(changed()[0][1].p_expected_revision).toBe(3);
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "A referência foi alterada",
      ),
    );
    expect(
      within(dialog).getByLabelText("Unidades por pessoa-hora"),
    ).toHaveValue(22);
    expect(state.source.data.capacity[0].oee).toBe(0.9);
    expect(state.source.data.capacity[0].produtividadepadraounidh).toBe(10);
  });
  it("pausa e reativa a base, conservando registros e confirmando revisões diferentes", async () => {
    const user = userEvent.setup();
    await readyPanel();
    await user.click(
      screen.getByRole("button", { name: "Pausar base no planejamento" }),
    );
    await screen.findByRole("button", { name: "Ativar base no planejamento" });
    expect(state.source.planning_active).toBe(false);
    expect(state.source.data.capacity).toHaveLength(1);
    expect(changed()[0][1]).toMatchObject({
      p_category: null,
      p_planning_active: false,
      p_patch: {},
      p_expected_revision: 3,
    });
    await user.click(
      screen.getByRole("button", { name: "Ativar base no planejamento" }),
    );
    await screen.findByRole("button", { name: "Pausar base no planejamento" });
    expect(state.source.planning_active).toBe(true);
    expect(changed()[1][1]).toMatchObject({
      p_planning_active: true,
      p_expected_revision: 4,
    });
    expect(changed()[1][1].p_request_id).not.toBe(changed()[0][1].p_request_id);
  });
  it("pausa e reativa apenas a referência escolhida sem alterar outra linha ou a base", async () => {
    const user = userEvent.setup();
    state.source.data.capacity.push({
      ...state.source.data.capacity[0],
      source_index: 8,
      celula: "Bordo",
      cell_id: EDGE,
      metric_unit: "meters",
    });
    await readyPanel();
    const cutRow = within(screen.getByRole("table"))
      .getByRole("cell", { name: "Corte" })
      .closest("tr");
    await user.click(
      within(cutRow).getByRole("button", { name: "Pausar referência" }),
    );
    await findTableButton("Ativar referência");
    expect(state.source.planning_active).toBe(true);
    expect(state.source.data.capacity.map((row) => row.active)).toEqual([
      false,
      true,
    ]);
    expect(changed()[0][1]).toMatchObject({
      p_category: "capacity",
      p_source_index: 7,
      p_planning_active: null,
      p_patch: { active: false },
    });
    await user.click(tableButton("Ativar referência"));
    await waitFor(() =>
      expect(state.source.data.capacity.map((row) => row.active)).toEqual([
        true,
        true,
      ]),
    );
  });
  it("falha ao pausar não muda o estado para ativo/pausado por antecipação", async () => {
    const user = userEvent.setup();
    await readyPanel();
    state.fail = "Permissão recusada";
    await user.click(
      screen.getByRole("button", { name: "Pausar base no planejamento" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Permissão recusada",
    );
    expect(
      screen.getByRole("button", { name: "Pausar base no planejamento" }),
    ).toBeEnabled();
    expect(state.source.planning_active).toBe(true);
  });
  it("sem a funcionalidade habilitada mantém consulta e remove controles de escrita", async () => {
    state.source.planning_controls_enabled = false;
    shell(sourcePanel());
    await screen.findByRole("heading", {
      name: "Base LSM completa e referências industriais",
    });
    expect(
      screen.queryByRole("button", { name: "Editar referência" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Pausar base no planejamento" }),
    ).not.toBeInTheDocument();
    expect(changed()).toHaveLength(0);
  });
  it("filtro por UUID acompanha override da célula, sem seguir o nome antigo da planilha", async () => {
    state.source.data.capacity[0].cell_id = EDGE; // Original source still says Corte.
    await readyPanel({ ...filters, cells: [EDGE] });
    expect(
      within(screen.getByRole("table")).getByRole("cell", { name: "Bordo" }),
    ).toBeInTheDocument();
    expect(tableButton("Editar referência")).toBeInTheDocument();
  });
  it("UUID explícito sem nome legado não atravessa o filtro de outra célula", async () => {
    state.source.data.capacity[0] = {
      ...state.source.data.capacity[0],
      cell_id: EDGE,
      celula: "",
    };
    await readyPanel({ ...filters, cells: [CUT] });
    expect(
      screen.queryByRole("button", { name: "Editar referência" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma referência desta célula ou turno na origem."),
    ).toBeInTheDocument();
  });
  it("UUID explícito válido com nome legado vazio exibe o nome nativo no filtro correto", async () => {
    state.source.data.capacity[0] = {
      ...state.source.data.capacity[0],
      cell_id: EDGE,
      celula: "",
    };
    await readyPanel({ ...filters, cells: [EDGE] });
    expect(
      within(screen.getByRole("table")).getByRole("cell", { name: "Bordo" }),
    ).toBeInTheDocument();
    expect(tableButton("Editar referência")).toBeInTheDocument();
  });
  it("UUID fora do catálogo fica indisponível sem voltar ao nome legado ou ao seu filtro", async () => {
    state.source.data.capacity[0] = {
      ...state.source.data.capacity[0],
      cell_id: "77777777-7777-4777-8777-777777777777",
      celula: "Corte",
    };
    const view = await readyPanel();
    const table = screen.getByRole("table");
    expect(
      within(table).getByRole("cell", {
        name: "Célula vinculada indisponível",
      }),
    ).toBeInTheDocument();
    expect(
      within(table).queryByRole("cell", { name: "Corte" }),
    ).not.toBeInTheDocument();
    view.unmount();
    await readyPanel({ ...filters, cells: [CUT] });
    expect(
      screen.queryByRole("button", { name: "Editar referência" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma referência desta célula ou turno na origem."),
    ).toBeInTheDocument();
  });
  it("turno diferente não exibe referência de outro turno para editar", async () => {
    await readyPanel({ ...filters, cells: [CUT], shifts: ["2º Turno"] });
    expect(
      screen.queryByRole("button", { name: "Editar referência" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Nenhuma referência desta célula ou turno na origem."),
    ).toBeInTheDocument();
  });
});

describe("distribuição de metas, sem produção individual inferida", () => {
  function planning(people = {}) {
    state.source.data.capacity[0] = {
      ...state.source.data.capacity[0],
      celula: "Embalagem",
      cell_id: PACK,
      equipeideal: 9,
      goal_distribution: "equal",
    };
    const goalContext = {
      goals: [
        {
          id: "goal-native",
          sector_id: SECTOR,
          date: "2026-07-01",
          cell_name: "Embalagem",
          shift: "1º Turno",
          metric_unit: "pieces",
          target: 901,
          capacity: 1000,
        },
      ],
      calendar: [],
    };
    return shell(
      <PeopleIndustrialPlanningPanel
        workspace={{
          data: {
            permissions: { manage_hr_records: true },
            goalContext,
            goalError: null,
            ...people,
          },
        }}
        filters={filters}
      />,
    );
  }
  it("mostra somente participantes nativos vigentes fora de férias, preservando a soma da meta", async () => {
    const user = userEvent.setup();
    planning({
      employees: ["p1", "p2", "p3"].map((id) => ({
        id,
        name: `Pessoa sintética ${id}`,
        active: true,
      })),
      allocations: ["p1", "p2", "p3"].map((employee_id) => ({
        employee_id,
        cell_id: PACK,
        shift: "1º Turno",
        valid_from: "2026-01-01",
      })),
      vacations: [
        {
          employee_id: "p1",
          status: "approved",
          start_date: "2026-11-01",
          end_date: "2026-11-30",
        },
      ],
    });
    await user.click(await findTableButton("Ver metas por pessoa"));
    const dialog = screen.getByRole("dialog"),
      table = within(dialog).getByRole("table");
    expect(
      within(table).queryByText("Pessoa sintética p1"),
    ).not.toBeInTheDocument();
    expect(within(table).getByText("Pessoa sintética p2")).toBeInTheDocument();
    expect(within(table).getByText("Pessoa sintética p3")).toBeInTheDocument();
    expect(
      within(table).getByRole("cell", { name: "9.471" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("cell", { name: "9.450" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Meta da célula: 18.921 · Sem destinatário: 0"),
    ).toBeInTheDocument();
    expect(
      within(table).queryByRole("columnheader", {
        name: /Produzido|Realizado|Produção individual/,
      }),
    ).not.toBeInTheDocument();
  });
  it("atualização da base enquanto o diálogo está aberto retira a distribuição suspensa", async () => {
    const user = userEvent.setup();
    const { client } = planning({
      employees: [{ id: "p1", name: "Pessoa sintética" }],
      allocations: [
        {
          employee_id: "p1",
          cell_id: PACK,
          shift: "1º Turno",
          valid_from: "2026-01-01",
        },
      ],
      vacations: [],
    });
    await user.click(await findTableButton("Ver metas por pessoa"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    state.source = { ...state.source, revision: 4, planning_active: false };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["people-lsm-source"] });
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole("table")).getByRole("cell", {
        name: "Distribuição pausada",
      }),
    ).toBeInTheDocument();
  });
  it("base pausada suspende a distribuição sem esconder a meta nativa", async () => {
    state.source.planning_active = false;
    planning();
    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("cell", { name: "Distribuição pausada" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("cell", { name: "18.921" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Ver metas por pessoa" }),
    ).not.toBeInTheDocument();
  });
  it("sem alocações confirmadas mantém toda meta sem destinatário e explica a pendência", async () => {
    const user = userEvent.setup();
    planning({
      employees: [{ id: "p1", name: "Pessoa sem alocação" }],
      allocations: [],
      vacations: [],
    });
    await user.click(await findTableButton("Ver metas por pessoa"));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "Meta da célula: 18.921 · Sem destinatário: 18.921",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Confirme os participantes nas alocações da célula para distribuir a meta.",
      ),
    ).toBeInTheDocument();
  });
});

describe("modelo nativo de equipe e limites do editor", () => {
  it("escolher Embalagem inicia curva de nove pessoas e salva taxa coletiva sem taxa individual", async () => {
    const user = userEvent.setup();
    shell(
      <PeopleCapacity />,
      "/capacidade-pessoas?from=2026-11-01&to=2026-11-30&tab=models",
    );
    await user.click(
      await screen.findByRole("button", { name: "Novo modelo" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Célula/), PACK);
    expect(within(dialog).getByLabelText(/^Modelo produtivo/)).toHaveValue(
      "team_curve",
    );
    expect(within(dialog).getByLabelText("Pessoas na equipe 1")).toHaveValue(9);
    expect(
      within(dialog).queryByLabelText(
        "Produção por hora de trabalho (pessoa-h)",
      ),
    ).not.toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByLabelText(/^Turno/),
      "1º Turno",
    );
    await user.selectOptions(
      within(dialog).getByLabelText(/^Unidade de produção/),
      "pieces",
    );
    await user.selectOptions(
      within(dialog).getByLabelText(/^Distribuição da meta/),
      "equal",
    );
    await user.type(
      within(dialog).getByLabelText("Unidades por hora da equipe 1"),
      "100",
    );
    await user.type(
      within(dialog).getByLabelText(/^Vigente desde/),
      "2026-11-01",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar cadastro" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(commandCalls()[0][1]).toMatchObject({
      p_entity: "capacity_model",
      p_payload: {
        cell_id: PACK,
        model_type: "team_curve",
        min_staff: 9,
        team_curve: [{ staff: 9, capacity: 100 }],
        rate_per_labor_hour: null,
        goal_distribution: "equal",
      },
    });
  });
  it("pausa e reativa um modelo nativo com confirmação e versão do registro", async () => {
    const user = userEvent.setup();
    shell(
      <PeopleCapacity />,
      "/capacidade-pessoas?from=2026-11-01&to=2026-11-30&tab=models",
    );
    await user.click(await findTableButton("Pausar modelo"));
    await findTableButton("Ativar modelo");
    expect(commandCalls()[0][1]).toMatchObject({
      p_entity: "capacity_model",
      p_expected_revision: 2,
      p_payload: { id: "native-model", planning_active: false },
    });
    await user.click(tableButton("Ativar modelo"));
    await findTableButton("Pausar modelo");
    expect(commandCalls()[1][1]).toMatchObject({
      p_expected_revision: 3,
      p_payload: { planning_active: true },
    });
  });
  it("recusa ao salvar modelo nativo conserva valores e o diálogo", async () => {
    const user = userEvent.setup();
    shell(
      <PeopleCapacity />,
      "/capacidade-pessoas?from=2026-11-01&to=2026-11-30&tab=models",
    );
    await user.click(await findTableButton("Editar modelo"));
    const dialog = screen.getByRole("dialog");
    const rate = within(dialog).getByLabelText(
      "Produção por hora de trabalho (pessoa-h)",
    );
    await user.clear(rate);
    await user.type(rate, "12");
    state.fail = "Modelo alterado por outra pessoa";
    await user.click(
      within(dialog).getByRole("button", { name: "Salvar cadastro" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(state.fail),
    );
    expect(rate).toHaveValue(12);
    expect(state.native.capacity_models[0].rate_per_labor_hour).toBe(10);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("trocar o vínculo industrial para Embalagem sugere nove pessoas para produção conjunta", async () => {
    const user = userEvent.setup(),
      save = vi.fn().mockResolvedValue({});
    shell(
      <PeopleIndustrialReferenceEditor
        category="capacity"
        row={state.source.data.capacity[0]}
        busy={false}
        onSave={save}
        onClose={vi.fn()}
      />,
    );
    await user.selectOptions(screen.getByLabelText("Célula vinculada"), PACK);
    await user.selectOptions(
      screen.getByLabelText("Como a célula produz"),
      "team",
    );
    expect(screen.getByLabelText("Equipe de referência do grupo")).toHaveValue(
      9,
    );
    await user.type(
      screen.getByLabelText("Produção por hora da equipe"),
      "123",
    );
    await user.click(screen.getByRole("button", { name: "Salvar referência" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        cell_id: PACK,
        production_basis: "team",
        reference_team_size: 9,
        team_rate_per_hour: 123,
      }),
    );
  });
  it("produção conjunta salva a taxa da equipe e mantém recusa no diálogo", async () => {
    const save = vi
        .fn()
        .mockRejectedValue(new Error("Equipe de referência pendente")),
      close = vi.fn(),
      user = userEvent.setup();
    shell(
      <PeopleIndustrialReferenceEditor
        category="capacity"
        row={{
          ...state.source.data.capacity[0],
          celula: "Embalagem",
          cell_id: PACK,
        }}
        busy={false}
        onSave={save}
        onClose={close}
      />,
    );
    await user.selectOptions(
      screen.getByLabelText("Como a célula produz"),
      "team",
    );
    expect(screen.getByLabelText("Equipe de referência do grupo")).toHaveValue(
      9,
    );
    await user.type(
      screen.getByLabelText("Produção por hora da equipe"),
      "123",
    );
    await user.click(screen.getByRole("button", { name: "Salvar referência" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Equipe de referência pendente",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        production_basis: "team",
        team_rate_per_hour: 123,
        reference_team_size: 9,
      }),
    );
  });
  it.each(["employee", "employer"])(
    "distribuição da meta não aparece na entidade %s",
    (entity) => {
      shell(
        <PeopleRecordEditor
          entity={entity}
          workspace={{ data: state.native, command: vi.fn(), isSaving: false }}
          onClose={vi.fn()}
        />,
      );
      expect(
        screen.queryByLabelText(/^Distribuição da meta/),
      ).not.toBeInTheDocument();
    },
  );
});

describe("distribuição nativa na cobertura", () => {
  function nativeTeam({ withoutSchedule = false } = {}) {
    const day = "2026-11-02";
    state.native.config.pilot_enabled = true;
    state.native.employees = Array.from({ length: 9 }, (_, index) => ({
      id: `person-${index}`,
      name: `Pessoa sintética ${index}`,
      active: true,
    }));
    state.native.schedules = state.native.employees.map((person) => ({
      employee_id: person.id,
      cell_id: PACK,
      cell_name: "Embalagem",
      shift: "1º Turno",
      work_date: day,
      starts_at: `${day}T06:00:00-03:00`,
      ends_at: `${day}T14:00:00-03:00`,
      break_minutes: 0,
      break_intervals: [],
    }));
    if (withoutSchedule) state.native.schedules = [];
    state.native.capacity_models = [
      {
        id: "native-team",
        revision: 1,
        cell_id: PACK,
        cell_name: "Embalagem",
        shift: "1º Turno",
        metric_unit: "pieces",
        model_type: "team_curve",
        team_curve: [{ staff: 9, capacity: 100 }],
        min_staff: 9,
        nominal_capacity: 1000,
        required_skill_ids: [],
        validation_status: "validated",
        calibration_source: "Fixture sintética",
        valid_from: "2026-01-01",
        planning_active: true,
        goal_distribution: "equal",
      },
    ];
    state.goalContext = {
      goals: [
        {
          id: "native-goal",
          date: "2026-07-01",
          sector_id: SECTOR,
          cell_name: "Embalagem",
          shift: "1º Turno",
          metric_unit: "pieces",
          target: 901,
          capacity: 1000,
        },
      ],
      calendar: [],
    };
    return shell(
      <PeopleCapacity />,
      "/capacidade-pessoas?from=2026-11-02&to=2026-11-02&tab=coverage",
    );
  }
  it("abre metas planejadas por pessoa sem coluna de produção individual", async () => {
    const user = userEvent.setup();
    nativeTeam();
    await screen.findByRole('heading', { name: 'Cobertura por dia, turno e célula' });
    // Worker results clear and replace the table while goals finish loading.
    // Resolve the current table on every retry instead of retaining a detached one.
    const coverageTable = () => within(screen.getByRole('heading', { name: 'Cobertura por dia, turno e célula' }).closest('section')).getByRole('table');
    await waitFor(() => expect(within(coverageTable()).getByRole('cell', { name: '901' })).toBeInTheDocument());
    const table = coverageTable();
    await user.click(
      within(table).getByRole("button", { name: "Ver metas por pessoa" }),
    );
    const dialog = screen.getByRole("dialog"),
      distribution = within(dialog).getByRole("table");
    expect(within(distribution).getAllByRole("row")).toHaveLength(10);
    expect(
      within(distribution).getByRole("cell", { name: "101" }),
    ).toBeInTheDocument();
    expect(
      within(distribution).getAllByRole("cell", { name: "100" }),
    ).toHaveLength(8);
    expect(within(dialog).getByText("Meta da célula: 901")).toBeInTheDocument();
    expect(
      within(distribution).queryByRole("columnheader", {
        name: /Produzido|Realizado|Produção individual/,
      }),
    ).not.toBeInTheDocument();
  });
  it("falta de jornada mostra distribuição indisponível sem inventar metas individuais zero", async () => {
    const user = userEvent.setup();
    nativeTeam({ withoutSchedule: true });
    await screen.findByRole('heading', { name: 'Cobertura por dia, turno e célula' });
    // Worker results clear and replace the table while goals finish loading.
    // Resolve the current table on every retry instead of retaining a detached one.
    const coverageTable = () => within(screen.getByRole('heading', { name: 'Cobertura por dia, turno e célula' }).closest('section')).getByRole('table');
    await waitFor(() => expect(within(coverageTable()).getByRole('cell', { name: '901' })).toBeInTheDocument());
    const table = coverageTable();
    await user.click(
      within(table).getByRole("button", { name: "Ver metas por pessoa" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Distribuição ainda indisponível"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Sem participantes confirmados para distribuir a meta.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Meta da célula: 901")).toBeInTheDocument();
    expect(within(dialog).queryByRole("table")).not.toBeInTheDocument();
  });
  it("modelo pausado durante atualização não mantém diálogo de distribuição antiga", async () => {
    const user = userEvent.setup(),
      { client } = nativeTeam();
    await screen.findByRole('heading', { name: 'Cobertura por dia, turno e célula' });
    // Worker results clear and replace the table while goals finish loading.
    // Resolve the current table on every retry instead of retaining a detached one.
    const coverageTable = () => within(screen.getByRole('heading', { name: 'Cobertura por dia, turno e célula' }).closest('section')).getByRole('table');
    await waitFor(() => expect(within(coverageTable()).getByRole('cell', { name: '901' })).toBeInTheDocument());
    const table = coverageTable();
    await user.click(
      within(table).getByRole("button", { name: "Ver metas por pessoa" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    state.native = {
      ...state.native,
      revision: 2,
      capacity_models: state.native.capacity_models.map((model) => ({
        ...model,
        planning_active: false,
        revision: 2,
      })),
    };
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["people-workspace"] });
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
});

describe("recortes seguros das hipóteses industriais", () => {
  const calculate = (source, options = {}) =>
    buildIndustrialReferencePlanning({
      source,
      cells: state.scope.cells,
      sectorId: SECTOR,
      goalContext: {
        goals: [
          {
            id: "goal",
            date: "2026-07-01",
            sector_id: SECTOR,
            cell_name: "Corte",
            shift: "1º Turno",
            metric_unit: "pieces",
            target: 900,
            capacity: 1200,
          },
        ],
        calendar: [],
      },
      from: filters.from,
      to: filters.to,
      ...options,
    });
  it.each([
    ["unidade distinta", { metric_unit: "sheets" }],
    ["início de vigência futuro", { valid_from: "2026-12-01" }],
    ["fim de vigência anterior", { valid_until: "2026-10-31" }],
  ])("não aplica cenário com %s ao mês de peças", (_label, patch) => {
    const scenario = {
      cenario: "Hipótese",
      ano: 2026,
      mes: "Nov",
      cell_id: CUT,
      celula: "Corte",
      turno: "Turno 1",
      metric_unit: "pieces",
      active: true,
      disponiveisbase: 20,
      ...patch,
    };
    const result = calculate(
      {
        ...state.source,
        data: { ...state.source.data, scenarios: [scenario] },
      },
      { scenarioName: "Hipótese" },
    );
    expect(result.rows[0].capacity_month).toBeNull();
    expect(result.rows[0].scenario_name).toBeNull();
    expect(
      result.rows[0].issues.some((message) => message.includes("Cenário")),
    ).toBe(true);
  });
  it.each([
    ["2026-01-01", "2027-01-31"],
    ["2026-11-30", "2026-11-01"],
  ])("rejeita %s → %s mesmo sem metas disponíveis", (from, to) => {
    expect(() =>
      calculate(state.source, { from, to, goalError: "Metas indisponíveis" }),
    ).toThrow(/intervalo válido|366/);
  });
  it("permite exatamente366 dias civis e conserva as13 janelas mensais sem truncamento", () => {
    const result = calculate(state.source, {
      from: "2026-01-01",
      to: "2027-01-01",
      goalError: "Metas indisponíveis",
    });
    expect(result.rows).toHaveLength(13);
    expect(result.rows.every((row) => row.goal === null)).toBe(true);
  });
});

describe('seletores de hipóteses pausadas', () => {
  it('identifica a hipótese industrial pausada e permite retornar à base', async () => {
    const user = userEvent.setup();
    state.source.data.scenarios = [{source_index: 1, cenario: 'Hipótese teste', ano: 2026, mes: 'Nov', cell_id: CUT, turno: 'Turno 1', metric_unit: 'pieces', disponiveisbase: 1, active: true}];
    const {client} = shell(<PeopleIndustrialPlanningPanel workspace={{data:{permissions:{manage_hr_records:true},goalContext:{goals:[],calendar:[]}}}} filters={filters}/>);
    const select = await screen.findByRole('combobox', {name:'Hipótese industrial'});
    await user.selectOptions(select,'Hipótese teste');
    expect(select).toHaveValue('Hipótese teste');
    state.source.data.scenarios[0].active = false;
    state.source.revision++;
    await act(async()=>client.invalidateQueries({queryKey:['people-lsm-source']}));
    await waitFor(()=>expect(within(select).getByRole('option',{name:'Hipótese selecionada indisponível'})).toBeDisabled());
    expect(select).toHaveValue('Hipótese teste');
    await user.selectOptions(select,'');
    expect(select).toHaveValue('');
    expect(screen.queryByText(/Cenário ausente, pausado ou duplicado/)).not.toBeInTheDocument();
  });
  it('identifica o cenário diário pausado e permite retornar ao cenário base', async () => {
    const user = userEvent.setup();
    state.native.scenarios = [{id:'scenario-test',name:'Cenário teste',planning_active:true,status:'draft',results:{rows:[]},input_versions:{}}];
    const {client} = shell(<PeopleCapacity/>);
    const select = await screen.findByRole('combobox',{name:'Comparar cenário de capacidade'});
    await user.selectOptions(select,'scenario-test');
    expect(select).toHaveValue('scenario-test');
    state.native.scenarios[0].planning_active = false;
    state.native.revision++;
    await act(async()=>client.invalidateQueries({queryKey:['people-workspace']}));
    await waitFor(()=>expect(within(select).getByRole('option',{name:'Cenário selecionado indisponível'})).toBeDisabled());
    expect(select).toHaveValue('scenario-test');
    await user.selectOptions(select,'');
    expect(select).toHaveValue('');
    expect(screen.getByRole('heading',{name:'Cobertura por dia, turno e célula'})).toBeInTheDocument();
  });
});

describe('referências chegam antes das metas',()=>{
  it('mantém o painel visível e explicita a consulta pendente sem inventar meta',async()=>{
    shell(<PeopleIndustrialPlanningPanel workspace={{data:{permissions:{manage_hr_records:true},goalContext:null,goalError:null}}} filters={filters}/>);
    await screen.findByRole('heading',{name:'Planejamento industrial vinculado às metas'});
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getAllByText(/Metas nativas indisponíveis/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link',{name:'—'}).length).toBeGreaterThan(0);
  });
});


