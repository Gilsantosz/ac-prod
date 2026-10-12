import { Link } from "react-router-dom";
import { UsersRound, ArrowUpRight } from "lucide-react";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";

const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  );
const fmt = (value) =>
  value == null
    ? "—"
    : Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Operational context only; no employment details, reason or medical document. */
export default function PeopleCoverageSummary({
  from = today(),
  to = from,
  cells = [],
  shifts = [],
  compact = false,
  operatorId = null,
}) {
  const workspace = usePeopleWorkspace({
    from,
    to,
    cell: cells,
    shift: shifts,
  });
  const data = workspace.data;
  if (!workspace.scope?.id || data?.config?.pilot_enabled === false)
    return null;
  const params = new URLSearchParams({ from, to });
  for (const cell of cells) params.append('cell', cell);
  for (const shift of shifts) params.append('shift', shift);
  params.set('sector', workspace.scope.id);
  if (operatorId) params.set("operator", operatorId);
  const rows = (data?.capacity?.rows || []).filter(
    (row) =>
      (!cells.length || cells.includes(row.cell)) &&
      (!shifts.length || shifts.includes(row.shift)),
  );
  const hours = data?.capacity?.totals?.available_hours ?? null;
  const known = hours != null;
  const deficits = rows.filter((row) => row.risk > 0);
  return (
    <aside
      className={`rounded-2xl border border-border bg-card ${compact ? "p-3" : "p-4"} space-y-2`}
      aria-label="Cobertura de pessoas"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <UsersRound className="h-4 w-4 text-blue-600" />
          Cobertura de pessoas
        </p>
        <Link
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400"
          to={`${operatorId ? "/pessoas-capacidade" : "/capacidade-pessoas"}?${params}`}
        >
          Ver disponibilidade
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">
        {workspace.error
          ? "Não foi possível confirmar a cobertura neste momento."
          : !data
            ? "Consultando escalas e cobertura…"
            : known
              ? `${fmt(hours)} h disponíveis no recorte. ${deficits.length ? `${deficits.length} recorte(s) com risco estimado de meta.` : "Confira as previsões por célula, turno e unidade."}`
              : "Base incompleta: cadastre e confira as jornadas e os modelos para obter a previsão."}
      </p>
      {!compact && (
        <p className="text-[11px] text-muted-foreground">
          Disponibilidade declarada e estimativa de capacidade. Metas, produção
          registrada e OEE preservam sua metodologia.
        </p>
      )}
      {!operatorId && <Link className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400" to={`/pessoas-capacidade?${params}`}>
        Abrir painel de pessoas e riscos <ArrowUpRight className="h-3.5 w-3.5" />
      </Link>}
    </aside>
  );
}
