import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  scope: { id: "s1", generation: 1, accountId: "u1", name: "LSM", cells: [] },
  user: { id: "u1", role: "admin", active: true, permissions: {} },
  setup: null,
  board: null,
  saved: [],
  commands: [],
  calendar: null,
  calendarAfter: null,
  release: { ready: true, calendarReady: true, version: "20261211_capacity_engine_absences_v3" },
  machinePanel: [],
  exported: [],
  lotCalls: [],
  lotReply: {},
}));

vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock("@/pages/CellsAndGoals", () => ({ default: (props) => <section aria-label="Cadastro de células">{JSON.stringify(props)}</section> }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceContext: () => state.scope,
}));
vi.mock("@/lib/capacityEngineService", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCapacityRelease: vi.fn(async () => state.release),
  fetchCapacityCalendar: vi.fn(async () => state.calendar),
  executeCapacityCommand: vi.fn(async (args) => { state.commands.push(args); state.calendar = state.calendarAfter ?? state.calendar; return { record: {} }; }),
  fetchCapacitySetupState: vi.fn(async () => state.setup),
  fetchCapacityBoard: vi.fn(async () => state.board),
  capacityLotRpc: vi.fn(async (name, params) => { state.lotCalls.push([name, params]); return typeof state.lotReply[name] === "function" ? state.lotReply[name](params) : state.lotReply[name] ?? null; }),
  saveCapacitySetup: vi.fn(async ({ items }) => { state.saved.push(items); return { count: items.length, results: [] }; }),
}));

// A aba Máquinas reaproveita o painel de produção real por máquina; aqui só importa o setor que ela recebe.
vi.mock("@/components/people/MachineCapacityPanel", () => ({
  default: (props) => { state.machinePanel.push(props); return <section aria-label="Capacidade por máquina">Painel de máquinas</section>; },
}));
vi.mock("@/lib/reports/reportEngine", () => ({
  exportReport: vi.fn(async (report, format) => { state.exported.push({ report, format }); return { filename: `capacidade.${format}` }; }),
}));

import { CUT_PLAN_VERSION } from "@/lib/cutPlanEngine.mjs";
import CapacityEngine from "./CapacityEngine";
import LegacyCapacityRedirect from "./LegacyCapacityRedirect";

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

function Where() {
  const location = useLocation();
  return <output aria-label="endereço">{`${location.pathname}${location.search}`}</output>;
}

function renderPage(entry = "/capacidade-turno") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/capacidade-pessoas" element={<LegacyCapacityRedirect />} />
          <Route path="/capacidade-turno" element={<><CapacityEngine /><Where /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const configuredSetup = () => ({
  ...baseSetup,
  configured: true,
  shift_templates: [{ id: "t1", code: "T1", starts: "06:00:00", ends: "14:00:00", breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4, 5], active: true, revision: 1 }],
  staffing: [{ id: "st1", operator_id: "o1", machine_id: "m1", shift_code: "T1", fraction: 1, valid_from: "2026-01-01", valid_until: null }],
});
const sampleBoard = () => ({
  date: "2026-12-14", shift_code: "T1", pieces_per_cover: 380, line_capacity: 1875, line_covers: 4.93, bottleneck: "colagem",
  stages: [
    { stage_code: "corte", available: 3000, nominal: 3000, machines: 1, fraction: 1, target: null },
    { stage_code: "colagem", available: 1875, nominal: 2500, machines: 4, fraction: 1, target: null },
  ],
  machines: [
    { machine_id: "m1", machine_name: "Biesse 1", stage_code: "corte", coverage: 1, scheduled_minutes: 435, rate_per_hour: 500, rate_source: "tipo", available_capacity: 3000, nominal_capacity: 3000, efficiency: 0.85 },
    { machine_id: "m2", machine_name: "Homag", stage_code: "colagem", coverage: 0, scheduled_minutes: 435, rate_per_hour: 105, rate_source: "sem_taxa", available_capacity: 0, nominal_capacity: 625, efficiency: 0.85 },
  ],
  suggestions: [],
});

// Dois lotes abertos; a Marcenaria recebe 5% das peças e está sem ninguém na escala.
const lotRow = (id, code, changes = {}) => ({ batch_id: id, code, open: true, chosen: true, stale: false, planned: true, pieces: 1000, pending: 1000, sheets: 70, cut_version: CUT_PLAN_VERSION, imported_on: "2026-12-10",
  route_load: { all: 1000, cut: 1000, edge: 800, joinery: 50, packaging: 1000 }, ...changes });
const lotBoard = (lots = [lotRow("b1", "16191"), lotRow("b2", "16190")]) => ({
  ...sampleBoard(), by_lot: true, bottleneck: "marcenaria", line_capacity: 0, lots: { mode: "auto", cut_settings: {}, lots },
  stages: [["corte", "chapas", 150, 150, 0.07], ["colagem", "metros", 2315, 2315, 1.52], ["marcenaria", "pecas", 77.5, 0, 0.05], ["embalagem", "pecas", 1500, 1500, 1]]
    .map(([stage_code, unit, target, available, per_piece]) => ({ stage_code, unit, target, available, nominal: target, per_piece, fraction: per_piece, machines: 1, comparable: true })),
});
const lotRelease = { ready: true, calendarReady: true, lotsReady: true, version: "20261224_capacity_engine_lots_v6" };
const metric = (label) => screen.getByText(label, { selector: "dt" }).parentElement;

describe("Capacidade do turno", () => {
  beforeEach(() => {
    state.saved = []; state.commands = []; state.calendarAfter = null; state.machinePanel = []; state.exported = []; state.lotCalls = []; state.lotReply = {};
    state.user = { id: "u1", role: "admin", active: true, permissions: {} };
    state.release = { ready: true, calendarReady: true, version: "20261211_capacity_engine_absences_v3" };
  });

  it("sem configuração, abre o assistente preenchido e salva tudo de uma vez", async () => {
    state.setup = baseSetup;
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText("Configure a capacidade")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Painel do turno/ })).toBeDisabled();
    expect(screen.getByLabelText("Início do T1")).toHaveValue("06:00");

    await user.click(screen.getByRole("button", { name: /Escala padrão/ }));
    const biesse = screen.getByText("Biesse 1").closest("div");
    expect(within(biesse).getAllByRole("listitem")[0]).toHaveTextContent("Ana");
    const homag = screen.getByText("Homag").closest("div");
    expect(within(homag).getByText("Sem operador neste turno")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Adicionar operadores em Homag (Bordo)"));
    await user.click(screen.getByRole("checkbox", { name: /^Bruno/ }));
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    expect(within(homag).getAllByRole("listitem")[0]).toHaveTextContent("Bruno");

    await user.click(screen.getByRole("button", { name: /Conferir e salvar/ }));
    expect(screen.getByText("Pronto para salvar.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Salvar configuração/ }));
    await waitFor(() => expect(state.saved).toHaveLength(1));
    const items = state.saved[0];
    expect(items.filter((i) => i.entity === "machine")).toHaveLength(2);
    expect(items.filter((i) => i.entity === "staffing").map((i) => i.payload.operator_id).sort()).toEqual(["o1", "o2"]);
  });

  it("conferir: mostra a cobertura por turno e célula e leva à escala das máquinas sem ninguém", async () => {
    state.setup = baseSetup;
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Configure a capacidade");
    await user.click(screen.getByRole("button", { name: /Conferir e salvar/ }));
    expect(screen.getByText("Pronto para salvar.")).toBeInTheDocument();
    const t1 = screen.getByRole("region", { name: "Escala do 1º turno" });
    expect(t1).toHaveTextContent("1 de 2 máquinas com operador");
    expect(t1).toHaveTextContent("1 máquina sem operador na escala");
    expect(within(t1).getByText("Homag")).toBeInTheDocument();
    await user.click(within(t1).getByRole("button", { name: "Escalar no T1" }));
    expect(screen.getByLabelText("Filtrar máquinas por situação")).toHaveValue("sem_operador");
    expect(screen.getByRole("button", { name: "1º turno: 1 de 2 máquinas com operador" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Biesse 1")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Célula Bordo" })).getByText("Sem operador neste turno")).toBeInTheDocument();
  });

  it("escala: marca vários operadores de uma vez, com busca, e muda quem estava em outra máquina", async () => {
    state.setup = { ...baseSetup, operators: [...baseSetup.operators, { id: "o3", name: "Célia", shift_code: "T1", registration: "3003" }, { id: "o4", name: "Davi", shift_code: "T2" }] };
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Configure a capacidade");
    await user.click(screen.getByRole("button", { name: /Escala padrão/ }));
    const homag = screen.getByText("Homag").closest("div");
    const trigger = screen.getByLabelText("Adicionar operadores em Homag (Bordo)");
    await user.click(trigger);
    expect(screen.getByRole("button", { name: "Adicionar" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /^Ana/ }));
    await user.click(screen.getByRole("checkbox", { name: /^Davi/ }));
    // A busca filtra a lista sem perder o que já foi marcado.
    await user.type(screen.getByLabelText("Buscar operador"), "celia");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    await user.click(screen.getByRole("checkbox", { name: /^Célia/ }));
    // Fechar sem adicionar não muda a escala e guarda a seleção.
    await user.keyboard("{Escape}");
    expect(within(homag).getByText("Sem operador neste turno")).toBeInTheDocument();
    expect(trigger).toHaveTextContent("3 selecionados, falta adicionar");
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Adicionar 3" }));
    expect(within(homag).getAllByRole("listitem").map((item) => item.querySelector("span").textContent)).toEqual(["Ana", "Davi", "Célia"]);
    expect(within(screen.getByText("Biesse 1").closest("div")).getByText("Sem operador neste turno")).toBeInTheDocument();
    // Quem já está na máquina deixa de ser opção.
    await user.click(trigger);
    expect(screen.getAllByRole("checkbox").map((o) => o.closest("label").textContent)).toEqual(["Bruno"]);
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: /Salvar configuração/ }));
    await waitFor(() => expect(state.saved).toHaveLength(1));
    expect(state.saved[0].filter((i) => i.entity === "staffing").map((i) => [i.payload.operator_id, i.payload.machine_id, i.payload.shift_code]))
      .toEqual([["o1", "m2", "T1"], ["o4", "m2", "T1"], ["o3", "m2", "T1"]]);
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
    expect(screen.getAllByText("1.875").length).toBeGreaterThanOrEqual(2); // linha e etapa gargalo
    expect(screen.getByText("Perda por ausências").nextElementSibling).toHaveTextContent("625 peças"); // 2.500 possíveis − 1.875
    expect(screen.getByText("gargalo")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Colagem de borda, gargalo da linha" })).toHaveTextContent("Capacidade2.500 peças");
    expect(screen.getByText(/\+525 peças na linha/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeEnabled();
    expect(screen.getByRole("row", { name: /Homag/ })).toHaveTextContent("Sem capacidade");
  });

  it("calendário: tecla G lança folga aqui e mostra o impacto em peças", async () => {
    const { toast } = await import("sonner");
    const success = vi.spyOn(toast, "success");
    state.setup = { ...baseSetup, configured: true, shift_templates: [{ id: "t1", code: "T1", starts: "06:00:00", ends: "14:00:00", active: true }] };
    state.board = null;
    const today = new Date();
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(today);
    state.calendar = { timezone: "America/Sao_Paulo", absences: [], days: [{ date: iso, shift_code: "T1", line_capacity: 2500, nominal_line: 2500, target_line: null }] };
    state.calendarAfter = { timezone: "America/Sao_Paulo", absences: [{ id: "x", operator_id: "o1", operator_name: "Ana", kind: "folga", starts_at: `${iso}T03:00:00Z`, ends_at: new Date(Date.parse(`${iso}T03:00:00Z`) + 86400000).toISOString(), status: "confirmada", revision: 1 }],
      days: [{ date: iso, shift_code: "T1", line_capacity: 1875, nominal_line: 2500, target_line: null }] };
    const user = userEvent.setup();
    renderPage("/capacidade-turno?aba=ausencias");
    const cells = await screen.findAllByRole("gridcell", { name: /^Ana, / });
    const cell = cells.find((c) => c.getAttribute("aria-label").includes(`${iso.slice(8, 10)}/${iso.slice(5, 7)}`));
    expect(await screen.findByTitle(/Linha 2\.500 de 2\.500 \(todos presentes\)/)).toBeInTheDocument();
    cell.focus();
    await user.keyboard("g");
    expect(screen.getByRole("heading", { name: /Folga de Ana/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Lançar" }));
    await waitFor(() => expect(state.commands).toHaveLength(1));
    expect(state.commands[0].payload).toMatchObject({ operator_id: "o1", kind: "folga", start_date: iso, days: 1 });
    await waitFor(() => expect(success).toHaveBeenCalledWith(expect.stringMatching(/Folga de Ana: menos 625 peças/)));
  });

  it("assistente: seletores de busca, célula, turno e situação na matriz e na escala", async () => {
    state.setup = { ...baseSetup, operators: [{ id: "o1", name: "Ana", registration: "1001", shift_code: "T1" }, { id: "o2", name: "Bruno", registration: "2002", shift_code: "T1" }] };
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Configure a capacidade");
    await user.click(screen.getByRole("button", { name: /Habilidades/ }));
    const matrix = () => screen.getAllByRole("row").map((row) => row.textContent);
    expect(screen.getByText(/^Mostrando \d+ de/)).toHaveTextContent("Mostrando 2 de 2 operadores");
    await user.type(screen.getByLabelText("Buscar operadores"), "2002");
    expect(matrix().some((text) => text.startsWith("Bruno"))).toBe(true);
    expect(matrix().some((text) => text.startsWith("Ana"))).toBe(false);
    await user.click(screen.getByRole("button", { name: "Limpar filtros" }));
    await user.selectOptions(screen.getByLabelText("Filtrar operadores por célula"), "Corte");
    expect(screen.getByText(/^Mostrando \d+ de/)).toHaveTextContent("Mostrando 1 de 2 operadores");
    expect(screen.getByText("Matrícula 1001 · Corte")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Filtrar operadores por célula"), "all");
    await user.selectOptions(screen.getByLabelText("Filtrar operadores por situação"), "fora_escala");
    expect(screen.getByText(/^Mostrando \d+ de/)).toHaveTextContent("Mostrando 1 de 2 operadores");
    expect(screen.getByText("Matrícula 2002 · Fora da escala")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Escala padrão/ }));
    expect(screen.getByLabelText("Turno da escala")).toHaveValue("T1");
    await user.selectOptions(screen.getByLabelText("Filtrar máquinas por situação"), "sem_operador");
    expect(screen.getByText(/^Mostrando \d+ de/)).toHaveTextContent("Mostrando 1 de 2 máquinas");
    expect(screen.queryByText("Biesse 1")).not.toBeInTheDocument();
    await user.click(screen.getByLabelText("Adicionar operadores em Homag (Bordo)"));
    // Quem já tem nível na etapa vem primeiro; Ana já está escalada no turno e mostra de onde sai.
    expect(screen.getAllByRole("checkbox").map((o) => o.closest("label").textContent)).toEqual(["Anasai de Biesse 1", "Bruno"]);
    await user.keyboard("{Escape}");
    // Voltar à matriz mantém o filtro escolhido lá.
    await user.click(screen.getByRole("button", { name: /Habilidades/ }));
    expect(screen.getByLabelText("Filtrar operadores por situação")).toHaveValue("fora_escala");
  });

  it("calendário: tocar nos tipos da legenda filtra pessoas e marcas, com vários tipos ao mesmo tempo", async () => {
    state.setup = { ...baseSetup, configured: true, shift_templates: [{ id: "t1", code: "T1", starts: "06:00:00", ends: "14:00:00", active: true }] };
    state.board = null;
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const day = (kind, id, operatorId, name) => ({ id, operator_id: operatorId, operator_name: name, kind, starts_at: `${iso}T03:00:00Z`, ends_at: new Date(Date.parse(`${iso}T03:00:00Z`) + 86400000).toISOString(), status: "confirmada", revision: 1 });
    state.calendar = { timezone: "America/Sao_Paulo", absences: [day("falta", "x1", "o1", "Ana"), day("ferias", "x2", "o2", "Bruno")], days: [] };
    const user = userEvent.setup();
    renderPage("/capacidade-turno?aba=ausencias");
    await screen.findAllByRole("gridcell", { name: /^Ana, / });
    const legend = screen.getByRole("list", { name: "Filtrar por tipo de ausência" });
    const falta = await within(legend).findByRole("button", { name: /^Falta \(F\): 1 no período/ });
    expect(falta).toHaveAttribute("aria-pressed", "false");
    await user.click(falta);
    expect(falta).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/pessoa\(s\) com|Ninguém com/)).toHaveTextContent("1 pessoa(s) com falta");
    expect(screen.queryAllByRole("gridcell", { name: /^Bruno, / })).toHaveLength(0);
    await user.click(within(legend).getByRole("button", { name: /^Férias \(V\): 1 no período/ }));
    expect(screen.getByText(/pessoa\(s\) com|Ninguém com/)).toHaveTextContent("2 pessoa(s) com falta ou férias");
    expect(screen.getAllByRole("gridcell", { name: /^Bruno, / }).length).toBeGreaterThan(0);
    await user.click(within(legend).getByRole("button", { name: /^Atestado \(T\): 0 no período/ }));
    await user.click(screen.getByRole("button", { name: /^Falta \(F\)/ }));
    await user.click(screen.getByRole("button", { name: /^Férias \(V\)/ }));
    expect(screen.getByText(/pessoa\(s\) com|Ninguém com/)).toHaveTextContent("Ninguém com atestado");
    expect(screen.getByText("Nenhuma ausência desses tipos nestas duas semanas.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mostrar todos os tipos" }));
    expect(screen.getAllByRole("gridcell", { name: /^Ana, / }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("gridcell", { name: /^Bruno, / }).length).toBeGreaterThan(0);
  });

  it("calendário: férias vêm do Planejamento e faltas dos apontamentos de absenteísmo (as teclas e as marcas levam até lá)", async () => {
    state.setup = { ...baseSetup, configured: true, shift_templates: [{ id: "t1", code: "T1", starts: "06:00:00", ends: "14:00:00", active: true }] };
    state.board = null;
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    state.calendar = { timezone: "America/Sao_Paulo", days: [], absences: [{ id: "v1", operator_id: "o2", operator_name: "Bruno", kind: "ferias", imported: true,
      starts_at: `${iso}T03:00:00Z`, ends_at: new Date(Date.parse(`${iso}T03:00:00Z`) + 86400000).toISOString(), status: "previa", revision: 1 }] };
    const user = userEvent.setup();
    renderPage("/capacidade-turno?aba=ausencias");
    await screen.findByRole("button", { name: /^Férias \(V\): 1 no período/ });
    const today = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const ana = screen.getAllByRole("gridcell", { name: /^Ana, / }).find((c) => c.getAttribute("aria-label").includes(today));
    ana.focus();
    await user.keyboard("v");
    const routing = () => screen.getByRole("region", { name: "Registrar na tela de origem" });
    expect(within(routing()).getByRole("link", { name: /Planejar férias/ })).toHaveAttribute("href", "/ferias?novo=ferias&operator=o1&sector=s1");
    expect(screen.queryByRole("region", { name: "Lançar ausência" })).not.toBeInTheDocument();
    await user.keyboard("f");
    expect(routing()).toHaveTextContent(/Falta de Ana .*apontamentos de absenteísmo/);
    expect(within(routing()).getByRole("link", { name: /Registrar ausência/ })).toHaveAttribute("href", `/ausencias?novo=ausencia&operator=o1&dia=${iso}&tipo=falta&sector=s1`);
    await user.keyboard("s");
    expect(within(routing()).getByRole("link", { name: /Registrar ausência/ })).toHaveAttribute("href", expect.stringContaining("tipo=falta_parcial"));
    await user.keyboard("g");
    expect(screen.queryByRole("region", { name: "Registrar na tela de origem" })).not.toBeInTheDocument();
    const kinds = within(screen.getByRole("region", { name: "Lançar ausência" })).getAllByRole("option").map((o) => o.textContent);
    expect(kinds).toEqual(["Folga", "Treinamento"]);

    const bruno = screen.getAllByRole("gridcell", { name: /^Bruno, .*Férias/ })[0];
    await user.click(bruno);
    const detail = screen.getByRole("region", { name: "Ausência selecionada" });
    expect(detail).toHaveTextContent("(do Planejamento de férias)");
    expect(within(detail).getByRole("link", { name: /Aprovar no Planejamento de férias/ })).toHaveAttribute("href", "/ferias?operator=o2&sector=s1");
    expect(within(detail).queryByRole("button", { name: "Cancelar ausência" })).not.toBeInTheDocument();
    expect(within(detail).queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
    expect(state.commands).toHaveLength(0);
  });

  it("página única: título Capacidade, aba Produção por máquina com o setor atual e a aba no endereço", async () => {
    state.setup = configuredSetup();
    state.board = sampleBoard();
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Capacidade" })).toBeInTheDocument();
    expect(await screen.findByText("Gargalo: Colagem de borda")).toBeInTheDocument();
    expect(state.machinePanel).toHaveLength(0); // só monta quando a aba abre

    await user.click(screen.getByRole("tab", { name: /Produção por máquina/ }));
    expect(await screen.findByRole("region", { name: "Capacidade por máquina" })).toBeInTheDocument();
    expect(state.machinePanel.at(-1)).toMatchObject({ scopeKey: "s1" });
    expect(screen.getByLabelText("endereço").textContent).toBe("/capacidade-turno?aba=maquinas");

    await user.click(screen.getByRole("tab", { name: /Painel do turno/ }));
    expect(screen.getByLabelText("endereço").textContent).toBe("/capacidade-turno");
  });

  it("Células, máquinas e metas é uma aba: abre pelo endereço, com o recorte do link, e limpa o recorte ao sair", async () => {
    state.setup = configuredSetup();
    state.board = sampleBoard();
    const user = userEvent.setup();
    renderPage("/capacidade-turno?aba=celulas&tab=goals&cell=Corte&shift=1%C2%BA+Turno");
    expect(await screen.findByRole("region", { name: "Cadastro de células" })).toHaveTextContent('{"embedded":true}');
    expect(screen.getByRole("tab", { name: "Células, máquinas e metas" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("tab", { name: /Painel do turno/ }));
    expect(screen.getByLabelText("endereço").textContent).toBe("/capacidade-turno");
    await user.click(screen.getByRole("tab", { name: "Células, máquinas e metas" }));
    expect(screen.getByLabelText("endereço").textContent).toBe("/capacidade-turno?aba=celulas");
  });

  it("a aba de células abre mesmo com o motor indisponível e some para quem não vê células", async () => {
    state.release = { ready: false, calendarReady: false, version: null };
    const { unmount } = renderPage("/capacidade-turno?aba=celulas");
    expect(await screen.findByRole("region", { name: "Cadastro de células" })).toBeInTheDocument();
    unmount();
    state.user = { id: "u2", role: "viewer", active: true, permissions: { view_people_capacity: true, view_cells: false, manage_cells: false } };
    renderPage("/capacidade-turno?aba=celulas");
    expect(await screen.findByRole("region", { name: "Capacidade por máquina" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Células, máquinas e metas" })).not.toBeInTheDocument();
  });

  it("etapa em chapas ou metros aparece com a unidade e fora da conta da linha", async () => {
    state.setup = configuredSetup();
    const board = sampleBoard();
    board.stages[0] = { ...board.stages[0], unit: "chapas", available: 127, nominal: 127, comparable: false };
    state.board = board;
    renderPage();
    const corte = await screen.findByRole("article", { name: "Corte" });
    expect(corte).toHaveTextContent("127 chapas no turno, não compara com peças");
  });

  it("motor ainda não pronto: avisa e mantém a aba Produção por máquina disponível", async () => {
    state.release = { ready: false, calendarReady: false, version: null };
    renderPage("/capacidade-turno?aba=painel");
    expect(await screen.findByText("Em preparação")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Produção por máquina/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Painel do turno/ })).toBeDisabled();
    expect(screen.queryByRole("tab", { name: /Configurar/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Capacidade por máquina" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exportar/ })).toBeDisabled();
  });

  it("abre no dia e no turno vindos de outra tela", async () => {
    const { fetchCapacityBoard } = await import("@/lib/capacityEngineService");
    state.setup = { ...configuredSetup(), shift_templates: [...configuredSetup().shift_templates, { id: "t2", code: "T2", starts: "14:30:00", ends: "22:30:00", active: true }] };
    state.board = sampleBoard();
    renderPage("/capacidade-turno?from=2026-12-15&to=2026-12-15&shift=2%C2%BA+Turno");
    await screen.findByText("Gargalo: Colagem de borda");
    expect(fetchCapacityBoard).toHaveBeenLastCalledWith(expect.objectContaining({ date: "2026-12-15", shiftCode: "T2" }));
  });

  it("exporta o painel do turno em PDF, Excel e CSV", async () => {
    state.setup = configuredSetup();
    state.board = sampleBoard();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Gargalo: Colagem de borda");
    const button = screen.getByRole("button", { name: /Exportar/ });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await user.click(await screen.findByRole("menuitem", { name: /Excel/ }));
    await waitFor(() => expect(state.exported).toHaveLength(1));
    const { report, format } = state.exported[0];
    expect(format).toBe("xlsx");
    expect(report).toMatchObject({ id: "capacidade", title: "Capacidade", filters: { Turno: "T1", Gargalo: "Colagem de borda" } });
    expect(report.tables[0].rows.map((row) => [row.machine, row.operators])).toEqual([["Biesse 1", "Ana"], ["Homag", "Sem operador na escala"]]);
  });

  it("com o calendário aberto, a exportação inclui a linha prevista × meta por dia", async () => {
    state.setup = configuredSetup();
    state.board = sampleBoard();
    // O calendário abre na semana de hoje: o dia do teste precisa estar nela (uma data fixa só passava naquela semana).
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    state.calendar = { timezone: "America/Sao_Paulo", absences: [], days: [{ date: iso, shift_code: "T1", line_capacity: 1875, nominal_line: 2500, target_line: 2000 }] };
    const user = userEvent.setup();
    renderPage("/capacidade-turno?aba=ausencias");
    expect(await screen.findByTitle(/Linha 1\.875 de 2\.000 \(meta\)/)).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /Exportar/ });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await user.click(await screen.findByRole("menuitem", { name: /PDF/ }));
    await waitFor(() => expect(state.exported).toHaveLength(1));
    const calendar = state.exported[0].report.tables.find((table) => table.id === "calendar");
    expect(calendar.rows).toEqual([expect.objectContaining({ date: iso, line: 1875, target_line: 2000, gap: -125, loss: 625 })]);
  });

  it("com lotes do PCP, mostra o que cada etapa precisa para a meta da Embalagem, a meta cadastrada e quem está sem escala", async () => {
    state.release = lotRelease;
    state.setup = configuredSetup();
    state.board = lotBoard();
    state.lotReply = { cap_lot_forecast_v1: { days: 14, stages: [{ stage_code: "embalagem", required: 2000, pending: 2000 }],
      shifts: [{ date: "2026-12-14", shift_code: "T1", available: { embalagem: 0 }, full: { embalagem: 1500 } }, { date: "2026-12-14", shift_code: "T2", available: { embalagem: 0 }, full: { embalagem: 1500 } }] } };
    renderPage();
    expect(await screen.findByText(/Para passar/)).toHaveTextContent("Para passar 1.500 peças na Embalagem neste turno com os lotes 16191 e 16190. A capacidade vem de cada máquina; a meta é o alvo.");
    expect(metric("Linha pelas máquinas")).toHaveTextContent("1.500 peças");
    expect(metric("Linha pelas máquinas")).toHaveTextContent("Equipe completa. Mais ocupada: Colagem de borda, 98% da capacidade.");
    expect(metric("Linha com a escala")).toHaveTextContent("Ninguém na escala: Marcenaria.");
    await waitFor(() => expect(metric("Prazo dos lotes")).toHaveTextContent("Sem prazo"));
    expect(metric("Prazo dos lotes")).toHaveTextContent("Sem ninguém na escala: Embalagem. Com a equipe completa: 14/12, 2º turno.");
    const corte = screen.getByRole("article", { name: "Corte" }), marcenaria = screen.getByRole("article", { name: "Marcenaria" });
    expect(corte).toHaveTextContent("70%da capacidade ocupada");
    expect(corte).toHaveTextContent("Necessário105 chapas1.500 peças");
    expect(marcenaria).toHaveTextContent("Meta77,5 peças");
    expect(marcenaria).toHaveTextContent("sem escala");
    expect(marcenaria).toHaveTextContent("Ninguém na escala deste turno.");
    // O painel não espera nem mistura as consultas de prazo e remanejamento, e a tela não grava nada ao abrir.
    expect(state.lotCalls.map(([name]) => name).sort()).toEqual(["cap_board_suggestions_v1", "cap_lot_forecast_v1"]);
  });

  it("escolhe um lote só para simular ou grava a escolha do setor", async () => {
    const { fetchCapacityBoard } = await import("@/lib/capacityEngineService");
    state.release = lotRelease;
    state.setup = configuredSetup();
    state.board = lotBoard();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Automático · 2 lotes · 2\.000 peças/ }));
    const dialog = screen.getByRole("dialog", { name: "Lotes no cálculo" });
    expect(within(dialog).getByRole("checkbox", { name: /16190/ })).toBeDisabled();
    await user.click(within(dialog).getByRole("radio", { name: /Escolher lotes/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /16190/ }));
    expect(dialog).toHaveTextContent("1 lote · 1.000 peças");
    let release;
    fetchCapacityBoard.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(state.board); }));
    await user.click(within(dialog).getByRole("button", { name: "Só simular" }));
    expect(screen.getByText(/Para passar/)).toBeInTheDocument();
    expect(screen.queryByText(/Calculando a capacidade/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Exportar/ })).toBeDisabled();
    await waitFor(() => expect(fetchCapacityBoard).toHaveBeenLastCalledWith(expect.objectContaining({ batches: ["b1"], lotsReady: true })));
    // Trocar os lotes não apaga o painel enquanto a conta nova não chega; trocar o turno começa do zero.
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: /Exportar/ })).toBeEnabled());
    expect(state.lotCalls.some(([name]) => name === "cap_lot_scope_save_v1")).toBe(false);
    await user.click(await screen.findByRole("button", { name: /Simulação/ }));
    await user.click(screen.getByRole("button", { name: "Usar no setor" }));
    await waitFor(() => expect(state.lotCalls).toContainEqual(["cap_lot_scope_save_v1", { p_mode: "manual", p_batches: ["b1"], p_cut: null }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(fetchCapacityBoard).toHaveBeenLastCalledWith(expect.objectContaining({ batches: null })));
  });

  it("quem só consulta pode simular, mas não troca os lotes do setor", async () => {
    state.release = lotRelease;
    state.setup = { ...configuredSetup(), permissions: { view: true, manage: false, approve: false, configure: false } };
    state.board = lotBoard();
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Automático/ }));
    expect(screen.getByRole("button", { name: "Só simular" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Usar no setor" })).not.toBeInTheDocument();
  });

  it("lote sem plano de corte é preparado uma vez, em segundo plano, e o painel se atualiza", async () => {
    const { fetchCapacityBoard } = await import("@/lib/capacityEngineService");
    state.release = lotRelease;
    state.setup = configuredSetup();
    state.board = lotBoard([lotRow("novo", "16192", { planned: false, sheets: null, route_load: null })]);
    state.lotReply = { cap_lot_pieces_v1: { cut_settings: {}, materials: [{ material: "MDF BRANCO TX 2F 2750X1850X15MM", thickness: 15, pieces: [[1200, 600, 10]] }] },
      cap_lot_plan_save_v1: () => { state.board = lotBoard([lotRow("novo", "16192")]); return {}; } };
    fetchCapacityBoard.mockClear();
    renderPage();
    await waitFor(() => expect(state.lotCalls.filter(([name]) => name === "cap_lot_plan_save_v1")).toHaveLength(1));
    const [, saved] = state.lotCalls.find(([name]) => name === "cap_lot_plan_save_v1");
    expect(saved).toMatchObject({ p_batch: "novo", p_cut: { version: CUT_PLAN_VERSION, materials: [{ pieces: 10 }] } });
    expect(await screen.findByText("70 chapas para 1 lote")).toBeInTheDocument();
    expect(fetchCapacityBoard.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ["/capacidade-pessoas?tab=machines&sector=s1&from=2026-12-01", "/capacidade-turno?aba=maquinas&sector=s1", /Produção por máquina/],
    ["/capacidade-pessoas?tab=models", "/capacidade-turno?aba=configurar", /Configurar/],
    ["/capacidade-pessoas?tab=coverage&editor=allocation", "/capacidade-turno?aba=configurar", /Configurar/],
    ["/capacidade-pessoas?tab=coverage&cell=Corte", "/capacidade-turno", /Painel do turno/],
  ])("o endereço antigo %s abre %s", async (from, to, selected) => {
    state.setup = configuredSetup();
    state.board = sampleBoard();
    renderPage(from);
    expect(await screen.findByRole("heading", { level: 1, name: "Capacidade" })).toBeInTheDocument();
    expect(screen.getByLabelText("endereço").textContent).toBe(to);
    await waitFor(() => expect(screen.getByRole("tab", { name: selected })).toHaveAttribute("aria-selected", "true"));
  });
});
