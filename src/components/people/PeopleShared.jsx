import { useMemo, useState } from "react";
import { Link, useSearchParams, useLocation } from "react-router-dom";
import { canUserViewRoute } from '@/config/appRoutes';
import {
  AlertTriangle,
  Info,
  Loader2,
  RefreshCw,
  Users,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import VisualIcon from "@/components/ui/VisualIcon";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  civilToday,
  fmtNumber,
  instantLabel,
  monthLast,
  STATUS_LABELS,
} from "./peoplePresentation";
import { peopleDashboardWindow, peoplePlanningWindow, validPeopleDateRange } from '@/lib/peopleDashboardNavigation';
import "./peopleDesign.css";

export function PeopleScope({ component: Component }) {
  const scope = getWorkspaceContext();
  return (
    <Component key={`${scope?.id || "no-sector"}:${scope?.generation || 0}`} />
  );
}

export function usePeopleFilters({ annual = false, dashboard = false, planning = false } = {}) {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const today = civilToday();
  const defaultRange = planning ? peoplePlanningWindow(today) : dashboard ? peopleDashboardWindow(today, 'months') : null;
  const year = Number(params.get("year")) || Number(today.slice(0, 4));
  const from = annual
    ? `${year}-01-01`
    : params.get("from") || defaultRange?.from || `${today.slice(0, 7)}-01`;
  const to = annual ? `${year}-12-31` : params.get("to") || defaultRange?.to || monthLast(today);
  const cells = useMemo(() => [...new Set(new URLSearchParams(query).getAll("cell").filter(Boolean))], [query]);
  const shifts = useMemo(() => [...new Set(new URLSearchParams(query).getAll("shift").filter(Boolean))], [query]);
  const cell = cells.length === 1 ? cells[0] : "";
  const shift = shifts.length === 1 ? shifts[0] : "";
  const employee = params.get('employee') || '';
  const operator = params.get('operator') || '';
  const originSector = params.get('sector');
  const sectorMismatch = !!originSector && originSector !== getWorkspaceContext()?.id;
  function setFilters(values) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(values)) {
        next.delete(key);
        for (const item of Array.isArray(value) ? value : [value]) if (item !== null && item !== undefined && item !== '') next.append(key, String(item));
      }
      return next;
    });
  }
  function setFilter(key, value) {
    setFilters({ [key]: value, ...(key === 'detail' || key === 'source_revision' ? {} : { source_revision: '' }) });
  }
  return {
    from,
    to,
    cell,
    shift,
    cells,
    shifts,
    employee,
    operator,
    sectorMismatch,
    year,
    setFilter,
    setFilters,
    query,
    invalid: !validPeopleDateRange(from, to),
  };
}

export function PeoplePageShell({
  title,
  description,
  icon: Icon = Users,
  workspace,
  actions,
  className = "",
  sectorControl,
  children,
}) {
  const scope = getWorkspaceContext();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const originSector = params.get("sector");
  if (originSector && originSector !== scope?.id) return (
    <main className={`people-page ${className}`}>
      <header className="people-header"><h1>{title}</h1></header>
      <Notice warning title="O link pertence a outro setor" text="Selecione o setor de origem antes de abrir estes registros. Os cadastros do setor atual permanecem ocultos neste link.">
        <Button variant="outline" className="mt-2" onClick={() => setParams(current => {
          const next = new URLSearchParams(current);
          for (const key of ["sector", "detail", "source_revision", "employee", "operator", "row", "task", "tab"]) next.delete(key);
          return next;
        })}>Abrir o setor atual</Button>
      </Notice>
    </main>
  );
  return (
    <main className={`people-page ${className}`}>
      <header className="people-header">
        <div className="flex min-w-0 items-center gap-3">
          <span className="people-header-icon">
            <Icon className="size-6" aria-hidden="true" />
          </span>
          <div>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
        </div>
        <div className="people-header-actions flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="people-button-outline"
            disabled={workspace.isLoading || workspace.isSaving || workspace.isFetching}
            onClick={() => workspace.refetch()}
          >
            <RefreshCw
              className={`size-4 ${workspace.isLoading || workspace.isFetching ? "animate-spin motion-reduce:animate-none" : ""}`}
            />
            Atualizar
          </Button>
          {actions}
        </div>
      </header>
      <nav className="people-module-nav" aria-label="Pessoas e capacidade">
        {[
          ['/pessoas-capacidade', 'Pessoas'], ['/ferias', 'Férias'], ['/calendario-pessoas', 'Calendário'], ['/ausencias', 'Ausências'], ['/capacidade-pessoas', 'Capacidade'],
        ].filter(([path]) => !workspace.user || canUserViewRoute(workspace.user, path)).map(([path, label]) => {
          const next = new URLSearchParams();
          for (const [key, value] of params) if (['from', 'to', 'cell', 'shift', 'year'].includes(key)) next.append(key, value);
          if (workspace.data?.from) next.set('from', workspace.data.from);
          if (workspace.data?.to) next.set('to', workspace.data.to);
          if (!next.has('year') && next.get('from')) next.set('year', next.get('from').slice(0, 4));
          if (scope?.id) next.set('sector', scope.id);
          return <Link key={path} to={`${path}?${next}`} aria-current={location.pathname === path ? 'page' : undefined}>{label}</Link>;
        })}
      </nav>
      <div className="people-page-meta flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="inline-flex items-center gap-2">
          <ShieldCheck className="size-4" />
          Setor:{" "}
          {sectorControl || <strong className="text-slate-700 dark:text-slate-200">
            {scope?.name || "Selecione um setor"}
          </strong>}
        </div>
        <span>
          {workspace.data?.updated_at
            ? `Atualizado em ${instantLabel(workspace.data.updated_at)}`
            : "Aguardando confirmação da base"}
        </span>
      </div>
      {workspace.error && !workspace.data ? (
        <div role="alert" className="people-notice people-notice-warning">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <div>
            <p className="font-semibold">
              Não foi possível carregar pessoas e capacidade
            </p>
            <p>{workspace.error.message || "Tente atualizar os dados."}</p>
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => workspace.refetch()}
            >
              Tentar novamente
            </Button>
          </div>
        </div>
      ) : workspace.isLoading ? (
        <div role="status" className="people-empty">
          <Loader2 className="size-7 animate-spin text-blue-600" />
          Carregando a base autorizada do setor...
        </div>
      ) : (
        <>
          {workspace.error && workspace.data && <Notice warning title="A atualização não foi concluída" text="Os dados exibidos são da última consulta deste setor. Use Atualizar para tentar novamente." />}
          {!workspace.data?.control_mode && !workspace.data?.permissions?.manage_hr_records && (
            <Notice
              title="Visão operacional"
              text="Esta consulta mostra a disponibilidade autorizada. Os cadastros e documentos de RH exigem uma permissão específica."
            />
          )}
          {!workspace.data?.control_mode && workspace.data?.config?.pilot_enabled === false && (
            <Notice
              warning
              title="Base em preparação"
              text="Complete e valide os cadastros antes de usar a previsão para decisões operacionais. Aprovações oficiais permanecem bloqueadas até a homologação."
            />
          )}
          {children}
        </>
      )}
    </main>
  );
}

export function Notice({ title, text, warning = false, children }) {
  const Icon = warning ? AlertTriangle : Info;
  return (
    <div className={`people-notice ${warning ? "people-notice-warning" : ""}`}>
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {text && <p>{text}</p>}
        {children}
      </div>
    </div>
  );
}

export function PeopleFilters({
  filters,
  cells = [],
  annual = false,
  search,
  onSearch,
  leading,
  planning = false,
}) {
  const field = (name, label, children) => (
    <div>
      <label htmlFor={`people-filter-${name}`}>{label}</label>
      {children}
    </div>
  );
  return (
    <div className={`people-filters ${leading ? "people-filters-with-horizon" : ""}`}>
      {leading && <div className="people-filter-horizon">{leading}</div>}
      {annual ? (
        field(
          "year",
          "Ano",
          <Input
            id="people-filter-year"
            className="people-field"
            type="number"
            min="2000"
            max="2100"
            value={filters.year}
            onChange={(e) => filters.setFilter("year", e.target.value)}
          />,
        )
      ) : (
        <>
          {field(
            "from",
            "De",
            <Input
              id="people-filter-from"
              className="people-field"
              type="date"
              value={filters.from}
              onChange={(e) => filters.setFilter("from", e.target.value)}
            />,
          )}
          {field(
            "to",
            "Até",
            <Input
              id="people-filter-to"
              className="people-field"
              type="date"
              value={filters.to}
              min={filters.from}
              onChange={(e) => filters.setFilter("to", e.target.value)}
            />,
          )}
        </>
      )}
      {field(
        "cell",
        "Célula",
        <select
          id="people-filter-cell"
          className="people-field"
          value={filters.cells?.length > 1 ? '__selection' : cells.find(item => item.id === filters.cell)?.name || filters.cell}
          onChange={(e) => filters.setFilter("cell", e.target.value)}
        >
          <option value="">Todas as células autorizadas</option>
          {filters.cells?.length > 1 && <option value="__selection" disabled>{filters.cells.length} células selecionadas</option>}
          {cells.map((item) => (
            <option key={item.id || item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </select>,
      )}
      {field(
        "shift",
        "Turno",
        <select
          id="people-filter-shift"
          className="people-field"
          value={filters.shifts?.length > 1 ? '__selection' : filters.shift}
          onChange={(e) => filters.setFilter("shift", e.target.value)}
        >
          <option value="">Todos os turnos</option>
          {filters.shifts?.length > 1 && <option value="__selection" disabled>{filters.shifts.length} turnos selecionados</option>}
          {["1º Turno", "2º Turno", "3º Turno"].map((item) => (
            <option key={item}>{item}</option>
          ))}
        </select>,
      )}
      {onSearch &&
        field(
          "search",
          "Pesquisar cadastros",
          <Input
            id="people-filter-search"
            className="people-field"
            placeholder="Nome ou identificador de RH"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />,
        )}
      {planning && <div className="flex items-end"><Button type="button" variant="outline" className="people-button-outline" onClick={() => filters.setFilters({ ...peoplePlanningWindow(civilToday()), year: '', source_revision: '' })}>Próximos 12 meses</Button></div>}
      {filters.invalid && (
        <p role="alert" className="text-sm text-red-600">
          Escolha datas válidas, com início anterior ou igual ao fim e um intervalo de até 366 dias.
        </p>
      )}
    </div>
  );
}

export function PeopleStatCard({
  label,
  value,
  unit,
  hint,
  icon: Icon = Users,
  to,
  estimated = false,
  visualKind,
}) {
  const content = (
    <>
      {visualKind ? <VisualIcon kind={visualKind} name={label} className="size-10" /> : <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300">
        <Icon className="size-5" aria-hidden="true" />
      </span>}
      <div className="min-w-0">
        <p className="people-kpi-label">{label}</p>
        <strong>
          {fmtNumber(value)}
          {unit && value != null && (
            <span className="ml-1 text-sm font-semibold">{unit}</span>
          )}
        </strong>
        <small>
          {value == null
            ? "Base insuficiente"
            : estimated
              ? "Estimativa com os cadastros atuais"
              : hint || "Base cadastrada"}
        </small>
      </div>
    </>
  );
  return to ? (
    <Link
      className="people-kpi transition-colors hover:border-blue-400"
      to={to}
    >
      {content}
    </Link>
  ) : (
    <div className="people-kpi">{content}</div>
  );
}

export function PeoplePanel({ title, description, actions, children, visualKind }) {
  return (
    <section className="people-panel">
      <header className="people-panel-heading">
        <div>
          <h2>{visualKind && <VisualIcon kind={visualKind} name={typeof title === 'string' ? title : ''} />}{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function PeopleStatus({ status, children }) {
  const tone = [
    "approved",
    "validated",
    "confirmed",
    "completed",
    "active",
  ].includes(status)
    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
    : ["cancelled", "rejected", "inactive"].includes(status)
      ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      : "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200";
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {children || STATUS_LABELS[status] || status || "Pendente"}
    </span>
  );
}

export function PeopleTable({
  columns,
  rows,
  empty = "Nenhum registro neste período.",
  pageSize = 12,
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const effectivePage = Math.min(page, totalPages);
  const shown = rows.slice(
    (effectivePage - 1) * pageSize,
    effectivePage * pageSize,
  );
  if (!rows.length)
    return (
      <div className="people-empty">
        <Users className="size-7" aria-hidden="true" />
        <p>{empty}</p>
      </div>
    );
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="people-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={column.numeric ? "text-right" : ""}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={row.id || index}>
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={column.numeric ? "people-number" : ""}
                  >
                    {column.render
                      ? column.render(row)
                      : (row[column.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
        {shown.map((row, index) => (
          <div key={row.id || index} className="space-y-2 p-4">
            {columns.map((column) => (
              <div
                key={column.key}
                className="flex items-start justify-between gap-3 text-sm"
              >
                <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                  {column.label}
                </span>
                <div className="min-w-0 text-right">
                  {column.render
                    ? column.render(row)
                    : (row[column.key] ?? "—")}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <span>
          {rows.length} registros · página {effectivePage} de {totalPages}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-label="Página anterior"
            disabled={effectivePage === 1}
            onClick={() => setPage(effectivePage - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="Próxima página"
            disabled={effectivePage === totalPages}
            onClick={() => setPage(effectivePage + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </footer>
    </>
  );
}

export function CompletenessNotice({ capacity }) {
  const issues = capacity?.issues || [];
  if (!capacity?.incomplete && !issues.length) return null;
  return (
    <Notice
      warning
      title="Previsão com base incompleta"
      text="Valores indisponíveis permanecem sem cálculo. Ausência de cadastro não significa capacidade zero."
    >
      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs">
        {issues.slice(0, 8).map((issue, index) => (
          <li key={index}>
            {typeof issue === "string"
              ? issue
              : issue.message ||
                issue.label ||
                "Verifique os cadastros de referência."}
          </li>
        ))}
      </ul>
      {issues.length > 8 && (
        <p>Há mais pendências nos detalhes de capacidade.</p>
      )}
    </Notice>
  );
}

