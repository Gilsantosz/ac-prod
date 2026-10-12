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
import { civilDate, fmtNumber } from "./peoplePresentation";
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
export function DecisionBadge({ state }) {
  return (
    <span className="people-decision-badge" data-state={state}>
      {DECISION_STATE_LABELS[state] || "Indisponível"}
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
}) {
  const registry = decisionCards(insights, true);
  const cards = decisionCards(insights);
  const href = (id) =>
    decisionUrl(buildOriginUrl, "/pessoas-capacidade", filters, {
      detail: id,
      tab: "",
    });
  return (
    <div className="space-y-5" aria-busy={loading}>
      <section aria-label="Visão rápida do cadastro">
        <div className="people-decision-section-title">
          <h2>O que está cadastrado</h2>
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
              >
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
                    <span className="text-[11px] text-muted-foreground">
                      {state === "unavailable"
                        ? "Dados ou permissão necessários"
                        : "Registrado"}
                    </span>
                  </>
                )}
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
          <p className="text-xs text-muted-foreground">
            Abra uma pergunta para conferir as evidências e a origem.
          </p>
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
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="people-decision-icon">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    <h3>{card.title}</h3>
                  </div>
                  {!loading && <DecisionBadge state={state} />}
                </div>
                {loading ? (
                  <div
                    className="people-decision-skeleton mt-3 h-9 w-20"
                    aria-hidden="true"
                  />
                ) : (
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
                <p className="people-decision-hint">
                  {loading
                    ? "Consultando a base autorizada…"
                    : error
                      ? "A fonte precisa ser confirmada novamente."
                      : card.hint}
                </p>
                {!loading && state === "unavailable" && gaps.length > 0 && (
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
