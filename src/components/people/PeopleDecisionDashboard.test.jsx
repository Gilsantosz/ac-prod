import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PeopleDecisionDashboard from "./PeopleDecisionDashboard";
import { DECISION_CARDS, REGISTRY_CARDS } from "./peopleDecisionPresentation";

const filters = {
  from: "2026-10-05",
  to: "2026-10-11",
  query:
    "from=2026-10-05&to=2026-10-11&cell=Corte&cell=Bordo&shift=1%C2%BA+Turno&shift=3%C2%BA+Turno&employee=employee-a&operator=operator-a&sector=lsm&source_revision=7",
};
const insights = (value = 17) => ({
  metadata: { source_revision: 7 },
  cards: DECISION_CARDS.map(([id, title]) => ({
    id,
    title,
    value,
    state: "measurement",
    hint: "Base confirmada neste recorte.",
    rows: [],
    gaps: [],
  })),
  registry: {
    cards: REGISTRY_CARDS.map(([id, title]) => ({
      id,
      title,
      value,
      state: "measurement",
      hint: "Cadastro autorizado.",
      rows: [],
      gaps: [],
    })),
  },
});
const tree = (props = {}) => (
  <MemoryRouter>
    <PeopleDecisionDashboard
      insights={insights()}
      filters={filters}
      {...props}
    />
  </MemoryRouter>
);

describe("Pessoas dashboard decisions and registry", () => {
  it("opens all twelve compact results with the whole scope including repeated cells and shifts", () => {
    render(tree());
    expect(screen.getAllByRole("link")).toHaveLength(12);
    for (const [id, title] of [...DECISION_CARDS, ...REGISTRY_CARDS]) {
      const link = screen.getByRole("link", {
        name: new RegExp(`^${title.replace(/[?]/g, "\\?")}:`),
      });
      const url = new URL(link.getAttribute("href"), "https://example.test");
      expect(url.pathname).toBe("/pessoas-capacidade");
      expect(url.searchParams.get("detail")).toBe(id);
      expect(url.searchParams.getAll("cell")).toEqual(["Corte", "Bordo"]);
      expect(url.searchParams.getAll("shift")).toEqual([
        "1º Turno",
        "3º Turno",
      ]);
      expect(url.searchParams.get("from")).toBe(filters.from);
      expect(url.searchParams.get("to")).toBe(filters.to);
      expect(url.searchParams.get("employee")).toBe("employee-a");
      expect(url.searchParams.get("operator")).toBe("operator-a");
      expect(url.searchParams.get("sector")).toBe("lsm");
      expect(url.searchParams.get("source_revision")).toBe("7");
    }
    expect(screen.getAllByText("Registrado")).toHaveLength(6);
    expect(screen.getAllByText("Medição")).toHaveLength(12);
  });
  it("keeps a confirmed zero and marks unknown or unavailable values without inventing zero", () => {
    const source = insights(0);
    source.cards[1] = {
      ...source.cards[1],
      value: null,
      state: "unavailable",
      gaps: ["Falta jornada confirmada."],
    };
    source.registry.cards[1] = {
      ...source.registry.cards[1],
      value: null,
      state: "unavailable",
    };
    render(tree({ insights: source }));
    const known = screen.getByRole("link", {
      name: "Quem está fora?: ver detalhes e origem",
    });
    expect(within(known).getByText("0")).toBeInTheDocument();
    expect(within(known).queryByText("Indisponível")).not.toBeInTheDocument();
    const missing = screen.getByRole("link", {
      name: "Como está a cobertura?: ver detalhes e origem",
    });
    expect(within(missing).getAllByText("Indisponível")).toHaveLength(2);
    expect(within(missing).queryByText("0")).not.toBeInTheDocument();
    expect(
      within(missing).getByText("Falta jornada confirmada."),
    ).toBeInTheDocument();
  });
  it("does not present cached values or hints as confirmed while the new recorte loads", () => {
    render(tree({ loading: true }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Confirmando as fontes",
    );
    expect(screen.queryByText("17")).not.toBeInTheDocument();
    expect(screen.queryByText("Medição")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Base confirmada neste recorte."),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(12);
  });
  it("invalidates cached precise values on query failure and does not expose raw errors", () => {
    render(tree({ error: new Error("PRIVATE_INTERNAL_ERROR") }));
    expect(screen.queryByText("17")).not.toBeInTheDocument();
    expect(screen.queryByText("Medição")).not.toBeInTheDocument();
    expect(
      screen.queryByText("PRIVATE_INTERNAL_ERROR"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Não foi possível confirmar os dados"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Indisponível")).toHaveLength(24);
  });
  it("distinguishes estimates and updates the source caption when the revision changes", () => {
    const source = insights();
    source.cards[0].state = "estimate";
    const view = render(tree({ insights: source }));
    expect(screen.getByText("Estimativa")).toBeInTheDocument();
    expect(screen.getByText("Revisão da fonte: 7")).toBeInTheDocument();
    view.rerender(
      tree({ insights: { ...source, metadata: { source_revision: 8 } } }),
    );
    expect(screen.getByText("Revisão da fonte: 8")).toBeInTheDocument();
    expect(screen.queryByText("Revisão da fonte: 7")).not.toBeInTheDocument();
  });
  it("reads only the numeric workspace revision from composite source metadata", () => {
    const source = insights();
    source.metadata.source_revision = {
      workspace_revision: 11,
      reference: "fingerprint-private",
      pcp_revision_ids: ["pcp-a"],
    };
    render(tree({ insights: source }));
    expect(screen.getByText("Revisão da fonte: 11")).toBeInTheDocument();
    expect(screen.queryByText("fingerprint-private")).not.toBeInTheDocument();
    for (const link of screen.getAllByRole("link"))
      expect(link.getAttribute("href")).not.toContain("[object Object]");
  });
});
