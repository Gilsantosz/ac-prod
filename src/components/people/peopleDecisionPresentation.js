import { fmtNumber } from "./peoplePresentation";
export const DECISION_CARDS = [
  ["outside", "Quem está fora?"],
  ["coverage", "Como está a cobertura?"],
  ["indispensable_skill", "Qual competência ficou sem substituto?"],
  ["exposed_plan", "Quais metas e tarefas estão expostas?"],
  ["concession_limit", "Quais férias se aproximam do limite?"],
  ["forecast_actual", "A previsão acompanha a realização?"],
];
export const REGISTRY_CARDS = [
  ["registered_people", "Colaboradores registrados"],
  ["planned_vacations", "Férias planejadas"],
  ["requested_vacations", "Em análise"],
  ["approved_vacations", "Aprovadas"],
  ["completed_vacations", "Concluídas"],
  ["pending_validation", "Pendências"],
];

export const decisionCards = (insights, registry = false) => {
  const source = registry ? insights?.registry?.cards : insights?.cards;
  const cards = Array.isArray(source) ? source : Object.values(source || {});
  return (registry ? REGISTRY_CARDS : DECISION_CARDS).map(
    ([id, title]) =>
      cards.find((card) => card.id === id) || {
        id,
        title,
        value: null,
        state: "unavailable",
        rows: [],
        hint: "A fonte ainda não confirmou esta resposta no recorte.",
        gaps: ["Confirme as fontes e os cadastros necessários."],
      },
  );
};
export const findDecisionCard = (insights, id) =>
  [...decisionCards(insights), ...decisionCards(insights, true)].find(
    (card) => card.id === id,
  );
export const decisionState = (card, error) =>
  error ||
  typeof card?.value !== "number" ||
  !Number.isFinite(card.value) ||
  !["measurement", "estimate"].includes(card?.state)
    ? "unavailable"
    : card.state;
export const DECISION_STATE_LABELS = {
  measurement: "Medição",
  estimate: "Estimativa",
  unavailable: "Indisponível",
};
export const decisionRevision = (insights, sources, data) => {
  const revision =
    insights?.metadata?.source_revision ??
    insights?.sourceMetadata?.source_revision ??
    sources?.source_revision;
  return typeof revision === "number"
    ? revision
    : typeof revision?.workspace_revision === "number"
      ? revision.workspace_revision
      : (data?.revision ?? null);
};

export function decisionUrl(
  buildOriginUrl,
  path,
  filters = {},
  overrides = {},
) {
  if (buildOriginUrl) return buildOriginUrl(path, overrides);
  const params = new URLSearchParams(filters.query || "");
  for (const key of [
    "from",
    "to",
    "cell",
    "shift",
    "employee",
    "operator",
    "sector",
    "source_revision",
  ])
    if (filters[key] != null && !params.has(key)) {
      for (const value of Array.isArray(filters[key])
        ? filters[key]
        : [filters[key]])
        if (value !== "") params.append(key, String(value));
    }
  for (const [key, value] of Object.entries(overrides)) {
    params.delete(key);
    for (const item of Array.isArray(value) ? value : [value])
      if (item != null && item !== "") params.append(key, String(item));
  }
  return `${path}${params.size ? `?${params}` : ""}`;
}

export const decisionRowScope = (row = {}) => ({
  ...(row.date ? { from: row.date, to: row.date } : {}),
  ...(row.cell || row.cell_name || row.cell_id
    ? { cell: row.cell || row.cell_name || row.cell_id }
    : {}),
  ...(row.shift ? { shift: row.shift } : {}),
  ...(row.employee_id ? { employee: row.employee_id } : {}),
  detail: "",
});

// A UUID may identify an authorized person. Other record fields are never dumped.
export const decisionPersonName = (row, data) =>
  data?.employees?.find((person) => person.id === row.employee_id)?.name ||
  row.employee_name ||
  "Colaborador autorizado";
export const decisionGaps = (card) => [
  ...new Set(
    (card?.gaps || []).filter((gap) => typeof gap === "string" && gap.trim()),
  ),
];

export const decisionNumber = (value, suffix = "") =>
  value == null || value === "" || !Number.isFinite(Number(value))
    ? "Indisponível"
    : `${fmtNumber(value)}${suffix}`;
