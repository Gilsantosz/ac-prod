import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  BadgeCheck,
  CalendarClock,
  BarChart3,
  Target,
  UsersRound,
  LineChart,
  Loader2,
} from "lucide-react";
import { Notice } from "./PeopleShared";
import VisualIcon from "@/components/ui/VisualIcon";
import { buildPeopleReferenceGroups } from '@/lib/peopleVisualizations';
import { civilDate, fmtNumber, canEditPeopleEntity } from "./peoplePresentation";
import {
  decisionCards,
  decisionState,
  DECISION_STATE_LABELS,
  decisionRevision,
  decisionUrl,
  decisionGaps,
} from "./peopleDecisionPresentation";
import "./peopleDecisionDesign.css";

const icons = {
  outside: UsersRound,
  coverage: BarChart3,
  indispensable_skill: BadgeCheck,
  exposed_plan: Target,
  concession_limit: CalendarClock,
  forecast_actual: LineChart,
};
export function DecisionBadge({ state, label }) {
  return (
    <span className="people-decision-badge" data-state={state}>
      {label || DECISION_STATE_LABELS[state] || "Indisponível"}
    </span>
  );
}
export function DecisionCaption({ insights, data, sources, filters }) {
  const revision = decisionRevision(insights, sources, data);
  return (
    <div className="people-decision-source-caption">
      <span>
        {civilDate(filters?.from)} a {civilDate(filters?.to)}
      </span>
      {typeof revision === "number" && (
        <span>Revisão da fonte: {revision}</span>
      )}
    </div>
  );
}

export default function PeopleDecisionDashboard({
  insights,
  data,
  sources,
  filters = {},
  buildOriginUrl,
  loading = false,
  error,
  compact = false,
  referencesAction,
  reference = false,
}) {
  const registry = decisionCards(insights, true);
  const cards = decisionCards(insights);
  const href = (id) =>
    decisionUrl(buildOriginUrl, "/pessoas-analise", filters, {
      detail: id,
      tab: "",
    });
  if (reference) {
    const registered = registry.find(row => row.id === 'registered_people');
    const people = registered?.rows || [];
    const confirmed = id => {
      const row = [...registry, ...cards].find(item => item.id === id);
      return decisionState(row, error) === 'unavailable' ? null : row.value;
    };
    const knownRegistry = decisionState(registered, error) !== 'unavailable' && Array.isArray(registered.rows) && registered.rows.length === registered.value;
    const ids = new Set(people.map(row => row.employee_id || row.id));
    const day = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
    const away = data?.permissions?.manage_hr_records === true && data?.absences ? new Set(data.absences.filter(row => ids.has(row.employee_id) && row.type === 'afastamento' && row.starts_at
      && ['confirmed', 'closed', 'open'].includes(row.status) && day(row.starts_at) <= filters.to && (!row.ends_at || day(Date.parse(row.ends_at) - 1) >= filters.from)).map(row => row.employee_id)).size : null;
    const [allocationPath, allocationQuery = ''] = decisionUrl(buildOriginUrl, '/capacidade-turno', filters, { view: '', detail: '', tab: '', editor: '' }).split('?');
    const allocationParams = new URLSearchParams(allocationQuery);
    // Origin links whitelist context filters; append only this authorized,
    // fixed tab after that filtering: a escala de cada máquina fica na configuração da Capacidade.
    if (canEditPeopleEntity(data?.permissions, 'allocation')) allocationParams.set('aba', 'configurar');
    const allocationUrl = `${allocationPath}?${allocationParams}`;
    const periodGroups = data?.permissions?.manage_hr_records === true ? buildPeopleReferenceGroups(data, filters) : [];
    const periodGroup = id => periodGroups.find(row => row.id === id) || { value: null, description: 'A origem autorizada dos registros precisa de confirmação.' };
    const groups = [
      { title: 'Resumo do cadastro', icon: UsersRound, detail: 'registered_people', caption: 'Dados do cadastro autorizado de pessoas.', origin: 'Cadastro de pessoas', values: [
        ['registered_people', confirmed('registered_people'), 'colaboradores'], ['registered_people', knownRegistry ? people.filter(row => row.active !== false).length : null, 'ativos'],
        ['registered_people', knownRegistry ? people.filter(row => row.active === false).length : null, 'inativos'], ['outside', knownRegistry ? away : null, 'afastados'],
      ] },
      { title: 'Decisões do período', icon: CalendarClock, detail: 'outside', caption: 'Registros do recorte · mesmos critérios dos gráficos.', origin: 'Planejamento da equipe', values: [
        ['outside', periodGroup('confirmed').value, 'férias confirmadas', periodGroup('confirmed').description], ['outside', periodGroup('review').value, 'em análise', periodGroup('review').description],
        ['outside', periodGroup('unavailable').value, 'indisponibilidades', periodGroup('unavailable').description], ['allocation', null, 'realocações', 'Histórico de movimentações não confirmado. Alocações iniciais não são contadas como realocações. Confira os vínculos e as vigências.', allocationUrl],
      ] },
    ];
    return <><div className="people-reference-analysis-summary" aria-busy={loading}>
      {groups.map(group => <section className="people-panel people-reference-summary-card" key={group.title} aria-label={group.title}>
        <header><h2><group.icon aria-hidden="true" />{group.title}</h2><Link to={href(group.detail)}>Ver detalhes <ArrowUpRight className="size-3.5" /></Link></header>
        <div className="people-reference-summary-values">{group.values.map(([id, value, label, reason, destination]) => <Link key={label} to={destination || href(id)} aria-label={`${label}: ver registros`} title={reason} aria-description={reason}><strong>{loading ? '…' : error || value == null ? '—' : fmtNumber(value)}</strong><span>{label}</span></Link>)}</div>
        <footer><span>{group.caption}</span><span>Origem: {group.origin}</span></footer>
      </section>)}
      </div>
      {error && <Notice warning title="Não foi possível confirmar os dados" text="Atualize as fontes para confirmar os valores deste período." />}
      <details className="people-reference-decisions-details"><summary>Indicadores, confiança e origem das decisões</summary><PeopleDecisionDashboard {...{ insights, data, sources, filters, buildOriginUrl, loading, error, referencesAction }} compact /></details>
    </>;
  }
  return (
    <div className={compact ? "people-analysis-summary" : "space-y-5"} aria-busy={loading}>
      <section aria-label="Visão rápida do cadastro">
        <div className="people-decision-section-title">
          <h2>{compact ? "Resumo do cadastro" : "O que está cadastrado"}</h2>
          <DecisionCaption
            insights={insights}
            data={data}
            sources={sources}
            filters={filters}
          />
        </div>
        <div className="people-decision-registry">
          {registry.map((card) => {
            const state = decisionState(card, error);
            return (
              <Link
                key={card.id}
                to={href(card.id)}
                className="people-decision-registry-card"
                aria-label={`${card.title}: ver registros`}
                data-kind={card.id}
                data-pending={card.id === 'pending_validation' && state !== 'unavailable' && card.value > 0 ? 'true' : undefined}
              >
                {compact && <VisualIcon kind={card.id} name={card.title} className="people-registry-icon" />}
                <div className="people-registry-content">
                <h3>{card.title}</h3>
                {loading ? (
                  <div
                    className="people-decision-skeleton h-7 w-14"
                    aria-hidden="true"
                  />
                ) : (
                  <strong
                    className={
                      state === "unavailable" ? "!text-sm !text-slate-500" : ""
                    }
                  >
                    {state === "unavailable"
                      ? "Indisponível"
                      : fmtNumber(card.value)}
                  </strong>
                )}
                {loading ? (
                  <span className="text-[11px] text-muted-foreground">
                    Consultando registros…
                  </span>
                ) : (
                  <>
                    <DecisionBadge state={state} />
                    {!compact && <span className="text-[11px] text-muted-foreground">
                      {state === "unavailable"
                        ? "Dados ou permissão necessários"
                        : "Registrado"}
                    </span>}
                    {compact && card.id === 'pending_validation' && <span className="people-registry-review">Revisar <ArrowUpRight className="size-3" aria-hidden="true" /></span>}
                  </>
                )}
                </div>
              </Link>
            );
          })}
        </div>
      </section>
      {loading && (
        <p
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          Confirmando as fontes deste recorte…
        </p>
      )}
      {error && !loading && (
        <Notice
          warning
          title="Não foi possível confirmar os dados"
          text="Os valores ficam indisponíveis até a consulta confirmar as fontes. Abra um detalhe para ver o que falta."
        />
      )}
      <section aria-label="Perguntas de pessoas e capacidade">
        <div className="people-decision-section-title">
          <h2>Decisões do período</h2>
          {referencesAction || <p className="text-xs text-muted-foreground">
            Abra uma pergunta para conferir as evidências e a origem.
          </p>}
        </div>
        <div className="people-decision-grid">
          {cards.map((card) => {
            const state = decisionState(card, error);
            const Icon = icons[card.id] || BarChart3;
            const gaps = decisionGaps(card);
            return (
              <Link
                key={card.id}
                to={href(card.id)}
                className="people-decision-card"
                aria-label={`${card.title}: ver detalhes e origem`}
                data-kind={card.id}
                data-state={state}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    {compact ? <VisualIcon kind={card.id} name={card.title} className="people-decision-visual" /> : <span className="people-decision-icon">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>}
                    <h3>{card.title}</h3>
                  </div>
                  {!loading && <DecisionBadge state={state} label={compact && state === 'unavailable' ? (card.id === 'concession_limit' ? 'Aguardando validação' : 'Aguardando dados') : undefined} />}
                </div>
                {loading ? (
                  <div
                    className="people-decision-skeleton mt-3 h-9 w-20"
                    aria-hidden="true"
                  />
                ) : !(compact && state === 'unavailable') && (
                  <div className="people-decision-value" data-state={state}>
                    {state === "unavailable" ? (
                      "Indisponível"
                    ) : (
                      <>
                        {fmtNumber(card.value)}
                        {card.unit && (
                          <span className="ml-1 text-sm font-semibold">
                            {card.unit}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                )}
                <p className="people-decision-hint" title={!loading && !error ? [card.hint, ...gaps].filter(Boolean).join(' · ') : undefined}>
                  {loading
                    ? "Consultando a base autorizada…"
                    : error
                      ? "A fonte precisa ser confirmada novamente."
                      : compact && state === 'unavailable' && gaps.length ? gaps[0] : card.hint}
                </p>
                {!compact && !loading && state === "unavailable" && gaps.length > 0 && (
                  <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                    {gaps[0]}
                    {gaps.length > 1
                      ? ` · mais ${gaps.length - 1} pendência(s)`
                      : ""}
                  </p>
                )}
                <div className="people-decision-footer">
                  <span>Ver detalhes e origem</span>
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
