import VisualIcon from "@/components/ui/VisualIcon";
import { formatNumber, stageLabel, summarizeBoard } from "@/lib/capacityEngineService";
import { chosenLots, lineSummary, simulateFinish, stagesWithoutCapacity, unstaffedStages } from "@/lib/capacityLots";
import { GoalRing } from "@/components/people/capacity/ShiftLine";

const dayMonth = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const finishText = (finish) => (finish === "done" ? "concluído" : `${dayMonth(finish.date)}, ${finish.shift_code[1]}º turno`);
const stageNames = (codes) => codes.map(stageLabel).join(", ").replace(/, ([^,]*)$/, " e $1");

// Prazo com a escala cadastrada e, quando ele não fecha, o que aconteceria com a equipe completa.
function forecastMetric(query) {
  if (!query.data) return { value: "…", unit: "", caption: query.error ? "Não foi possível calcular o prazo." : "Calculando", tone: "neutral" };
  const real = simulateFinish(query.data), full = simulateFinish(query.data, "full");
  const missing = unstaffedStages(query.data).map(stageLabel), noCapacity = stagesWithoutCapacity(query.data).map(stageLabel);
  // Etapa sem capacidade não tem prazo com equipe nenhuma: dizer "mais de 14 dias" seria outra coisa.
  const complete = noCapacity.length ? "" : full.done ? `Com a equipe completa: ${finishText(full.finish)}.` : `Com a equipe completa: mais de ${query.data.days} dias.`;
  if (real.done) return { value: real.finish === "done" ? "Pronto" : dayMonth(real.finish.date), unit: real.finish === "done" ? "" : `${real.finish.shift_code[1]}º turno`,
    caption: full.done && finishText(full.finish) === finishText(real.finish) ? "Com a escala cadastrada." : complete, tone: "ok" };
  const causes = [noCapacity.length && `Falta a capacidade das máquinas: ${noCapacity.join(", ")}.`, missing.length && `Sem ninguém na escala: ${missing.join(", ")}.`].filter(Boolean);
  return { value: "Sem prazo", unit: "", caption: `${causes.length ? causes.join(" ") : `Não termina em ${query.data.days} dias com a escala cadastrada.`} ${complete}`.trim(), tone: "warning" };
}

function Metric({ label, value, unit, caption, tone = "neutral", visual }) {
  return (
    <div className="capacity-metric" data-tone={tone}>
      <dt><VisualIcon {...visual} name={visual?.name ?? label} className="capacity-metric-icon" />{label}</dt>
      <dd>
        <span className="capacity-metric-value">{value}</span>{" "}<span className="capacity-metric-unit">{unit}</span>
        <span className="capacity-metric-caption">{caption}</span>
      </dd>
    </div>
  );
}

// Duas perguntas diferentes: as máquinas, com a equipe completa, passam a meta destes lotes? E a equipe de hoje?
function LineMetrics({ line, lineCapacity, bottleneck }) {
  const { goal, byMachines, tight, short, noCapacity, unstaffed } = line;
  const covered = byMachines != null && goal != null && byMachines >= goal * 0.995;
  return (
    <>
      <Metric label="Linha pelas máquinas" visual={{ category: "management", kind: "pieces" }} value={formatNumber(byMachines)} unit="peças" tone={covered && !noCapacity.length ? "ok" : "warning"}
        caption={short.length ? `Máquinas abaixo do necessário: ${stageNames(short)}.` : noCapacity.length ? `Sem capacidade cadastrada: ${stageNames(noCapacity)}.`
          : covered ? (tight ? `Equipe completa. Mais ocupada: ${stageLabel(tight.stage_code)}, ${formatNumber(tight.use * 100)}% da capacidade.` : "Com a equipe completa, as máquinas cobrem os lotes.") : "Aguardando os dados dos lotes."} />
      <Metric label="Linha com a escala" visual={{ category: "management", kind: "pieces" }} value={formatNumber(lineCapacity)} unit="peças" tone={lineCapacity != null && goal != null && lineCapacity >= goal * 0.995 ? "ok" : "warning"}
        caption={unstaffed.length ? `Ninguém na escala: ${stageNames(unstaffed)}.` : bottleneck ? `Gargalo: ${stageLabel(bottleneck)}.` : "Sem gargalo calculado."} />
    </>
  );
}

function headline(flow) {
  const target = flow.goal ?? flow.possibleLine;
  if (flow.line == null) return "Ainda não dá para calcular a linha deste turno";
  if (target != null && flow.line >= target * 0.995) return <>A linha passa <strong>{formatNumber(flow.line)}</strong> peças: {flow.goal ? "bate a meta do turno" : "o turno está completo"}</>;
  const stopped = flow.stages.filter((stage) => stage.pieces != null && stage.pieces < 0.5);
  if (stopped.length) return <>A linha não passa nenhuma peça: {stopped.length === 1 ? <>falta gente em <strong>{stageLabel(stopped[0].stage_code)}</strong></> : <><strong>{stopped.length} etapas</strong> estão sem ninguém</>}</>;
  return <>A linha passa <strong>{formatNumber(flow.line)}</strong> de {formatNumber(target)} peças {flow.goal ? "da meta" : "possíveis"}</>;
}

/** Alto do painel: o resultado do turno numa frase, o anel e os indicadores. */
export default function ShiftHero({ board, flow, forecast }) {
  const { lineCapacity, loss, uncovered, staffed, piecesPerCover } = summarizeBoard(board);
  const byLot = board.by_lot === true, line = byLot ? lineSummary(board) : null, goal = line?.goal;
  const codes = chosenLots(board).map((lot) => lot.code), target = flow.goal ?? flow.possibleLine;
  const share = target ? Math.min(1, (flow.line ?? 0) / target) : null;
  return (
    <section className="shift-hero" aria-label="Resultado do turno">
      <GoalRing share={share} label={share == null ? "—" : `${Math.floor(share * 100 + 0.5)}%`} caption={flow.goal ? "da meta" : "do possível"} />
      <div className="shift-hero-text">
        <h2>{headline(flow)}</h2>
        {byLot && goal != null && (
          <p className="capacity-goal-line">Para passar <strong>{formatNumber(goal)} peças</strong> na Embalagem neste turno com {codes.length === 1 ? `o lote ${codes[0]}` : codes.length <= 6 ? `os lotes ${codes.slice(0, -1).join(", ")} e ${codes.at(-1)}` : `${codes.length} lotes`}. <span>A capacidade vem de cada máquina; a meta é o alvo.</span></p>
        )}
        {!byLot && <p className="capacity-goal-line"><span>Sem lotes no cálculo: a conta usa a capacidade cadastrada de cada etapa.</span></p>}
      </div>
      <dl className="capacity-metrics" data-count={byLot ? 5 : 4}>
        {byLot ? <LineMetrics line={line} lineCapacity={lineCapacity} bottleneck={board.bottleneck} />
          : <Metric label="Linha do turno" visual={{ category: "management", kind: "pieces" }} value={formatNumber(lineCapacity)} unit="peças" caption={board.bottleneck ? `Gargalo: ${stageLabel(board.bottleneck)}` : "Sem gargalo calculado"} />}
        {byLot && <Metric label="Prazo dos lotes" visual={{ kind: "calendar" }} {...forecastMetric(forecast)} />}
        <Metric label="Capas previstas" visual={{ category: "cell", name: "capas" }} value={formatNumber(board.line_covers, 1)} unit="capas" caption={`${formatNumber(board.pieces_per_cover)} peças por capa`} />
        {!byLot && <Metric label="Perda por ausências" visual={{ kind: "absence" }} value={formatNumber(loss)} unit="peças" caption={loss ? `${formatNumber(loss / piecesPerCover, 1)} capa(s) a menos que com todos presentes` : "Turno completo"} tone={loss ? "warning" : "ok"} />}
        <Metric label="Máquinas descobertas" visual={{ category: "management", kind: "coverage" }} value={uncovered.length} unit={`de ${staffed.length}`} caption={uncovered.length ? `${uncovered.slice(0, 3).map((m) => m.machine_name).join(", ")}${uncovered.length > 3 ? ` e mais ${uncovered.length - 3}` : ""}` : "Todas com operador"} tone={uncovered.length ? "warning" : "ok"} />
      </dl>
    </section>
  );
}
