import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import PeopleDecisionDetail from "./PeopleDecisionDetail";
import {
  DECISION_CARDS,
  REGISTRY_CARDS,
  decisionUrl,
} from "./peopleDecisionPresentation";

const filters = {
  from: "2026-10-05",
  to: "2026-10-11",
  query:
    "from=2026-10-05&to=2026-10-11&cell=Corte&cell=Bordo&shift=1%C2%BA+Turno&shift=3%C2%BA+Turno&operator=operator-a&sector=lsm&source_revision=7",
};
const data = {
  sector_id: "lsm",
  revision: 7,
  employees: [
    { id: "person-a", name: "Pessoa sintética A" },
    { id: "person-b", name: "Pessoa sintética B" },
  ],
  skills: [{ id: "skill-a", name: "Operar equipamento sintético" }],
};
const privacy = {
  reason: "PRIVATE_MEDICAL_REASON",
  medical_document: "PRIVATE_FILE_PATH",
  source: { registration: "PRIVATE_REGISTRATION" },
};
const context = {
  id: "row-a",
  date: "2026-10-06",
  cell: "Corte",
  cell_id: "cell-a",
  shift: "1º Turno",
  ...privacy,
};
const interval = {
  id: "vacation-a",
  employee_id: "person-a",
  kind: "vacation",
  status: "approved",
  confirmation: "confirmed",
  start_date: "2026-10-06",
  end_date: "2026-10-09",
  ...privacy,
};
const coverageRows = [
  {
    ...context,
    scheduled_people: 2,
    available_people: 1,
    min_available_people: 1,
    available_hours: 8,
    employee_ids: ["person-a", "person-b"],
    available_employee_ids: ["person-a"],
    risk: true,
    gaps: [],
    shortage_intervals: [
      {
        starts_at: "2026-10-06T09:00:00Z",
        ends_at: "2026-10-06T17:00:00Z",
        available_people: 1,
        min_staff: 2,
        missing_skill_ids: ["skill-a"],
      },
    ],
  },
  {
    ...context,
    id: "row-b",
    cell: "Embalagem",
    shift: "2º Turno",
    scheduled_people: 1,
    available_people: 1,
    min_available_people: 1,
    available_hours: 7,
    employee_ids: ["person-a"],
    available_employee_ids: ["person-a"],
    risk: false,
    gaps: [],
    shortage_intervals: [],
  },
  {
    ...context,
    id: "row-c",
    cell: "Bordo",
    shift: "3º Turno",
    scheduled_people: 1,
    available_people: null,
    min_available_people: null,
    available_hours: null,
    employee_ids: ["person-b"],
    available_employee_ids: null,
    risk: null,
    gaps: ["Intervalo da pausa não confirmado."],
    shortage_intervals: [],
  },
];
const fixtures = {
  outside: [
    interval,
    {
      ...interval,
      id: "absence-a",
      kind: "absence",
      starts_at: "2026-10-06T12:00:00Z",
      ends_at: "2026-10-06T15:00:00Z",
    },
  ],
  coverage: coverageRows,
  indispensable_skill: [
    {
      ...context,
      skill_name: "Operar equipamento sintético",
      holder_names: ["Pessoa sintética A"],
      available_holder_names: [],
      starts_at: "2026-10-06T09:00:00Z",
      ends_at: "2026-10-06T17:00:00Z",
      risk_kind: "uncovered",
      gaps: [],
    },
  ],
  exposed_plan: [
    {
      ...context,
      kind: "goal",
      unit: "pieces",
      quantity: 100,
      estimated_capacity: 70,
      gap: 30,
      risk: true,
      gaps: [],
    },
    {
      ...context,
      id: "task-a",
      kind: "pcp",
      unit: "pieces",
      quantity: 20,
      estimated_capacity: 10,
      gap: 10,
      risk: true,
      gaps: [],
    },
  ],
  concession_limit: [
    {
      ...interval,
      concession_end: "2026-11-30",
      available_days: 20,
      reserved_days: 10,
      days_until_deadline: 49,
      validation_status: "validated",
      risk: true,
      gaps: [],
    },
  ],
  forecast_actual: [
    {
      ...context,
      unit: "pieces",
      estimated_capacity: 100,
      produced: 90,
      difference: -10,
      attainment_pct: 90,
      comparable: true,
      measurement_count: 3,
      model_revision: 2,
      prediction_kind: "reconstructed",
      partial_today: true,
      gaps: [],
    },
  ],
  registered_people: [
    {
      ...interval,
      active: true,
      status: "active",
      cells: ["Corte", "Bordo"],
      shifts: ["1º Turno", "3º Turno"],
    },
  ],
  planned_vacations: [
    { ...interval, status: "draft", confirmation: "planned", projected: true },
  ],
  requested_vacations: [{ ...interval, status: "in_review" }],
  approved_vacations: [interval],
  completed_vacations: [{ ...interval, status: "completed" }],
  pending_validation: [
    {
      ...interval,
      entity: "vacation_period",
      name: "Período sintético",
      status: "pending",
      gaps: ["Validar saldo."],
    },
  ],
};
const trends = [
  {
    ...context,
    unit: "pieces",
    observations: 3,
    from: "2026-10-05",
    to: "2026-10-07",
    mean_absolute_error_pct: 12,
    slope_pct_per_day: -2,
    trend: "closer",
  },
];
const allInsights = () => ({
  metadata: { source_revision: 7 },
  sourceMetadata: {
    production: {
      state: "ready",
      complete: true,
      source_revision: 7,
      updated_at: "2026-10-06T17:00:00Z",
    },
    pcp: { state: "error", complete: false, source_revision: 5 },
  },
  cards: DECISION_CARDS.map(([id, title]) => ({
    id,
    title,
    value: 3,
    state: "measurement",
    hint: "Base confirmada.",
    gaps: [],
    rows: fixtures[id],
    metrics:
      id === "coverage"
        ? { scheduled_hours: 23, available_hours: 15, confirmed_risks: 1 }
        : id === "forecast_actual"
          ? { trends }
          : {},
  })),
  registry: {
    cards: REGISTRY_CARDS.map(([id, title]) => ({
      id,
      title,
      value: 1,
      state: "measurement",
      hint: "Registro confirmado.",
      gaps: [],
      rows: fixtures[id],
    })),
  },
});
const tree = (id = "coverage", props = {}) => (
  <MemoryRouter>
    <PeopleDecisionDetail
      insights={allInsights()}
      data={data}
      filters={filters}
      detailId={id}
      {...props}
    />
  </MemoryRouter>
);
const urlOf = (link) =>
  new URL(link.getAttribute("href"), "https://example.test");

describe("Pessoas decision evidence and origins", () => {
  it.each([...DECISION_CARDS, ...REGISTRY_CARDS])(
    "renders authorized evidence for %s without private record fields",
    (id, title) => {
      render(tree(id));
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      expect(screen.getByRole("table")).toBeInTheDocument();
      expect(
        screen.queryByText("PRIVATE_MEDICAL_REASON"),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("PRIVATE_FILE_PATH")).not.toBeInTheDocument();
      expect(
        screen.queryByText("PRIVATE_REGISTRATION"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Salvar|Aprovar|Aplicar/ }),
      ).not.toBeInTheDocument();
    },
  );
  it("details all three shifts, people and concrete coverage constraints", async () => {
    const user = userEvent.setup();
    render(tree());
    const table = screen.getByRole("table");
    for (const label of [
      "Corte",
      "Embalagem",
      "Bordo",
      "1º Turno",
      "2º Turno",
      "3º Turno",
    ])
      expect(within(table).getByText(label)).toBeInTheDocument();
    expect(within(table).getAllByText("Indisponível").length).toBeGreaterThan(
      0,
    );
    await user.click(screen.getByRole("tab", { name: "Pessoas escaladas" }));
    expect(
      within(screen.getByRole("table")).getAllByText("Pessoa sintética A"),
    ).toHaveLength(2);
    expect(
      within(screen.getByRole("table")).getAllByText("Pessoa sintética B"),
    ).toHaveLength(2);
    expect(
      within(screen.getByRole("table")).getByText("Sem horas disponíveis"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Restrições" }));
    expect(
      within(screen.getByRole("table")).getByText(
        "Operar equipamento sintético",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText(
        "Intervalo da pausa não confirmado.",
      ),
    ).toBeInTheDocument();
  });
  it("keeps incomplete results unavailable while exposing only known partial evidence and references", () => {
    const source = allInsights();
    source.cards[1] = {
      ...source.cards[1],
      value: null,
      state: "unavailable",
      gaps: ["Falta confirmar uma jornada."],
    };
    render(tree("coverage", { insights: source }));
    expect(
      screen.getByText("O que falta para concluir esta resposta"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Falta confirmar uma jornada."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Riscos confirmados na parte conhecida"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Conferir referências e cadastros:/ }),
    ).toHaveAttribute("href", expect.stringContaining("tab=references"));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
  it("hides cached evidence during loading and after a query failure", () => {
    const view = render(tree("coverage", { loading: true }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Consultando as evidências",
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("15 h")).not.toBeInTheDocument();
    view.rerender(
      tree("coverage", { error: new Error("PRIVATE_INTERNAL_ERROR") }),
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("15 h")).not.toBeInTheDocument();
    expect(
      screen.queryByText("PRIVATE_INTERNAL_ERROR"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Evidências indisponíveis nesta consulta"),
    ).toBeInTheDocument();
  });
  it("opens row-level férias and ausências with person, period and correct vacation tab", () => {
    render(tree("outside"));
    const links = within(screen.getByRole("table")).getAllByRole("link", {
      name: /Abrir origem:/,
    });
    expect(links).toHaveLength(2);
    expect(urlOf(links[0]).pathname).toBe("/ferias");
    expect(urlOf(links[0]).searchParams.get("tab")).toBe("approved");
    expect(urlOf(links[1]).pathname).toBe("/ausencias");
    for (const link of links) {
      const url = urlOf(link);
      expect(url.searchParams.get("employee")).toBe("person-a");
      expect(url.searchParams.get("from")).toBe(filters.from);
      expect(url.searchParams.get("to")).toBe(filters.to);
      expect(url.searchParams.getAll("cell")).toEqual(["Corte", "Bordo"]);
      expect(url.searchParams.getAll("shift")).toEqual([
        "1º Turno",
        "3º Turno",
      ]);
      expect(url.searchParams.get("sector")).toBe("lsm");
    }
  });
  it("opens production on the exact evidence date and PCP directly on planning", () => {
    render(tree("exposed_plan"));
    const links = within(screen.getByRole("table")).getAllByRole("link", {
      name: /Abrir origem:/,
    });
    const daily = urlOf(links[0]);
    expect(daily.pathname).toBe("/resumo-diario");
    expect(daily.searchParams.get("date")).toBe("2026-10-06");
    expect(daily.searchParams.get("from")).toBe("2026-10-06");
    expect(daily.searchParams.get("to")).toBe("2026-10-06");
    expect(daily.searchParams.get("cell")).toBe("Corte");
    const pcp = urlOf(links[1]);
    expect(pcp.pathname).toBe("/pcp");
    expect(pcp.searchParams.get("tab")).toBe("planning");
  });
  it("shows source confirmation state without claiming the annual calendar has the same date range", async () => {
    const user = userEvent.setup();
    const buildOriginUrl = vi.fn((path, overrides) =>
      decisionUrl(undefined, path, filters, overrides),
    );
    render(tree("outside", { buildOriginUrl }));
    await user.click(screen.getByRole("tab", { name: "Fontes e origem" }));
    expect(screen.getAllByText("Confirmada").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Indisponível").length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", { name: /Calendário/ }),
    ).not.toBeInTheDocument();
    const férias = screen.getByRole("link", {
      name: "Férias: abrir origem com os filtros do recorte",
    });
    expect(urlOf(férias).searchParams.getAll("cell")).toEqual([
      "Corte",
      "Bordo",
    ]);
    expect(buildOriginUrl).toHaveBeenCalledWith("/ferias", { detail: "" });
  });
  it("shows every authorized cell and shift in the registry without arbitrarily choosing one", () => {
    render(tree("registered_people"));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Corte, Bordo")).toBeInTheDocument();
    expect(within(table).getByText("1º Turno, 3º Turno")).toBeInTheDocument();
  });
  it("shows reconstruction, partial today and trend only for at least three comparable observations", async () => {
    const user = userEvent.setup();
    render(tree("forecast_actual"));
    expect(
      within(screen.getByRole("table")).getByText("Previsão reconstituída"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText(
        "Dia atual · realização parcial",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Tendência" }));
    expect(
      screen.getByText(/não é uma previsão arquivada antes da execução/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("Mais próxima da realização"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("-2 p.p."),
    ).toBeInTheDocument();
  });
  it("does not synthesize a trend from two observations", async () => {
    const user = userEvent.setup();
    const source = allInsights();
    source.cards[5] = {
      ...source.cards[5],
      value: null,
      state: "unavailable",
      metrics: { trends: [{ ...trends[0], observations: 2 }] },
    };
    render(tree("forecast_actual", { insights: source }));
    await user.click(screen.getByRole("tab", { name: "Tendência" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Indisponível: faltam pelo menos três observações comparáveis na mesma série.",
      ),
    ).toBeInTheDocument();
  });
  it("opens each published PCP revision only from referenced and same-sector tasks", async () => {
    const user = userEvent.setup();
    const source = allInsights();
    source.cards[3].rows[1] = {
      ...source.cards[3].rows[1],
      task_ids: ["task-ref-a", "task-cross-b"],
    };
    const task = {
      id: "task-ref-a",
      sector_id: "lsm",
      date: "2026-10-06",
      cell: "Corte",
      shift: "1º Turno",
      quantity: 20,
      unit: "pieces",
      priority: 1,
      sequence: 2,
      plan_id: "plan-a",
      revision_id: "revision-a",
      revision_number: 3,
      revision_status: "published",
      source_batch_id: "batch-a",
      stage: "cut",
      machineId: "machine-a",
      ...privacy,
    };
    render(
      tree("exposed_plan", {
        insights: source,
        sources: {
          pcp: {
            state: "ready",
            sector_id: "lsm",
            tasks: [
              task,
              { ...task, id: "task-unreferenced" },
              { ...task, id: "task-cross-b", sector_id: "cs" },
            ],
            stations: [{ id: "machine-a", name: "Posto sintético A" }],
          },
        },
      }),
    );
    await user.click(screen.getByRole("tab", { name: "Tarefas do PCP" }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("R3")).toBeInTheDocument();
    expect(within(table).getByText("Posto sintético A")).toBeInTheDocument();
    expect(
      screen.queryByText("PRIVATE_MEDICAL_REASON"),
    ).not.toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    const url = urlOf(
      within(table).getByRole("link", { name: /Abrir esta revisão:/ }),
    );
    expect(url.pathname).toBe("/pcp");
    expect(url.searchParams.get("importId")).toBe("batch-a");
    expect(url.searchParams.get("planId")).toBe("plan-a");
    expect(url.searchParams.get("revisionId")).toBe("revision-a");
    expect(url.searchParams.get("operation")).toBe("cut");
    expect(url.searchParams.get("unit")).toBe("pieces");
    expect(url.searchParams.get("tab")).toBe("planning");
    expect(url.searchParams.get("date")).toBeNull();
    expect(url.searchParams.get("sector")).toBe("lsm");
    expect(url.searchParams.get("source_revision")).toBe("7");
  });
  it("shows férias as inclusive civil dates even when the source also provides an exclusive return instant", () => {
    const source = allInsights();
    source.cards[0].rows = [
      {
        ...interval,
        starts_at: "2026-10-06T03:00:00Z",
        ends_at: "2026-10-10T03:00:00Z",
      },
    ];
    render(tree("outside", { insights: source }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("06/10/2026")).toBeInTheDocument();
    expect(within(table).getByText("09/10/2026")).toBeInTheDocument();
    expect(within(table).queryByText(/10\/10\/2026/)).not.toBeInTheDocument();
  });
  it("does not call an incomplete source confirmed or retain cached confirmation after an error", async () => {
    const user = userEvent.setup();
    const source = allInsights();
    source.sourceMetadata.production.complete = false;
    const view = render(tree("outside", { insights: source }));
    await user.click(screen.getByRole("tab", { name: "Fontes e origem" }));
    expect(
      within(screen.getByRole("table")).getByText("Incompleta"),
    ).toBeInTheDocument();
    view.rerender(
      tree("outside", { insights: source, error: new Error("PRIVATE_ERROR") }),
    );
    expect(
      within(screen.getByRole("table")).queryByText("Confirmada"),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).queryByText("Incompleta"),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getAllByText("Indisponível"),
    ).toHaveLength(2);
  });
  it("separates the time of the successful query from the last data change", async () => {
    const user = userEvent.setup();
    const source = allInsights();
    source.sourceMetadata.production.updated_at = "2026-10-02T12:00:00Z";
    source.sourceMetadata.production.fetched_at = "2026-10-12T14:00:00Z";
    render(tree("outside", { insights: source }));
    await user.click(screen.getByRole("tab", { name: "Fontes e origem" }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Consulta confirmada em")).toBeInTheDocument();
    expect(within(table).getByText("Dados atualizados em")).toBeInTheDocument();
    expect(within(table).getByText("12/10/2026, 11:00")).toBeInTheDocument();
    expect(within(table).getByText("02/10/2026, 09:00")).toBeInTheDocument();
  });
  it("uses the supplied back handler and resets detail tabs after the selected question changes", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const view = render(tree("coverage", { onBack }));
    await user.click(screen.getByRole("button", { name: "Voltar ao painel" }));
    expect(onBack).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("tab", { name: "Pessoas escaladas" }));
    view.rerender(tree("outside", { onBack }));
    expect(screen.getByRole("tab", { name: "Evidências" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
