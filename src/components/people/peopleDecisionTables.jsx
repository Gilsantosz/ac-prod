import { getUnitLabel } from "@/lib/productionUnitRules";
import { PeopleStatus } from "./PeopleShared";
import { DecisionBadge } from "./PeopleDecisionDashboard";
import { civilDate, instantLabel } from "./peoplePresentation";
import {
  decisionPersonName,
  decisionNumber as numeric,
} from "./peopleDecisionPresentation";

const cell = (row) => row.cell || row.cell_name || "Célula não confirmada";
const risk = (value) =>
  value == null
    ? "Indisponível"
    : value
      ? "Risco identificado"
      : "Sem risco identificado na base";
const unit = (row) =>
  row.unit ? getUnitLabel(row.unit) : "Unidade não confirmada";
const vacationTab = (row) =>
  ["approved", "in_progress"].includes(row.status)
    ? "approved"
    : ["completed", "cancelled", "rejected"].includes(row.status)
      ? "history"
      : ["requested", "in_review", "under_review"].includes(row.status)
        ? "requests"
        : "planning";
const boundValues = (values) =>
  Array.isArray(values) && values.length
    ? values.filter((value) => typeof value === "string").join(", ") ||
      "Indisponível"
    : "Confira os vínculos cadastrados";

export function decisionTableTools(data, origin) {
  const commonColumns = [
    { key: "date", label: "Data", render: (row) => civilDate(row.date) },
    { key: "cell", label: "Célula", render: cell },
    {
      key: "shift",
      label: "Turno",
      render: (row) => row.shift || "Turno não confirmado",
    },
  ];
  const personColumn = {
    key: "employee",
    label: "Colaborador",
    render: (row) => decisionPersonName(row, data),
  };
  const statusColumn = {
    key: "status",
    label: "Situação",
    render: (row) => (
      <PeopleStatus status={row.status || row.validation_status} />
    ),
  };
  const gapColumn = {
    key: "gaps",
    label: "Restrições / pendências",
    render: (row) =>
      Array.isArray(row.gaps) && row.gaps.length
        ? row.gaps.filter((item) => typeof item === "string").join(" · ")
        : "Sem pendência declarada nesta linha",
  };
  const originColumn = (route, label = "Abrir origem", overrides = {}) => ({
    key: "origin",
    label: "Origem",
    render: (row) =>
      origin(
        typeof route === "function" ? route(row) : route,
        label,
        row,
        typeof overrides === "function" ? overrides(row) : overrides,
      ),
  });
  return {
    commonColumns,
    personColumn,
    statusColumn,
    gapColumn,
    originColumn,
    origin,
  };
}

export function buildDecisionColumns(detailId, tools, data) {
  const {
    commonColumns,
    personColumn,
    statusColumn,
    gapColumn,
    originColumn,
    origin,
  } = tools;
  if (
    detailId === "outside" ||
    [
      "planned_vacations",
      "requested_vacations",
      "approved_vacations",
      "completed_vacations",
    ].includes(detailId)
  )
    return [
      personColumn,
      {
        key: "kind",
        label: "Registro",
        render: (row) =>
          row.kind === "vacation"
            ? "Férias"
            : row.kind === "absence"
              ? "Indisponibilidade"
              : "Indisponível",
      },
      {
        key: "start",
        label: "Início",
        render: (row) =>
          row.kind !== "vacation" && row.starts_at
            ? instantLabel(row.starts_at)
            : civilDate(row.start_date),
      },
      {
        key: "end",
        label: "Fim",
        render: (row) =>
          row.kind !== "vacation" && row.ends_at
            ? instantLabel(row.ends_at)
            : row.end_date
              ? civilDate(row.end_date)
              : "Retorno não informado",
      },
      statusColumn,
      {
        key: "confirmation",
        label: "Base",
        render: (row) => (
          <DecisionBadge
            state={
              row.confirmation === "planned" || row.projected
                ? "estimate"
                : row.confirmation === "confirmed"
                  ? "measurement"
                  : "unavailable"
            }
          />
        ),
      },
      {
        key: "has_schedule",
        label: "Jornada no recorte",
        render: (row) =>
          row.has_schedule === true
            ? "Jornada cadastrada"
            : row.has_schedule === false
              ? "Sem jornada cadastrada"
              : "Confira a escala",
      },
      originColumn(
        (row) => (row.kind === "absence" ? "/ausencias" : "/ferias"),
        "Abrir origem",
        (row) => (row.kind === "absence" ? {} : { tab: vacationTab(row) }),
      ),
    ];
  if (detailId === "coverage")
    return [
      ...commonColumns,
      {
        key: "scheduled_people",
        label: "Escalados",
        numeric: true,
        render: (row) => numeric(row.scheduled_people),
      },
      {
        key: "available_people",
        label: "Com disponibilidade",
        numeric: true,
        render: (row) => numeric(row.available_people),
      },
      {
        key: "min_available_people",
        label: "Mínimo no intervalo",
        numeric: true,
        render: (row) => numeric(row.min_available_people),
      },
      {
        key: "available_hours",
        label: "Horas disponíveis",
        numeric: true,
        render: (row) => numeric(row.available_hours, " h"),
      },
      { key: "risk", label: "Cobertura", render: (row) => risk(row.risk) },
      gapColumn,
      originColumn("/capacidade-pessoas"),
    ];
  if (detailId === "indispensable_skill")
    return [
      ...commonColumns,
      {
        key: "skill_name",
        label: "Competência",
        render: (row) => row.skill_name || "Competência não confirmada",
      },
      {
        key: "holder_names",
        label: "Pessoas habilitadas",
        render: (row) => (row.holder_names || []).join(", ") || "Indisponível",
      },
      {
        key: "available_holder_names",
        label: "Habilitados disponíveis",
        render: (row) =>
          Array.isArray(row.available_holder_names)
            ? row.available_holder_names.join(", ") ||
              "Nenhum confirmado neste intervalo"
            : "Indisponível",
      },
      {
        key: "interval",
        label: "Intervalo",
        render: (row) =>
          row.starts_at && row.ends_at
            ? `${instantLabel(row.starts_at)} a ${instantLabel(row.ends_at)}`
            : "Indisponível",
      },
      {
        key: "risk_kind",
        label: "Restrição",
        render: (row) =>
          row.risk_kind === "single_holder"
            ? "Uma pessoa habilitada · sem redundância"
            : row.risk_kind === "uncovered"
              ? "Competência sem cobertura"
              : "Indisponível",
      },
      gapColumn,
      originColumn("/capacidade-pessoas"),
    ];
  if (detailId === "exposed_plan")
    return [
      ...commonColumns,
      {
        key: "kind",
        label: "Compromisso",
        render: (row) =>
          row.kind === "goal" ? "Meta vigente" : "Tarefa do PCP",
      },
      { key: "unit", label: "Unidade", render: unit },
      {
        key: "quantity",
        label: "Quantidade",
        numeric: true,
        render: (row) => numeric(row.quantity),
      },
      {
        key: "estimated_capacity",
        label: "Previsão",
        numeric: true,
        render: (row) => numeric(row.estimated_capacity),
      },
      {
        key: "gap",
        label: "Exposição",
        numeric: true,
        render: (row) => numeric(row.gap),
      },
      { key: "risk", label: "Situação", render: (row) => risk(row.risk) },
      gapColumn,
      originColumn(
        (row) => (row.kind === "goal" ? "/resumo-diario" : "/pcp"),
        "Abrir origem",
        (row) =>
          row.kind === "goal" ? { date: row.date } : { tab: "planning" },
      ),
    ];
  if (detailId === "concession_limit")
    return [
      personColumn,
      {
        key: "concession_end",
        label: "Limite concessivo",
        render: (row) => civilDate(row.concession_end),
      },
      {
        key: "days_until_deadline",
        label: "Dias até o limite",
        numeric: true,
        render: (row) => numeric(row.days_until_deadline),
      },
      {
        key: "available_days",
        label: "Saldo validado",
        numeric: true,
        render: (row) => numeric(row.available_days, " dias"),
      },
      {
        key: "reserved_days",
        label: "Reservados",
        numeric: true,
        render: (row) => numeric(row.reserved_days, " dias"),
      },
      statusColumn,
      { key: "risk", label: "Prazo", render: (row) => risk(row.risk) },
      gapColumn,
      originColumn("/ferias", "Abrir origem", { tab: "periods" }),
    ];
  if (detailId === "forecast_actual")
    return [
      ...commonColumns,
      { key: "unit", label: "Unidade", render: unit },
      {
        key: "estimated_capacity",
        label: "Previsão reconstituída",
        numeric: true,
        render: (row) => numeric(row.estimated_capacity),
      },
      {
        key: "produced",
        label: "Produção confirmada",
        numeric: true,
        render: (row) => numeric(row.produced),
      },
      {
        key: "difference",
        label: "Diferença",
        numeric: true,
        render: (row) =>
          row.comparable ? numeric(row.difference) : "Indisponível",
      },
      {
        key: "attainment_pct",
        label: "Realizado / previsão",
        numeric: true,
        render: (row) =>
          row.comparable ? numeric(row.attainment_pct, "%") : "Indisponível",
      },
      {
        key: "comparable",
        label: "Comparação",
        render: (row) =>
          row.comparable
            ? "Mesma célula, turno, posto e unidade"
            : "Bases não comparáveis",
      },
      {
        key: "model_revision",
        label: "Modelo / revisão",
        render: (row) => numeric(row.model_revision),
      },
      {
        key: "partial_today",
        label: "Fechamento",
        render: (row) =>
          row.partial_today
            ? "Dia atual · realização parcial"
            : "Recorte da fonte confirmada",
      },
      gapColumn,
      originColumn("/resumo-diario", "Abrir origem", (row) => ({
        date: row.date,
      })),
    ];
  if (detailId === "registered_people")
    return [
      personColumn,
      {
        key: "status",
        label: "Cadastro",
        render: (row) => (
          <PeopleStatus
            status={
              row.status ||
              (row.active === true
                ? "active"
                : row.active === false
                  ? "inactive"
                  : "pending")
            }
          />
        ),
      },
      {
        key: "cells",
        label: "Células no período",
        render: (row) => boundValues(row.cells),
      },
      {
        key: "shifts",
        label: "Turnos no período",
        render: (row) => boundValues(row.shifts),
      },
      originColumn("/pessoas-capacidade"),
    ];
  return [
    {
      key: "entity",
      label: "Cadastro",
      render: (row) =>
        ({
          employment: "Vínculo laboral",
          vacation_period: "Período aquisitivo",
          vacation: "Férias",
          schedule: "Jornada",
          allocation: "Alocação",
          capacity_model: "Modelo de capacidade",
          calendar: "Calendário",
          employee_skill: "Habilitação",
        })[row.entity] || "Cadastro de pessoas",
    },
    {
      key: "name",
      label: "Referência",
      render: (row) =>
        row.employee_id
          ? decisionPersonName(row, data)
          : row.name || "Referência autorizada",
    },
    statusColumn,
    gapColumn,
    {
      key: "origin",
      label: "Origem",
      render: (row) =>
        origin(
          ["vacation", "vacation_period"].includes(row.entity)
            ? "/ferias"
            : "/pessoas-capacidade",
          "Abrir cadastro",
          row,
          row.entity === "vacation_period"
            ? { tab: "periods" }
            : row.entity === "vacation"
              ? { tab: vacationTab(row) }
              : ["calendar", "capacity_model", "employee_skill"].includes(
                    row.entity,
                  )
                ? { tab: "references" }
                : {},
        ),
    },
  ];
}

export function buildTrendColumns({ originColumn }) {
  return [
    { key: "cell", label: "Célula", render: cell },
    {
      key: "shift",
      label: "Turno",
      render: (row) => row.shift || "Indisponível",
    },
    {
      key: "machine_id",
      label: "Posto",
      render: (row) =>
        row.machine_id
          ? "Posto específico da série"
          : "Total da célula / turno",
    },
    { key: "unit", label: "Unidade", render: unit },
    {
      key: "period",
      label: "Observações de",
      render: (row) => `${civilDate(row.from)} a ${civilDate(row.to)}`,
    },
    {
      key: "observations",
      label: "Observações comparáveis",
      numeric: true,
      render: (row) => numeric(row.observations),
    },
    {
      key: "mean_absolute_error_pct",
      label: "Erro absoluto médio",
      numeric: true,
      render: (row) => numeric(row.mean_absolute_error_pct, "%"),
    },
    {
      key: "slope_pct_per_day",
      label: "Variação do erro / dia",
      numeric: true,
      render: (row) => numeric(row.slope_pct_per_day, " p.p."),
    },
    {
      key: "trend",
      label: "Tendência do erro",
      render: (row) =>
        ({
          closer: "Mais próxima da realização",
          farther: "Mais distante da realização",
          stable: "Estável",
        })[row.trend] || "Indisponível",
    },
    originColumn("/capacidade-pessoas", "Abrir origem", (row) => ({
      from: row.from,
      to: row.to,
    })),
  ];
}

export function buildPcpTaskColumns({ commonColumns, origin }, stations = []) {
  const identifier = (value) =>
    typeof value === "string" && value ? (
      <span className="font-mono text-xs" title={value}>
        {value.slice(0, 8)}
      </span>
    ) : (
      "Indisponível"
    );
  return [
    ...commonColumns,
    { key: "id", label: "Tarefa", render: (row) => identifier(row.id) },
    {
      key: "plan_id",
      label: "Plano",
      render: (row) => identifier(row.plan_id),
    },
    {
      key: "revision_id",
      label: "Revisão",
      render: (row) =>
        row.revision_number != null
          ? `R${row.revision_number}`
          : identifier(row.revision_id),
    },
    {
      key: "revision_status",
      label: "Estado da revisão",
      render: (row) =>
        row.revision_status === "published" ? "Publicada" : "Confira a origem",
    },
    {
      key: "machine_id",
      label: "Posto",
      render: (row) =>
        stations.find((station) => station.id === row.machine_id)?.name ||
        "Posto cadastrado na origem",
    },
    {
      key: "quantity",
      label: "Quantidade",
      numeric: true,
      render: (row) => numeric(row.quantity),
    },
    { key: "unit", label: "Unidade", render: unit },
    {
      key: "priority",
      label: "Prioridade",
      numeric: true,
      render: (row) => numeric(row.priority),
    },
    {
      key: "sequence",
      label: "Sequência",
      numeric: true,
      render: (row) => numeric(row.sequence),
    },
    {
      key: "origin",
      label: "Origem",
      render: (row) =>
        row.source_batch_id && row.plan_id && row.revision_id
          ? origin("/pcp", "Abrir esta revisão", row, {
              tab: "planning",
              importId: row.source_batch_id,
              planId: row.plan_id,
              revisionId: row.revision_id,
              operation: row.stage,
              unit: row.unit,
            })
          : origin("/pcp", "Conferir programação geral", row, {
              tab: "planning",
            }),
    },
  ];
}
