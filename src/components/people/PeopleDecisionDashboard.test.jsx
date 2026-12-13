import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PeopleDecisionDashboard from "./PeopleDecisionDashboard";
import { DECISION_CARDS, REGISTRY_CARDS } from "./peopleDecisionPresentation";
import { peopleOriginUrl } from '@/lib/peopleDashboardNavigation';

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
  it('os três indicadores do período usam os mesmos registros agrupados da rosca, sem copiar outras métricas de pessoas', () => {
    const source=insights(99);
    const scoped={permissions:{manage_hr_records:true},employees:[{id:'ana'}],
      vacations:['approved','completed','draft','requested'].map((status,index)=>({id:String(index),employee_id:'ana',status,start_date:filters.from,end_date:filters.to})),
      absences:[{employee_id:'ana',status:'confirmed',starts_at:'2026-10-05T09:00:00Z',ends_at:'2026-10-05T10:00:00Z'}]};
    render(tree({reference:true,insights:source,data:scoped}));
    expect(screen.getByRole('link',{name:'férias confirmadas: ver registros'})).toHaveTextContent('2');
    expect(screen.getByRole('link',{name:'em análise: ver registros'})).toHaveTextContent('2');
    expect(screen.getByRole('link',{name:'indisponibilidades: ver registros'})).toHaveTextContent('1');
    expect(screen.getByRole('link',{name:'em análise: ver registros'})).toHaveAttribute('title',expect.stringContaining('Rascunhos'));
  });
  it('não trata alocações iniciais como realocações e leva quem edita a escala à configuração da Capacidade', () => {
    const origin=(path,overrides)=>peopleOriginUrl(path,{query:filters.query,sectorId:'lsm',revision:7,overrides});
    render(tree({reference:true,buildOriginUrl:origin,data:{permissions:{manage_schedules:true},allocations:[{id:'initial',employee_id:'ana',valid_from:'2024-01-01'}]}}));
    const link=screen.getByRole('link',{name:'realocações: ver registros'});
    expect(link).toHaveTextContent('—');
    expect(link).toHaveAttribute('title',expect.stringContaining('Alocações iniciais não são contadas como realocações'));
    const url=new URL(link.getAttribute('href'),'https://example.test');
    expect(url.pathname).toBe('/capacidade-turno');expect(url.searchParams.get('aba')).toBe('configurar');
    expect(url.searchParams.has('tab')).toBe(false);expect(url.searchParams.has('editor')).toBe(false);
    expect(url.searchParams.get('from')).toBe(filters.from);expect(url.searchParams.getAll('cell')).toEqual(['Corte','Bordo']);
  });
  it('o acesso de leitura de realocações abre o painel da Capacidade sem a configuração', () => {
    render(tree({reference:true,data:{permissions:{manage_schedules:false,manage_hr_records:false}}}));
    const url=new URL(screen.getByRole('link',{name:'realocações: ver registros'}).getAttribute('href'),'https://example.test');
    expect(url.pathname).toBe('/capacidade-turno');expect(url.searchParams.has('aba')).toBe(false);expect(url.searchParams.has('editor')).toBe(false);
  });
  it('a composição de referência não transforma classificação restrita de ausência em zero afastados', () => {
    const source=insights(2);source.registry.cards[0].rows=[{employee_id:'ana',active:true},{employee_id:'bia',active:false}];
    render(tree({reference:true,insights:source,data:{permissions:{manage_hr_records:false},absences:[{employee_id:'ana',type:'ausencia',status:'confirmed',starts_at:'2026-10-05T09:00:00Z'}]}}));
    expect(screen.getByRole('link',{name:'ativos: ver registros'})).toHaveTextContent('1');
    expect(screen.getByRole('link',{name:'inativos: ver registros'})).toHaveTextContent('1');
    expect(screen.getByRole('link',{name:'afastados: ver registros'})).toHaveTextContent('—');
    expect(screen.getByRole('link',{name:'afastados: ver registros'})).not.toHaveTextContent('0');
  });
  it('afastamento encerrado na véspera civil não entra no período por causa da data UTC', () => {
    const source=insights(1);source.registry.cards[0].rows=[{employee_id:'ana',active:true}];
    render(tree({reference:true,insights:source,data:{permissions:{manage_hr_records:true},absences:[{employee_id:'ana',type:'afastamento',status:'closed',starts_at:'2026-10-01T09:00:00Z',ends_at:'2026-10-05T01:00:00Z'}]}}));
    expect(screen.getByRole('link',{name:'afastados: ver registros'})).toHaveTextContent('0');
  });
  it("opens all twelve compact results with the whole scope including repeated cells and shifts", () => {
    render(tree());
    expect(screen.getAllByRole("link")).toHaveLength(12);
    for (const [id, title] of [...DECISION_CARDS, ...REGISTRY_CARDS]) {
      const link = screen.getByRole("link", {
        name: new RegExp(`^${title.replace(/[?]/g, "\\?")}:`),
      });
      const url = new URL(link.getAttribute("href"), "https://example.test");
      // A análise é uma página própria do menu: cada resultado abre nela.
      expect(url.pathname).toBe("/pessoas-analise");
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
