import { createReportDefinition } from "@/lib/reports/reportDefinition";
import {
  getWorkspaceContext,
  workspaceError,
} from "@/lib/sectorWorkspaceRuntime.mjs";

const COLUMNS = [
  { key: "date", label: "Data", type: "date" },
  { key: "cell", label: "Célula", type: "text" },
  { key: "shift", label: "Turno", type: "text" },
  { key: "machine_id", label: "Recurso", type: "text" },
  { key: "unit", label: "Unidade", type: "text" },
  { key: "scheduled_hours", label: "Horas escaladas", type: "number" },
  { key: "available_hours", label: "Horas disponíveis", type: "number" },
  { key: "unavailable_hours", label: "Horas indisponíveis", type: "number" },
  { key: "vacation_hours", label: "Horas de férias", type: "number" },
  { key: "absence_hours", label: "Horas de ausência", type: "number" },
  { key: "nominal_capacity", label: "Capacidade nominal", type: "number" },
  { key: "estimated_capacity", label: "Capacidade prevista", type: "number" },
  { key: "goal", label: "Meta vigente", type: "number" },
  { key: "risk", label: "Diferença prevista para a meta", type: "number" },
  { key: "completeness", label: "Completude", type: "text" },
];
const selected = (value, filter, normalize = (value) => value) => {
  const filters = Array.isArray(filter) ? filter : filter ? [filter] : [];
  return (
    !filters.length ||
    filters.includes("all") ||
    filters.some((item) => normalize(item) === normalize(value))
  );
};
const shiftOf = (value) =>
  /^[123](?:\b|º)/.test(String(value).trim()) ? String(value).trim()[0] : value;
const filterLabel = (value, fallback) =>
  !value || value === "all" || (Array.isArray(value) && !value.length)
    ? fallback
    : Array.isArray(value)
      ? value.join(", ")
      : value;

/** Exact filtered operational projection: employee records and arbitrary row extras never export. */
export function createPeopleCapacityReport(
  data,
  { from, to, cell = "", cells, shift = "", shifts, generatedBy = "" } = {},
) {
  const current = getWorkspaceContext();
  const captured = data?.workspace_scope;
  if (
    !current?.id ||
    current.id !== data?.sector_id ||
    !captured ||
    captured.id !== current.id ||
    captured.generation !== current.generation ||
    captured.accountId !== current.accountId
  )
    throw workspaceError(
      "O setor ou a identidade mudou. Atualize a consulta antes de exportar.",
    );
  if (
    !data?.permissions?.view_capacity ||
    !data.capacity ||
    !Array.isArray(data.capacity.rows)
  )
    throw new Error(
      "Sem autorização ou base confirmada para exportar a cobertura.",
    );
  if (
    data.capacity.projection_horizon?.from !== from ||
    data.capacity.projection_horizon?.to !== to
  )
    throw new Error(
      "O período do relatório mudou. Atualize a consulta antes de exportar.",
    );
  const selectedCells = cells ?? cell;
  const selectedShifts = shifts ?? shift;
  const incomplete = !!data.capacity.incomplete || !!data.goalError;
  const rows = data.capacity.rows.filter(
    (row) =>
      row.date >= from &&
      row.date <= to &&
      selected(row.cell, selectedCells) &&
      selected(row.shift, selectedShifts, shiftOf),
  );
  const operationalRows = rows.map((row) =>
    Object.fromEntries(
      COLUMNS.map((column) => [
        column.key,
        column.key === "completeness"
          ? row.coverage_complete && !incomplete
            ? "Estimativa com base validada"
            : "Base insuficiente: confira a tela de capacidade"
          : column.key === "absence_hours" &&
              data.permissions.manage_hr_records === false
            ? null
            : (row[column.key] ?? null),
      ]),
    ),
  );
  return createReportDefinition({
    id: "pessoas-capacidade",
    title: "Pessoas e capacidade produtiva",
    subtitle: "Disponibilidade declarada e previsão com a equipe",
    generatedAt: data.updated_at || new Date().toISOString(),
    generatedBy,
    period: { from, to },
    filters: {
      Setor: data.sector_id,
      Célula: filterLabel(selectedCells, "Todas as autorizadas"),
      Turno: filterLabel(selectedShifts, "Todos"),
      Revisão: data.revision,
    },
    summary: [
      {
        key: "completeness",
        label: "Base",
        value: incomplete
          ? "Incompleta: confira os cadastros"
          : "Confirmada para a estimativa",
        format: "text",
      },
    ],
    tables: [
      {
        id: "coverage",
        title: "Disponibilidade por dia, turno, célula, recurso e unidade",
        sheet: "data",
        primary: true,
        columns: COLUMNS.map((column) => ({ ...column })),
        rows: operationalRows,
      },
    ],
    metadata: {
      source: "get_hr_workspace_v1 + metas vigentes do LeoFlow",
      revision: data.revision,
      methodology: [
        "Jornadas e ausências são intersectadas por intervalo; a mesma hora não é retirada duas vezes.",
        "Unidades, recursos e etapas produtivas permanecem separados. A meta aprovada e o OEE não são recalculados por presença.",
        "Motor de capacidade: people-capacity/1. Valores sem base suficiente permanecem indisponíveis.",
        "A projeção operacional não inclui colaboradores, contratos, documentos, detalhes médicos ou motivos privados de RH.",
      ],
    },
  });
}
