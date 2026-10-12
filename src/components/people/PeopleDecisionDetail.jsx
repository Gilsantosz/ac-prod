import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice, PeoplePanel, PeopleTable } from "./PeopleShared";
import { instantLabel } from "./peoplePresentation";
import { DecisionBadge, DecisionCaption } from "./PeopleDecisionDashboard";
import {
  findDecisionCard,
  decisionState,
  decisionUrl,
  decisionRowScope,
  decisionGaps,
} from "./peopleDecisionPresentation";
import {
  decisionTableTools,
  buildDecisionColumns,
  buildTrendColumns,
  buildPcpTaskColumns,
} from "./peopleDecisionTables";
import { decisionNumber as numeric } from "./peopleDecisionPresentation";
import "./peopleDecisionDesign.css";

const primaryOrigins = {
  outside: [
    ["/ferias", "Férias"],
    ["/ausencias", "Ausências"],
  ],
  coverage: [["/capacidade-pessoas", "Capacidade e cobertura"]],
  indispensable_skill: [["/capacidade-pessoas", "Capacidade e cobertura"]],
  exposed_plan: [
    ["/resumo-diario", "Resumo Diário"],
    ["/pcp", "Programação do PCP", { tab: "planning" }],
  ],
  concession_limit: [["/ferias", "Férias e períodos", { tab: "periods" }]],
  forecast_actual: [
    ["/resumo-diario", "Resumo Diário"],
    ["/capacidade-pessoas", "Capacidade e cobertura"],
  ],
  registered_people: [["/pessoas-capacidade", "Cadastro de pessoas"]],
  planned_vacations: [["/ferias", "Férias planejadas", { tab: "planning" }]],
  requested_vacations: [
    ["/ferias", "Solicitações de férias", { tab: "requests" }],
  ],
  approved_vacations: [["/ferias", "Férias aprovadas", { tab: "approved" }]],
  completed_vacations: [["/ferias", "Histórico de férias", { tab: "history" }]],
  pending_validation: [["/pessoas-capacidade", "Cadastros de pessoas"]],
};
const sourceNames = {
  workspace: "Cadastros e jornadas",
  people: "Cadastros e jornadas",
  hr: "Cadastros de RH",
  capacity: "Capacidade e cobertura",
  goals: "Metas vigentes",
  pcp: "Programação do PCP",
  production: "Produção confirmada",
  calendar: "Calendários",
};
const sourceStatus = (value) =>
  ["loading", "pending", "fetching"].includes(value)
    ? "Consultando"
    : ["ready", "available", "success", "confirmed", "ok"].includes(value)
      ? "Confirmada"
      : ["error", "failed", "unavailable"].includes(value)
        ? "Indisponível"
        : "Conferir a origem";

export default function PeopleDecisionDetail(props) {
  return <Detail key={props.detailId} {...props} />;
}
function Detail({
  insights,
  data = {},
  sources = {},
  filters = {},
  buildOriginUrl,
  detailId,
  onBack,
  loading = false,
  error,
}) {
  const [tab, setTab] = useState("evidence");
  const card = findDecisionCard(insights, detailId);
  const href = (path, overrides = {}) =>
    decisionUrl(buildOriginUrl, path, filters, { detail: "", ...overrides });
  const origin = (path, label, row, overrides = {}) => (
    <Link
      className="people-decision-origin"
      aria-label={`${label}: abrir origem com os filtros do recorte`}
      to={href(path, { ...(row ? decisionRowScope(row) : {}), ...overrides })}
    >
      {label}
      <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </Link>
  );
  const references = origin(
    "/pessoas-capacidade",
    "Conferir referências e cadastros",
    null,
    { tab: "references" },
  );
  const back = onBack ? (
    <Button variant="outline" size="sm" onClick={onBack}>
      <ArrowLeft className="size-4" />
      Voltar ao painel
    </Button>
  ) : (
    <Button asChild variant="outline" size="sm">
      <Link to={href("/pessoas-capacidade")}>
        <ArrowLeft className="size-4" />
        Voltar ao painel
      </Link>
    </Button>
  );
  if (!card)
    return (
      <div className="space-y-3">
        {back}
        <Notice
          warning
          title="Detalhe não encontrado"
          text="Esta pergunta não pertence ao painel atual. Volte para escolher uma resposta do recorte."
        />
      </div>
    );
  const state = decisionState(card, error);
  const rows = Array.isArray(card.rows) ? card.rows : [];
  const gaps = decisionGaps(card);
  const registry = [
    "registered_people",
    "planned_vacations",
    "requested_vacations",
    "approved_vacations",
    "completed_vacations",
    "pending_validation",
  ].includes(detailId);
  const coverage = detailId === "coverage";
  const tabs = [
    {
      id: "evidence",
      label: coverage
        ? "Células e turnos"
        : registry
          ? "Registros"
          : "Evidências",
    },
    ...(coverage
      ? [
          { id: "people", label: "Pessoas escaladas" },
          { id: "constraints", label: "Restrições" },
        ]
      : []),
    ...(detailId === "forecast_actual"
      ? [{ id: "trends", label: "Tendência" }]
      : []),
    ...(detailId === "exposed_plan"
      ? [{ id: "pcp_tasks", label: "Tarefas do PCP" }]
      : []),
    { id: "sources", label: "Fontes e origem" },
  ];
  const tableTools = decisionTableTools(data, origin);
  const { commonColumns, personColumn, gapColumn, originColumn } = tableTools;
  const metric = (key, label, suffix = "") =>
    card.metrics?.[key] != null
      ? { key, label, value: numeric(card.metrics[key], suffix) }
      : null;
  const metrics = [
    metric("scheduled_hours", "Horas programadas", " h"),
    metric("available_hours", "Horas disponíveis", " h"),
    metric("unavailable_hours", "Horas indisponíveis", " h"),
    metric("confirmed_risks", "Riscos confirmados na parte conhecida"),
  ].filter(Boolean);

  const personRows = coverage
    ? rows.flatMap((row) =>
        (row.employee_ids || []).map((id) => ({
          id: `${row.id}:${id}`,
          employee_id: id,
          date: row.date,
          cell: row.cell,
          cell_id: row.cell_id,
          shift: row.shift,
          available:
            row.available_people != null &&
            row.available_hours != null &&
            Array.isArray(row.available_employee_ids)
              ? row.available_employee_ids.includes(id)
              : null,
          gaps: row.gaps,
        })),
      )
    : [];
  const constraintRows = coverage
    ? rows.flatMap((row) => {
        const intervals = (row.shortage_intervals || []).map(
          (interval, index) => ({
            ...interval,
            id: `${row.id}:interval:${index}`,
            date: row.date,
            cell: row.cell,
            cell_id: row.cell_id,
            shift: row.shift,
            gaps: row.gaps,
          }),
        );
        return intervals.length
          ? intervals
          : (row.gaps || []).map((gap, index) => ({
              id: `${row.id}:gap:${index}`,
              date: row.date,
              cell: row.cell,
              cell_id: row.cell_id,
              shift: row.shift,
              gaps: [gap],
            }));
      })
    : [];
  const sourceMeta =
    insights?.sourceMetadata?.sources ||
    insights?.sourceMetadata ||
    sources?.sourceMetadata?.sources ||
    sources?.sourceMetadata ||
    {};
  const referencedTasks = new Set(
    rows
      .filter((row) => row.kind === "pcp")
      .flatMap((row) => row.task_ids || []),
  );
  const pcpSource = sources?.pcp || sources?.sources?.pcp;
  const pcpTaskRows =
    pcpSource?.state === "ready" && pcpSource.sector_id === data.sector_id
      ? (pcpSource.tasks || pcpSource.rows || [])
          .filter(
            (task) =>
              referencedTasks.has(task.id) && task.sector_id === data.sector_id,
          )
          .map((task) => ({
            id: task.id,
            date: task.date,
            cell: task.cell,
            cell_id: task.cell_id,
            shift: task.shift,
            unit: task.unit,
            quantity: task.quantity,
            stage: task.stage,
            machine_id: task.machineId,
            plan_id: task.plan_id,
            revision_id: task.revision_id,
            revision_number: task.revision_number,
            revision_status: task.revision_status,
            source_batch_id: task.source_batch_id,
            priority: task.priority,
            sequence: task.sequence,
          }))
      : [];
  const sourceRows = Object.entries(sourceMeta)
    .filter(
      ([, value]) =>
        value && typeof value === "object" && !Array.isArray(value),
    )
    .map(([key, value]) => ({
      id: key,
      title: sourceNames[key] || value.title || "Fonte autorizada",
      status: error
        ? "Indisponível"
        : ["error", "failed", "unavailable"].includes(
              value.status || value.state,
            )
          ? "Indisponível"
          : value.complete === false
            ? "Incompleta"
            : sourceStatus(value.status || value.state),
      revision: error
        ? null
        : (value.revision ?? value.source_revision ?? null),
      updated_at: error ? null : value.fetched_at || null,
      source_updated_at: error ? null : value.updated_at || null,
      route:
        key === "pcp"
          ? "/pcp"
          : key === "production" || key === "goals"
            ? "/resumo-diario"
            : "/pessoas-capacidade",
    }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {back}
        <DecisionCaption
          insights={insights}
          data={data}
          sources={sources}
          filters={filters}
        />
      </div>
      <PeoplePanel
        title={card.title}
        description="Resultado e evidências do recorte autorizado."
      >
        <div className="people-decision-detail-summary">
          <div>
            <p className="text-sm text-muted-foreground">
              {loading
                ? "Confirmando as fontes deste recorte…"
                : error
                  ? "A consulta precisa confirmar a base novamente."
                  : card.hint}
            </p>
            {!loading && (
              <div className="mt-2">
                <DecisionBadge state={state} />
                {registry && state === "measurement" && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Registrado
                  </span>
                )}
              </div>
            )}
          </div>
          {loading ? (
            <div
              className="people-decision-skeleton h-9 w-20"
              aria-hidden="true"
            />
          ) : (
            <strong className="people-decision-value !mt-0" data-state={state}>
              {state === "unavailable" ? (
                "Indisponível"
              ) : (
                <>
                  {numeric(card.value)}
                  {card.unit && (
                    <span className="ml-1 text-sm">{card.unit}</span>
                  )}
                </>
              )}
            </strong>
          )}
        </div>
        {!loading && !error && metrics.length > 0 && (
          <div className="people-decision-detail-metrics">
            {metrics.map((item) => (
              <div key={item.key}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>
        )}
      </PeoplePanel>
      {loading ? (
        <div role="status" className="people-empty">
          <Loader2 className="size-6 animate-spin text-blue-600" />
          Consultando as evidências autorizadas…
        </div>
      ) : (
        <>
          {error ? (
            <Notice
              warning
              title="Evidências indisponíveis nesta consulta"
              text="A última consulta falhou. Dados de cache não confirmam a resposta atual; confira a origem e atualize a base."
            />
          ) : (
            gaps.length > 0 && (
              <Notice warning title="O que falta para concluir esta resposta">
                <ul className="list-disc space-y-1 pl-4 text-xs">
                  {gaps.map((gap) => (
                    <li key={gap}>{gap}</li>
                  ))}
                </ul>
                <div className="mt-3">{references}</div>
              </Notice>
            )
          )}
          <div
            role="tablist"
            aria-label="Evidências da resposta"
            className="people-tabs"
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <PeoplePanel
            title={tabs.find((item) => item.id === tab)?.label || "Evidências"}
          >
            {tab === "sources" ? (
              <div className="space-y-4 p-4">
                <p className="text-xs text-muted-foreground">
                  As origens de pessoas e capacidade mantêm o período e os
                  filtros. O Resumo Diário abre a data da evidência; nesta
                  lista, abre o início do recorte.
                  {detailId === "exposed_plan" &&
                    " A programação geral do PCP abre a seleção de origem. A aba Tarefas do PCP identifica cada plano e revisão publicados."}
                </p>
                <div className="flex flex-wrap gap-4">
                  {(primaryOrigins[detailId] || []).map(
                    ([path, label, overrides]) => (
                      <span key={path}>
                        {origin(
                          path,
                          path === "/resumo-diario"
                            ? `${label} · início do recorte`
                            : label,
                          null,
                          {
                            ...(path === "/resumo-diario"
                              ? { date: filters.from }
                              : {}),
                            ...overrides,
                          },
                        )}
                      </span>
                    ),
                  )}
                  {references}
                </div>
                {sourceRows.length > 0 && (
                  <PeopleTable
                    rows={sourceRows}
                    columns={[
                      { key: "title", label: "Fonte" },
                      { key: "status", label: "Consulta" },
                      {
                        key: "revision",
                        label: "Revisão",
                        render: (row) =>
                          typeof row.revision === "number"
                            ? row.revision
                            : "Confira a origem",
                      },
                      {
                        key: "updated_at",
                        label: "Consulta confirmada em",
                        render: (row) =>
                          row.updated_at
                            ? instantLabel(row.updated_at)
                            : "Não informado",
                      },
                      {
                        key: "source_updated_at",
                        label: "Dados atualizados em",
                        render: (row) =>
                          row.source_updated_at
                            ? instantLabel(row.source_updated_at)
                            : "Não informado",
                      },
                      originColumn(
                        (row) => row.route,
                        "Abrir origem",
                        (row) =>
                          row.route === "/resumo-diario"
                            ? { date: filters.from }
                            : row.route === "/pcp"
                              ? { tab: "planning" }
                              : {},
                      ),
                    ]}
                  />
                )}
              </div>
            ) : error ? (
              <div className="people-empty">
                A consulta precisa ser confirmada para mostrar estas linhas.
              </div>
            ) : tab === "pcp_tasks" ? (
              <div className="space-y-3">
                <p className="px-4 pt-4 text-xs leading-5 text-muted-foreground">
                  Tarefas que compõem a comparação deste recorte. O link abre a
                  importação, o plano, a revisão, a operação e a unidade
                  cadastrados. A programação mostra a revisão completa; use o
                  identificador da tarefa abaixo para conferir a linha
                  correspondente.
                </p>
                <PeopleTable
                  rows={pcpTaskRows}
                  columns={buildPcpTaskColumns(
                    tableTools,
                    pcpSource?.stations || [],
                  )}
                  empty="Não há tarefas com origem confirmada nesta consulta. Confira a fonte do PCP antes de concluir a exposição."
                />
              </div>
            ) : tab === "trends" ? (
              <div className="space-y-3">
                <p className="px-4 pt-4 text-xs leading-5 text-muted-foreground">
                  Comparação de pelo menos três observações da mesma célula,
                  turno, posto e unidade. A previsão é reconstituída com o
                  modelo atual; não é uma previsão arquivada antes da execução.
                  Uma redução do erro absoluto indica aproximação da realização,
                  sem garantir resultados futuros.
                </p>
                <PeopleTable
                  rows={(card.metrics?.trends || []).filter(
                    (row) => row.observations >= 3,
                  )}
                  columns={buildTrendColumns(tableTools)}
                  empty="Indisponível: faltam pelo menos três observações comparáveis na mesma série."
                />
              </div>
            ) : tab === "people" ? (
              <PeopleTable
                rows={personRows}
                empty="Não há pessoas escaladas confirmadas para detalhar neste recorte."
                columns={[
                  ...commonColumns,
                  personColumn,
                  {
                    key: "available",
                    label: "Disponibilidade calculada",
                    render: (row) =>
                      row.available == null
                        ? "Indisponível"
                        : row.available
                          ? "Com horas disponíveis"
                          : "Sem horas disponíveis",
                  },
                  gapColumn,
                  originColumn("/capacidade-pessoas"),
                ]}
              />
            ) : tab === "constraints" ? (
              <PeopleTable
                rows={constraintRows}
                empty={
                  state === "unavailable"
                    ? "A base incompleta não permite concluir a ausência de restrições."
                    : "Nenhuma restrição foi identificada na parte confirmada deste recorte."
                }
                columns={[
                  ...commonColumns,
                  {
                    key: "starts_at",
                    label: "Início da restrição",
                    render: (row) =>
                      row.starts_at
                        ? instantLabel(row.starts_at)
                        : "Indisponível",
                  },
                  {
                    key: "ends_at",
                    label: "Fim da restrição",
                    render: (row) =>
                      row.ends_at ? instantLabel(row.ends_at) : "Indisponível",
                  },
                  {
                    key: "available_people",
                    label: "Pessoas disponíveis",
                    numeric: true,
                    render: (row) => numeric(row.available_people),
                  },
                  {
                    key: "min_staff",
                    label: "Equipe mínima",
                    numeric: true,
                    render: (row) => numeric(row.min_staff),
                  },
                  {
                    key: "missing_skill_ids",
                    label: "Competências sem cobertura",
                    render: (row) =>
                      row.missing_skill_ids?.length
                        ? row.missing_skill_ids
                            .map(
                              (id) =>
                                data.skills?.find((item) => item.id === id)
                                  ?.name || "Competência autorizada",
                            )
                            .join(", ")
                        : "Confira a restrição cadastrada",
                  },
                  gapColumn,
                  originColumn("/capacidade-pessoas"),
                ]}
              />
            ) : (
              <PeopleTable
                rows={rows}
                columns={buildDecisionColumns(detailId, tableTools, data)}
                empty={
                  state === "unavailable"
                    ? "Não há evidências suficientes para concluir esta resposta. Confira as pendências e a origem."
                    : "Nenhum registro atende a este recorte na fonte confirmada."
                }
              />
            )}
          </PeoplePanel>
        </>
      )}
    </div>
  );
}
