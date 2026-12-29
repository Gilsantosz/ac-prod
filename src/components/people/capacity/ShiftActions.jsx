import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, Gauge, LayoutGrid, Loader2, Sparkles, Undo2, UserPlus, UserRoundCheck, UserX, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import VisualIcon from "@/components/ui/VisualIcon";
import { cellsCatalogUrl } from "@/lib/capacityEngineNavigation";
import { executeCapacityCommand, formatNumber, newId, stageLabel, unitLabel } from "@/lib/capacityEngineService";
import { lineActions } from "@/lib/capacityImpact";
import { explainChanges, levelFor, lineBalance, missingPeople, reasonText, simulateShift, simulationBase, simulationEvents, suggestChanges } from "@/lib/capacitySimulation";
import { useShiftPlan } from "@/hooks/useShiftPlan";

const people = (count) => `${count} ${count === 1 ? "pessoa" : "pessoas"}`;
const pieces = (value) => `${formatNumber(value)} ${Math.round(value) === 1 ? "peça" : "peças"}`;

/** Endereços que levam direto ao lugar de resolver. */
export const staffingUrl = (shift) => `/capacidade-turno?aba=configurar&passo=escala&shift=${shift}`;
const stageCell = (stageCode, setup) => {
  const type = new Set((setup?.machine_types ?? []).filter((item) => item.stage_code === stageCode).map((item) => item.id));
  return (setup?.machines ?? []).find((machine) => type.has(machine.machine_type_id))?.cell_name;
};
export function goalUrl(stageCode, setup, date) {
  const cell = stageCell(stageCode, setup);
  return cellsCatalogUrl(new URLSearchParams({ tab: "goals", ...(cell ? { cell } : {}), ...(date ? { date } : {}) }).toString());
}
/** Cadastro das máquinas da célula da etapa, onde se informa a capacidade de cada uma. */
export function capacityCatalogUrl(stageCode, setup) {
  const cell = stageCell(stageCode, setup);
  return cellsCatalogUrl(new URLSearchParams(cell ? { cell } : {}).toString());
}

const CAUSE = {
  unstaffed: (stage) => `${stage.posts === 1 ? "O posto está" : `Os ${stage.posts} postos estão`} sem ninguém no turno.`,
  staff: (stage) => `${stage.covered} de ${stage.posts} ${stage.posts === 1 ? "posto" : "postos"} com a equipe completa: ${formatNumber(stage.people, stage.people % 1 ? 1 : 0)} de ${stage.crew} pessoas no turno.`,
  machine: (stage) => `A equipe está completa, mas as máquinas passam só ${pieces(stage.possible)}: falta máquina, hora ou capacidade.`,
};

/** O que segura a linha, do pior para o menos pior, com o efeito de resolver e o caminho para resolver. */
export function LineHolders({ flow, setup, shiftCode, canManage }) {
  const { actions, noRate, reached, people: missing } = lineActions(flow);
  if (!actions.length && !noRate.length) return (
    <section className="shift-card shift-clear" aria-label="O que segura a linha"><CheckCircle2 className="size-8" aria-hidden="true" /><div><h3>Nada segura a linha neste turno</h3><p>Todas as etapas passam a meta com as máquinas e a escala de hoje.</p></div></section>);
  return (
    <section className="shift-card" aria-label="O que segura a linha">
      <header><div><h3>O que segura a linha e o que fazer</h3><p>Resolva de cima para baixo: enquanto houver uma etapa mais fraca, melhorar as outras não aumenta a produção.</p></div></header>
      {actions.length > 0 && reached > (flow.line ?? 0) + 0.5 && <p className="shift-impact"><span><small>Hoje</small><strong>{formatNumber(flow.line)}</strong></span><ArrowRight className="size-5" aria-hidden="true" /><span data-kind="after"><small>Resolvendo tudo</small><strong>{formatNumber(reached)}</strong></span>
        <span className="shift-impact-text">{missing ? `${people(missing)} nos lugares certos${actions.some((stage) => stage.reason === "machine") ? " e mais capacidade de máquina" : ""}` : "Com mais capacidade de máquina"} {missing === 1 || !missing ? "rende" : "rendem"} <b>{pieces(reached - (flow.line ?? 0))}</b> a mais no turno ({formatNumber((reached - (flow.line ?? 0)) / flow.perCover, 1)} capas).</span></p>}
      <ol className="shift-holders">
        {actions.map((stage, index) => (
          <li key={stage.stage_code} data-reason={stage.reason}>
            <span className="shift-rank" aria-hidden="true">{index + 1}</span>
            <VisualIcon category="cell" name={stageLabel(stage.stage_code)} className="size-10 rounded-xl" />
            <div className="shift-holder-text"><strong>{stageLabel(stage.stage_code)}<small>passa {pieces(stage.pieces)}{flow.goal ? ` de ${formatNumber(flow.goal)}` : ""}</small></strong>
              <p>{CAUSE[stage.reason](stage)}{stage.goalShort ? ` A meta da etapa também é menor que o necessário: ${pieces(stage.stageGoal)}.` : ""}</p>
              <span className="shift-holder-bar" aria-hidden="true"><i style={{ width: `${Math.min(1, stage.pieces / (flow.goal || stage.possible || 1)) * 100}%` }} /><b style={{ width: `${Math.max(0, Math.min(1, (stage.possible ?? 0) / (flow.goal || stage.possible || 1)) - Math.min(1, stage.pieces / (flow.goal || stage.possible || 1))) * 100}%` }} /></span></div>
            <div className="shift-holder-gain">{stage.gain > 0.5 ? <><small>{index ? "com as anteriores, a linha vai a" : "resolvendo, a linha vai a"}</small><strong>{pieces(stage.lineIfFixed)}</strong></> : <small>Sozinha ainda não libera a linha: resolva junto com a próxima.</small>}</div>
            <Button asChild size="sm" variant={index ? "outline" : "default"}>{stage.reason === "machine" ? <Link to={capacityCatalogUrl(stage.stage_code, setup)}><Gauge className="size-4" aria-hidden="true" />Rever a capacidade</Link>
              : <Link to={staffingUrl(shiftCode)}><UserPlus className="size-4" aria-hidden="true" />{canManage ? `Escalar ${people(stage.missingPeople)}` : "Ver a escala"}</Link>}</Button>
          </li>))}
        {noRate.map((stage) => (
          <li key={stage.stage_code} data-reason="no_rate">
            <span className="shift-rank" aria-hidden="true">?</span><VisualIcon category="cell" name={stageLabel(stage.stage_code)} className="size-10 rounded-xl" />
            <div className="shift-holder-text"><strong>{stageLabel(stage.stage_code)}<small>fora da conta</small></strong><p>{stage.covered ? `${stage.covered} de ${stage.posts} postos com gente, mas falta` : "Falta"} a capacidade das máquinas em {unitLabel(stage.unit)}. Sem ela não dá para saber se a etapa segura a linha.</p></div>
            <div className="shift-holder-gain" />
            <Button asChild size="sm" variant="outline"><Link to={capacityCatalogUrl(stage.stage_code, setup)}><Gauge className="size-4" aria-hidden="true" />Informar a capacidade</Link></Button>
          </li>))}
      </ol>
    </section>
  );
}

/** Trocas entre as pessoas do turno, conferidas no banco antes de aplicar e com desfazer. Cada troca diz o porquê. */
export function AutomaticPlan({ board, setup, scopeKey, sector, canManage, workspace, onApplied, onOpenAssembly }) {
  const { date, shift_code: shift } = board;
  const context = useShiftPlan({ board, setup, scopeKey, planReady: true });
  const base = useMemo(() => {
    if (!context.data) return null;
    const moved = new Set(context.data.moves.map((move) => move.operator_id));
    const value = simulationBase({ board, setup: { ...setup, staffing: context.data.staffing }, absent: context.data.absent });
    // Quem já foi remanejado hoje não muda de novo.
    return { ...value, people: value.people.map((person) => (moved.has(person.id) ? { ...person, split: true } : person)) };
  }, [context.data, board, setup]);
  const changes = useMemo(() => (base ? suggestChanges(base) : []), [base]);
  const reasons = useMemo(() => (base ? new Map(explainChanges(base, changes, { staffing: context.data.staffing, kinds: context.kinds })
    .map((reason) => [`${reason.change.person}|${reason.change.to}`, { ...reasonText(reason, { shift }), cause: reason.cause }])) : new Map()), [base, changes, context.data, context.kinds, shift]);
  const [skipped, setSkipped] = useState(() => new Set());
  const [busy, setBusy] = useState(null);
  const requests = useRef(new Map());
  const chosen = changes.filter((change) => !skipped.has(`${change.person}|${change.to}`));
  const events = base ? simulationEvents(base, chosen) : [];
  const result = useQuery({
    queryKey: ["capacity-engine", "simulation", ...scopeKey, sector.id, date, shift, JSON.stringify(base?.fractions ?? {}), JSON.stringify(events)],
    queryFn: ({ signal }) => simulateShift({ sector: sector.id, base, changes: chosen, signal }), enabled: chosen.length > 0, staleTime: 30000, retry: false,
  });
  if (context.isLoading) return <section className="shift-card shift-plan" aria-label="Plano automático do turno"><p role="status" className="text-sm text-muted-foreground"><Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden="true" />Montando o plano com as pessoas do turno…</p></section>;
  if (context.error || !base) return <section className="shift-card shift-plan" aria-label="Plano automático do turno"><p role="alert" className="text-sm text-destructive">Não foi possível montar o plano. {context.error?.message}</p></section>;

  const machine = new Map(base.machines.map((item) => [item.id, item])), person = new Map(base.people.map((item) => [item.id, item]));
  const before = lineBalance(board.stages, base.goal), after = chosen.length && result.data ? lineBalance(result.data.after.stages, base.goal) : null;
  const gain = after ? Math.max(0, after.line - before.line) : 0, needs = missingPeople(base, chosen), missing = needs.reduce((sum, need) => sum + need.people, 0);
  const moves = context.data.moves;

  async function run(change, minutes) {
    const key = `${date}|${shift}|${change.person}|${change.to}`;
    if (!requests.current.has(key)) requests.current.set(key, newId());
    const reply = await executeCapacityCommand({ entity: "reallocation", requestId: requests.current.get(key), workspace,
      payload: { work_date: date, shift_code: shift, operator_id: change.person, from_machine_id: change.from, to_machine_id: change.to, minutes } });
    requests.current.delete(key);
    return reply;
  }
  async function apply() {
    setBusy("apply");
    let done = 0;
    try {
      for (const [index, change] of chosen.entries()) { await run(change, events[index].minutes); done += 1; }
      toast.success(`${done} ${done === 1 ? "troca aplicada" : "trocas aplicadas"} neste turno. A escala padrão não mudou.`);
    } catch (error) { toast.error(done ? `${done} de ${chosen.length} trocas aplicadas. A próxima falhou: ${error.message}` : error.message); }
    finally { setBusy(null); onApplied?.(); }
  }
  async function undo(list) {
    setBusy("undo");
    try {
      for (const move of list) await executeCapacityCommand({ entity: "reallocation", operation: "delete", requestId: newId(), workspace, expectedRevision: move.revision, payload: { id: move.id, to_machine_id: move.to_machine_id } });
      toast.success(list.length === 1 ? `${list[0].operator_name} voltou para o posto da escala.` : "Trocas do turno desfeitas.");
    } catch (error) { toast.error(error.message); } finally { setBusy(null); onApplied?.(); }
  }
  const toggle = (change) => setSkipped((current) => { const next = new Set(current), key = `${change.person}|${change.to}`; if (!next.delete(key)) next.add(key); return next; });

  return (
    <section className="shift-card shift-plan" aria-label="Plano automático do turno">
      <header><span className="shift-plan-badge"><Sparkles className="size-4" aria-hidden="true" /></span><div><h3>Plano automático do turno</h3><p>Usa só quem está no turno, tem nível para o posto e não abre outro buraco.</p></div></header>
      {changes.length > 0 ? <>
        <p className="shift-plan-result" aria-live="polite">{after ? <><span><small>Linha</small><s>{formatNumber(before.line)}</s><ArrowRight className="size-4" aria-label="passa para" /><strong>{formatNumber(after.line)}</strong> peças</span>
          <span><small>Equilíbrio</small><s>{formatNumber((before.index ?? 0) * 100)}%</s><ArrowRight className="size-4" aria-label="passa para" /><strong>{formatNumber((after.index ?? 0) * 100)}%</strong></span></>
          : result.error ? <span role="alert">{result.error.message}</span> : chosen.length ? <span><Loader2 className="size-4 animate-spin" aria-label="Conferindo no banco" />Conferindo o efeito…</span> : <span>Marque ao menos uma troca.</span>}</p>
        <ul className="shift-plan-moves">{changes.map((change) => { const key = `${change.person}|${change.to}`, level = levelFor(base, change.person, machine.get(change.to)), why = reasons.get(key); return (
          <li key={key}><label><input type="checkbox" checked={!skipped.has(key)} disabled={!canManage || busy !== null} onChange={() => toggle(change)} />
            <span><strong>{person.get(change.person)?.name}</strong><small>{change.from ? machine.get(change.from)?.name : "sem posto hoje"} <ArrowRight className="inline size-3" aria-label="para" /> <b>{machine.get(change.to)?.name}</b></small></span>
            <em data-level={level}>nível {level}{level < 3 ? ", com apoio" : ""}</em></label>
            {why && <dl className="shift-plan-why" aria-label={`Por que ${person.get(change.person)?.name} vai para ${machine.get(change.to)?.name}`}>
              <div data-kind="post" data-cause={why.cause}><dt>{why.cause === "absent" ? <UserX className="size-4" aria-hidden="true" /> : <UsersRound className="size-4" aria-hidden="true" />}Por que {machine.get(change.to)?.name}</dt><dd>{why.post}</dd></div>
              <div data-kind="person"><dt><UserRoundCheck className="size-4" aria-hidden="true" />Por que {person.get(change.person)?.name}</dt><dd>{why.person}</dd></div>
            </dl>}</li>); })}</ul>
        {after && gain < 0.5 && <p className="shift-plan-note">Estas trocas equilibram as etapas, mas a linha só sobe quando entrar gente em {needs.map((need) => stageLabel(need.stage_code)).join(", ")}.</p>}
        {onOpenAssembly && <Button type="button" variant="outline" className="w-full" onClick={() => onOpenAssembly(chosen)}><LayoutGrid className="size-4" aria-hidden="true" />Ver na montagem do turno</Button>}
        {canManage && <Button type="button" className="w-full" disabled={!chosen.length || busy !== null || !after} onClick={apply}>{busy === "apply" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <UserRoundCheck className="size-4" aria-hidden="true" />}Aplicar {chosen.length === 1 ? "a troca" : `as ${chosen.length} trocas`} só neste turno</Button>}
      </> : <p className="shift-plan-note" data-empty="true">{missing ? "Nenhuma troca entre as pessoas do turno aumenta a linha sem parar outra etapa." : "A escala de hoje já é a melhor com as pessoas do turno."}</p>}
      {missing > 0 && <div className="shift-plan-missing"><strong>{missing === 1 ? "Falta" : "Faltam"} {people(missing)} para bater a meta</strong><ul>{needs.map((need) => <li key={need.stage_code}><VisualIcon category="cell" name={stageLabel(need.stage_code)} className="size-6 rounded-md" />{stageLabel(need.stage_code)}<b>{need.people}</b></li>)}</ul></div>}
      {moves.length > 0 && <div className="shift-plan-done"><header><strong>Remanejados neste turno</strong>{canManage && moves.length > 1 && <button type="button" disabled={busy !== null} onClick={() => undo(moves)}>Desfazer todas</button>}</header>
        <ul>{moves.map((move) => <li key={move.id}><span><strong>{move.operator_name}</strong><small>{move.from_machine_name ?? "sem posto"} <ArrowRight className="inline size-3" aria-label="para" /> {move.to_machine_name}</small></span>
          {canManage && <Button type="button" size="sm" variant="ghost" disabled={busy !== null} aria-label={`Desfazer a troca de ${move.operator_name}`} onClick={() => undo([move])}><Undo2 className="size-4" aria-hidden="true" />Desfazer</Button>}</li>)}</ul></div>}
    </section>
  );
}
