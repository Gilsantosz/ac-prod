import { Activity, CircleSlash2, Gauge, UserX } from "lucide-react";
import VisualIcon from "@/components/ui/VisualIcon";
import { formatNumber, stageLabel, unitLabel } from "@/lib/capacityEngineService";
import { stageNeeds } from "@/lib/capacityLots";

// Meta quebrada (77,5) aparece como foi cadastrada.
const amount = (value, unit) => (value == null ? "—" : `${formatNumber(value, value < 1000 && Math.abs(value - Math.round(value)) > 0.04 ? 1 : 0)} ${unitLabel(unit)}`);
const whole = (value) => (value == null ? null : Math.ceil(value - 1e-6));
const TONES = { ok: "#00ab71", staff_short: "#f19100", machine_short: "#ef4156", goal_short: "#0ea5e9", no_rate: "#8b5cf6", none: "#94a3b8", unknown: "#94a3b8" };

function status(stage, preparing, covered) {
  const gap = (limit) => amount(whole(stage.need - limit), stage.unit);
  if (stage.state === "none") return "Nenhuma peça destes lotes passa aqui.";
  if (stage.state === "no_rate") return `Falta a capacidade das máquinas em ${unitLabel(stage.unit)}. Sem ela a etapa fica fora da conta da linha${covered ? ", mesmo com gente nas máquinas" : ""}.`;
  if (stage.state === "machine_short") return `As máquinas não alcançam: com a equipe completa fazem ${amount(stage.nominal, stage.unit)}, faltam ${gap(stage.nominal)}.`;
  if (stage.state === "staff_short") return Number(stage.available) > 0 ? `As máquinas alcançam, falta equipe: ${gap(stage.available)} a menos.` : "Ninguém na escala deste turno.";
  if (stage.state === "goal_short") return `Máquinas e equipe cobrem os lotes, mas a meta da etapa é menor: ${amount(stage.target, stage.unit)}.`;
  if (stage.state === "ok") return "Máquinas e equipe cobrem os lotes.";
  return stage.unit === "chapas" ? (preparing ? "Montando o plano de corte dos lotes…" : "Sem plano de corte dos lotes.") : "Sem dado dos lotes para esta etapa.";
}

/** Anel do topo: quanto da meta da linha o turno passa. */
export function GoalRing({ share, label, caption }) {
  const length = 2 * Math.PI * 78, value = Math.min(1, Math.max(0, share ?? 0));
  return (
    <svg viewBox="0 0 190 190" className="shift-ring" role="img" aria-label={`${label} ${caption}`}>
      <defs><linearGradient id="shift-ring" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#4c9dff" /><stop offset="1" stopColor="#c9f26b" /></linearGradient></defs>
      <circle cx="95" cy="95" r="78" fill="none" stroke="rgb(255 255 255 / 13%)" strokeWidth="15" />
      {value > 0 && <circle className="shift-ring-value" cx="95" cy="95" r="78" fill="none" stroke="url(#shift-ring)" strokeWidth="15" strokeLinecap="round" strokeDasharray={length} strokeDashoffset={length * (1 - value)} transform="rotate(-90 95 95)" />}
      <text x="95" y="99" textAnchor="middle" className="shift-ring-number">{label}</text>
      <text x="95" y="122" textAnchor="middle" className="shift-ring-caption">{caption}</text>
    </svg>
  );
}

// Curva suave que passa pela largura de cada etapa, em cima e embaixo do eixo.
function band(values, half) {
  const points = [[0, half(values[0])], ...values.map((value, index) => [index * 100 + 50, half(value)]), [values.length * 100, half(values.at(-1))]];
  const edge = (list, sign) => list.slice(1).map(([x, h], index) => { const [px, ph] = list[index], middle = (px + x) / 2; return `C${middle},${90 + sign * ph} ${middle},${90 + sign * h} ${x},${90 + sign * h}`; }).join(" ");
  const back = [...points].reverse();
  return `M0,${90 - points[0][1]} ${edge(points, -1)} L${back[0][0]},${90 + back[0][1]} ${edge(back, 1)} Z`;
}

/**
 * A linha como um fluxo: a faixa clara é o que as máquinas permitem em cada etapa com a equipe completa, a azul é o que
 * a escala entrega e o miolo é o que de fato chega ao fim, porque depois do gargalo não passa mais que ele.
 */
export function LineRiver({ stages, goal, weakest }) {
  if (stages.length < 2) return null;
  const limit = (goal > 0 ? goal : Math.max(1, ...stages.map((stage) => stage.pieces ?? 0))) * 1.35;
  const half = (value) => (Math.min(Math.max(0, value ?? 0), limit) / limit) * 82;
  let flow = Infinity, last = goal ?? 0;
  const possible = stages.map((stage) => stage.possible ?? goal ?? 0), able = stages.map((stage) => (last = stage.pieces ?? last)), passing = able.map((value) => (flow = Math.min(flow, value)));
  const pinch = stages.findIndex((stage) => stage.stage_code === weakest);
  return (
    <svg className="line-river" viewBox={`0 0 ${stages.length * 100} 180`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="river-able" x1="0" x2="1"><stop offset="0" stopColor="#7cb6ff" /><stop offset="1" stopColor="#5f9dff" /></linearGradient>
        <linearGradient id="river-flow" x1="0" x2="1"><stop offset="0" stopColor="#0b63f6" /><stop offset="1" stopColor="#00ab71" /></linearGradient>
      </defs>
      {stages.map((stage, index) => index > 0 && <line key={stage.stage_code} x1={index * 100} x2={index * 100} y1="4" y2="176" className="river-grid" />)}
      <path d={band(possible, half)} className="river-possible" />
      <path d={band(able, half)} fill="url(#river-able)" opacity=".55" />
      {Math.max(...passing) > 0 && <path d={band(passing, half)} fill="url(#river-flow)" />}
      {goal > 0 && [-1, 1].map((sign) => <line key={sign} x1="0" x2={stages.length * 100} y1={90 + sign * half(goal)} y2={90 + sign * half(goal)} className="river-goal" />)}
      {pinch >= 0 && <line x1={pinch * 100 + 50} x2={pinch * 100 + 50} y1="0" y2="180" className="river-pinch" />}
    </svg>
  );
}

function StageColumn({ stage, board, flow, preparing, goal }) {
  const label = stageLabel(stage.stage_code), info = flow.stages.find((item) => item.stage_code === stage.stage_code);
  const unstaffed = (goal ? stage.need > 0 : Number(stage.nominal) > 0) && stage.state !== "no_rate" && !(stage.available > 0);
  // Com uma ou mais etapas sem ninguém não há um gargalo: há escala para completar.
  const bottleneck = stage.stage_code === board.bottleneck && !unstaffed;
  // Com lotes: quanto da capacidade das máquinas (equipe completa) os lotes ocupam. Sem lotes: quanto da capacidade a escala entrega.
  const load = goal ? stage.use : Number(stage.nominal) > 0 && stage.available != null ? stage.available / Number(stage.nominal) : null;
  const inPieces = (stage.unit ?? "pecas") === "pecas", posts = info ? `${info.covered} de ${info.posts}` : null;
  return (
    <article data-bottleneck={bottleneck} data-state={stage.state} className="shift-stage" aria-label={`${label}${bottleneck ? ", gargalo da linha" : ""}`} style={{ "--tone": TONES[stage.state] }}>
      <div className="shift-stage-head"><VisualIcon category="cell" name={label} className="size-9 rounded-xl" /><h3>{label}</h3></div>
      <p className="shift-stage-chips">{bottleneck && <span data-tone="danger"><Activity aria-hidden="true" />gargalo</span>}{unstaffed && <span data-tone="warning"><UserX aria-hidden="true" />sem escala</span>}{stage.state === "no_rate" && <span data-tone="violet"><CircleSlash2 aria-hidden="true" />sem capacidade</span>}{stage.state === "machine_short" && <span data-tone="danger"><Gauge aria-hidden="true" />máquina abaixo</span>}
        {!bottleneck && !unstaffed && stage.state === "ok" && <span data-tone="ok">em dia</span>}</p>
      <p className="shift-stage-pass"><strong>{info?.pieces == null ? "—" : formatNumber(info.pieces)}</strong><span>{goal ? "peças da linha" : "peças"}</span></p>
      <p className="shift-stage-load"><b>{load == null ? "—" : `${formatNumber(load * 100)}%`}</b><span>{goal ? "da capacidade ocupada" : "da capacidade"}</span></p>
      <div className="shift-stage-bar" data-over={load > 1} title={goal ? "Necessário para os lotes ÷ capacidade das máquinas com a equipe completa" : "Disponível ÷ capacidade com todos presentes"}><span style={{ width: `${Math.min(1, load ?? 0) * 100}%` }} /></div>
      <dl>
        {goal && <div><dt>Necessário</dt><dd>{amount(whole(stage.need), stage.unit)}{!inPieces && stage.needPieces != null && <small>{formatNumber(stage.needPieces)} peças</small>}</dd></div>}
        <div><dt>Capacidade</dt><dd data-short={stage.state === "machine_short"} title="O que as máquinas fazem com a equipe completa">{amount(stage.nominal == null ? null : Number(stage.nominal), stage.unit)}</dd></div>
        {goal || stage.target != null ? <div><dt>Meta</dt><dd>{amount(stage.target, stage.unit)}</dd></div> : null}
        <div><dt>Disponível</dt><dd data-short={stage.state === "staff_short"}>{amount(stage.available, stage.unit)}</dd></div>
        {info?.posts > 0 && <div><dt>Postos com gente</dt><dd data-short={info.covered < info.posts}>{posts}</dd></div>}
      </dl>
      {goal && <p className="shift-stage-status">{status(stage, preparing, info?.covered > 0)}</p>}
    </article>
  );
}

/** Etapas do roteiro alinhadas embaixo do fluxo. O que não entra na linha destes lotes fica numa linha só. */
export default function ShiftLine({ board, flow, preparing }) {
  const inside = new Set(flow.stages.map((stage) => stage.stage_code));
  const needs = stageNeeds(board), columns = needs.filter((stage) => inside.has(stage.stage_code)), outside = needs.filter((stage) => !inside.has(stage.stage_code));
  const known = flow.stages.filter((stage) => stage.pieces != null), weakest = known.length && (flow.goal == null || flow.line < flow.goal * 0.995) ? known.reduce((low, stage) => (stage.pieces < low.pieces ? stage : low)).stage_code : null;
  return (
    <section aria-label="Etapas do roteiro" className="shift-card shift-line">
      <header><div><h3>Por onde a produção passa</h3><p>Onde a faixa estreita, a linha estreita: depois do gargalo não passa mais que ele.</p></div>
        <p className="shift-legend"><span data-kind="flow">chega ao fim</span><span data-kind="able">a escala entrega</span><span data-kind="possible">as máquinas permitem</span>{flow.goal > 0 && <span data-kind="goal">meta da linha</span>}</p></header>
      <div className="shift-line-scroll" tabIndex={0} role="group" aria-label="Fluxo das etapas, role para o lado para ver todas" style={{ "--columns": columns.length || 1 }}>
        <LineRiver stages={flow.stages} goal={flow.goal} weakest={weakest} />
        <div className="shift-stages">{columns.map((stage) => <StageColumn key={stage.stage_code} stage={stage} board={board} flow={flow} preparing={preparing} goal={flow.goal} />)}</div>
      </div>
      {outside.length > 0 && <div className="shift-outside"><strong>Fora da linha{board.by_lot ? " destes lotes" : ""}</strong>{outside.map((stage) => <article key={stage.stage_code} aria-label={stageLabel(stage.stage_code)} title={status(stage, preparing)}><VisualIcon category="cell" name={stageLabel(stage.stage_code)} className="size-6 rounded-md" />{stageLabel(stage.stage_code)}<small>{!board.by_lot ? `${amount(stage.available, stage.unit)} no turno, não compara com peças` : stage.stage_code === "colagem" ? "sem metros de borda nos lotes" : stage.target > 0 ? `meta ${amount(stage.target, stage.unit)}` : "sem dado dos lotes"}</small></article>)}</div>}
    </section>
  );
}
