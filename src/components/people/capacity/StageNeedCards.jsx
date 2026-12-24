import { Activity } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { formatNumber, stageLabel, unitLabel } from "@/lib/capacityEngineService";
import { stageNeeds } from "@/lib/capacityLots";

// Meta quebrada (77,5) aparece como foi cadastrada.
const amount = (value, unit) => (value == null ? "—" : `${formatNumber(value, value < 1000 && Math.abs(value - Math.round(value)) > 0.04 ? 1 : 0)} ${unitLabel(unit)}`);
const whole = (value) => (value == null ? null : Math.ceil(value - 1e-6));
const TONES = { ok: "#00ab71", staff_short: "#f19100", goal_short: "#ef4156", none: "#94a3b8", unknown: "#94a3b8" };

function status(stage, preparing) {
  const gap = (limit) => amount(whole(stage.need - limit), stage.unit);
  if (stage.state === "none") return "Nenhuma peça destes lotes passa aqui.";
  if (stage.state === "goal_short") return `A meta não cobre os lotes: faltam ${gap(stage.target)}.`;
  if (stage.state === "staff_short") return Number(stage.available) > 0 ? `Falta equipe: ${gap(stage.available)} a menos.` : "Ninguém na escala deste turno.";
  if (stage.state === "ok") return "Meta e equipe cobrem os lotes.";
  return stage.unit === "chapas" ? (preparing ? "Montando o plano de corte dos lotes…" : "Sem plano de corte dos lotes.") : "Sem dado dos lotes para esta etapa.";
}

/** Uma etapa por cartão: quanto ela precisa entregar para a linha passar a meta, contra a meta e a equipe dela. */
export default function StageNeedCards({ board, preparing }) {
  return (
    <section aria-label="Etapas do roteiro" className="capacity-stages">
      {stageNeeds(board).map((stage) => {
        const label = stageLabel(stage.stage_code);
        const unstaffed = stage.need > 0 && !(stage.available > 0);
        // Com uma ou mais etapas sem ninguém não há um gargalo: há escala para completar.
        const bottleneck = stage.stage_code === board.bottleneck && !unstaffed;
        const inPieces = (stage.unit ?? "pecas") === "pecas";
        return (
          <article key={stage.stage_code} data-bottleneck={bottleneck} data-state={stage.state} className="capacity-stage" aria-label={`${label}${bottleneck ? ", gargalo da linha" : ""}`}>
            <div className="capacity-stage-head">
              <VisualIcon category="cell" name={label} className="size-10 rounded-xl" />
              <h3>{label}</h3>
              {bottleneck && <span className="capacity-stage-badge"><Activity aria-hidden="true" />gargalo</span>}
              {unstaffed && <span className="capacity-stage-badge" data-tone="warning">sem escala</span>}
            </div>
            <p className="capacity-stage-value"><strong>{stage.load == null ? "—" : `${formatNumber(stage.load * 100)}%`}</strong><span>da meta ocupada</span></p>
            <div className="capacity-stage-bar" title="Necessário para os lotes ÷ meta da etapa">
              <span style={{ width: `${Math.min(1, stage.load ?? 0) * 100}%`, "--bar": TONES[stage.state] }} />
            </div>
            <dl className="capacity-stage-facts">
              <div><dt>Necessário</dt><dd>{amount(whole(stage.need), stage.unit)}{!inPieces && stage.needPieces != null && <small>{formatNumber(stage.needPieces)} peças</small>}</dd></div>
              <div><dt>Meta</dt><dd>{amount(stage.target, stage.unit)}</dd></div>
              <div><dt>Disponível</dt><dd data-short={stage.state === "staff_short"}>{amount(stage.available, stage.unit)}</dd></div>
            </dl>
            <p className="capacity-stage-meta">{status(stage, preparing)}</p>
          </article>
        );
      })}
    </section>
  );
}
