import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ simulated: [], exported: [] }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {} }));
vi.mock("@/lib/sectorWorkspaceRuntime.mjs", async (original) => ({ ...(await original()), getWorkspaceContext: () => ({ id: "LSM", generation: 1, accountId: "u1", name: "LSM" }) }));
vi.mock("@/lib/capacityEngineService", async (original) => ({
  ...(await original()),
  capacityLotRpc: vi.fn(async (name) => (name === "cap_shift_plan_v1" ? state.plan : null)),
  fetchCapacityCalendar: vi.fn(async () => state.calendar),
  // Banco de mentira: devolve a Embalagem com o que a tela mandou, para conferir que a conta chega lá.
  readOtherSector: vi.fn(async ({ params }) => { state.simulated.push(params.p_events); return { days: [{ shift_code: "T1", before: { stages: [] }, after: { stages: [{ stage_code: "embalagem", available: 1914, line_equivalent: 1914 }] } }] }; }),
}));
vi.mock("@/lib/reports/reportEngine", () => ({ exportReport: vi.fn(async (report, format) => { state.exported.push({ report, format }); return { filename: `montagem.${format}` }; }) }));
import ShiftAssemblyDialog from "./ShiftAssembly";
import { AutomaticPlan } from "./ShiftActions";

const machine = (machine_id, stage_code, crew_required, coverage, nominal) => ({ machine_id, machine_name: machine_id, machine_type_id: `t-${stage_code}`, stage_code, crew_required, coverage, scheduled_minutes: 513,
  nominal_capacity: nominal, available_capacity: nominal * coverage, rate_source: "capacidade_real" });
const board = {
  date: "2026-12-28", shift_code: "T1", by_lot: true,
  machines: [machine("Bancada", "montagem_de_modulo", 3, 1, 600), machine("Projepack", "embalagem", 4, 0.5, 1914), machine("Manual", "embalagem", 2, 0, 500)],
  stages: [{ stage_code: "montagem_de_modulo", unit: "pecas", per_piece: 0.3, fraction: 0.3, target: 600, available: 600, nominal: 600, line_equivalent: 2000, comparable: true },
    { stage_code: "embalagem", unit: "pecas", per_piece: 1, fraction: 1, target: 1500, available: 957, nominal: 2414, line_equivalent: 957, comparable: true }],
};
const staff = (operator_id, machine_id) => ({ id: `s-${operator_id}`, revision: 1, operator_id, machine_id, fraction: 1 });
const skill = (operator_id, stage, level) => ({ operator_id, machine_type_id: `t-${stage}`, machine_id: null, level, valid_until: null });
const setup = {
  workspace: { id: "LSM", generation: 1 }, permissions: { view: true, manage: true },
  shift_templates: [{ code: "T1", starts: "06:00:00", ends: "15:48:00" }],
  operators: ["Bianca", "Igor", "Juliana", "Kaua", "Renato", "Rita", "Luana", "Mateus", "Heitor"].map((name) => ({ id: name.toLowerCase(), name, shift_code: "T1" })),
  skills: [skill("bianca", "embalagem", 4), skill("heitor", "embalagem", 3), skill("luana", "embalagem", 3)],
  machine_types: [{ id: "t-embalagem", stage_code: "embalagem" }, { id: "t-montagem_de_modulo", stage_code: "montagem_de_modulo" }],
  machines: [],
};
const sector = { id: "LSM", name: "LSM" };
function renderWith(node) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
}
const post = (name) => screen.getByRole("article", { name: new RegExp(`^${name}:`) });

describe("montagem do turno", () => {
  beforeEach(() => {
    state.simulated = []; state.exported = [];
    state.plan = { staffing: [staff("bianca", "Bancada"), staff("igor", "Bancada"), staff("juliana", "Bancada"), staff("kaua", "Bancada"), staff("renato", "Projepack"), staff("rita", "Projepack"), staff("luana", "Projepack"), staff("mateus", "Projepack")],
      absent: ["renato", "rita"], moves: [] };
    state.calendar = { timezone: "America/Sao_Paulo", absences: [{ operator_id: "renato", kind: "falta", status: "confirmada", starts_at: "2026-12-28T09:00:00Z", ends_at: "2026-12-28T18:00:00Z" }] };
  });

  it("plano automático mostra por que cada troca: a ausência lançada no posto e o nível de quem vai", async () => {
    const opened = vi.fn();
    renderWith(<AutomaticPlan board={board} setup={setup} sector={sector} scopeKey={["LSM", 1, "u1"]} canManage workspace={setup.workspace} onOpenAssembly={opened} />);
    const why = await screen.findByLabelText("Por que Bianca vai para Projepack");
    expect(why).toHaveTextContent("Renato (falta) e Rita estão ausentes neste turno (ausências lançadas no calendário) e são da escala de Projepack.");
    expect(why).toHaveTextContent("Embalagem passa 957 de 1.500 peças e é a etapa mais fraca da linha.");
    expect(why).toHaveTextContent("Sai de Bancada, que tem 4 pessoas para 3 vagas");
    expect(screen.getByLabelText("Por que Heitor vai para Projepack")).toHaveTextContent("Estava sem posto hoje");
    await userEvent.click(screen.getByRole("button", { name: /Ver na montagem do turno/ }));
    expect(opened.mock.calls[0][0].map((change) => change.person)).toEqual(["bianca", "heitor"]);
  });

  it("move pessoas com toque ou teclado, recalcula a linha, desfaz e volta ao original sem gravar nada", async () => {
    const user = userEvent.setup();
    renderWith(<ShiftAssemblyDialog board={board} setup={setup} sector={sector} scopeKey={["LSM", 1, "u1"]} start={[]} onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("article", { name: /^Projepack: falta 2/ });
    expect(within(post("Projepack")).getByText("Renato")).toBeInTheDocument();
    expect(screen.getByText("Escala do dia")).toBeInTheDocument();

    // Tocar (ou Enter) na pessoa e depois no posto.
    await user.click(screen.getByRole("button", { name: /^Heitor\. Arraste ou toque/ }));
    expect(screen.getByText(/selecionada\. Toque no posto de destino/)).toBeInTheDocument();
    expect(within(post("Manual")).getByRole("button", { name: /Colocar Heitor aqui/ })).toHaveTextContent("nível 3");
    await user.click(within(post("Projepack")).getByRole("button", { name: /Colocar Heitor aqui/ }));
    expect(screen.getByText("Heitor foi para Projepack.")).toBeInTheDocument();
    expect(post("Projepack")).toHaveAccessibleName("Projepack: falta 1");

    // Pelo teclado: Enter na Bianca e Enter no destino.
    screen.getByRole("button", { name: /^Bianca\. Arraste ou toque/ }).focus();
    await user.keyboard("{Enter}");
    within(post("Projepack")).getByRole("button", { name: /Colocar Bianca aqui/ }).focus();
    await user.keyboard("{Enter}");
    expect(post("Projepack")).toHaveAccessibleName("Projepack: completo");
    const line = screen.getByText("Linha do turno").parentElement;
    await waitFor(() => expect(line).toHaveTextContent("1.914"));
    expect(line).toHaveTextContent("957");
    await waitFor(() => expect(screen.getByText("Conferido no banco")).toBeInTheDocument());
    expect(state.simulated.at(-1).map((event) => [event.operator_id, event.from_machine_id ?? null, event.to_machine_id])).toEqual([["heitor", null, "Projepack"], ["bianca", "Bancada", "Projepack"]]);

    // Esc cancela a seleção sem fechar a janela.
    await user.click(screen.getByRole("button", { name: /^Luana/ }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Seleção cancelada.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Desfazer/ }));
    expect(post("Projepack")).toHaveAccessibleName("Projepack: falta 1");
    await user.click(screen.getByRole("button", { name: /Voltar ao original/ }));
    expect(post("Projepack")).toHaveAccessibleName("Projepack: falta 2");
    expect(screen.getByText("Montagem de volta à escala do dia.")).toBeInTheDocument();
  });

  it("baixa o PDF da montagem definitiva e da simulada e copia a mensagem quando não há compartilhar", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderWith(<ShiftAssemblyDialog board={board} setup={setup} sector={sector} scopeKey={["LSM", 1, "u1"]} start={[{ id: "p1", person: "heitor", from: null, to: "Projepack", fraction: 1 }]} onClose={() => {}} />);
    await screen.findByRole("article", { name: /^Projepack: falta 1/ });
    await user.click(screen.getByRole("button", { name: /Exportar/ }));
    await user.click(screen.getAllByRole("menuitem", { name: /PDF/ })[1]);
    await waitFor(() => expect(state.exported).toHaveLength(1));
    expect(state.exported[0].report.title).toBe("Montagem do turno");
    await user.click(screen.getByRole("button", { name: /Exportar/ }));
    await user.click(screen.getAllByRole("menuitem", { name: /PDF/ })[0]);
    await waitFor(() => expect(state.exported).toHaveLength(2));
    expect(state.exported[1].report.tables.find((table) => table.id === "changes").rows).toEqual([{ person: "Heitor", from: "Sem posto", to: "Projepack", level: "Nível 3" }]);
    await user.click(screen.getByRole("button", { name: "Compartilhar" }));
    await user.click(screen.getAllByRole("menuitem", { name: "Enviar mensagem" })[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toMatch(/^🏭 \*MONTAGEM DO TURNO\* · LSM · 28\/12\/2026 · 1º turno\n_Simulação: nada foi gravado na escala_/);
  });
});
