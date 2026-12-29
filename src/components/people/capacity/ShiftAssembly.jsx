import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Copy, FileText, GripVertical, Loader2, MessageCircle, RotateCcw, Share2, Sparkles, Undo2, UserPlus, UserX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import VisualIcon from "@/components/ui/VisualIcon";
import ExportReportMenu from "@/components/reports/ExportReportMenu";
import { useShiftPlan } from "@/hooks/useShiftPlan";
import { ABSENCE_BY_KIND, formatNumber, stageLabel } from "@/lib/capacityEngineService";
import { lineFlow } from "@/lib/capacityImpact";
import { EXTRA, MIN_LEVEL, headcount, levelFor, simulateShift, simulatedBoard, simulationBase, simulationEvents, suggestChanges } from "@/lib/capacitySimulation";
import { applyChanges, assemblyCoverage, assemblyStages, assemblyText, shiftAssembly, shiftName } from "@/lib/shiftAssembly";
import { createShiftAssemblyReport } from "@/lib/shiftAssemblyReport";

const FREE = "free";
const brDate = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const initials = (name) => String(name ?? "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
const levelText = (level) => (level == null ? "" : level >= 3 ? `nível ${level}` : level >= MIN_LEVEL ? `nível ${level}, com apoio` : level === 1 ? "nível 1, em treino" : "sem nível");

/**
 * Montagem do turno: arrastar pessoas entre os postos (ou tocar e escolher o posto, no celular e no teclado)
 * e ver na hora como a linha fica. É só simulação: nada é gravado. Compartilha e baixa em PDF a montagem
 * simulada e a definitiva (a escala do dia, com as ausências e os remanejamentos já gravados).
 */
export default function ShiftAssemblyDialog({ board, setup, sector, scopeKey, planReady = true, start = [], generatedBy = "", onClose }) {
  const escape = useRef(null), scroller = useRef(null);
  return (
    <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
      <DialogContent ref={scroller} className="assembly-dialog" onEscapeKeyDown={(event) => { if (escape.current?.()) event.preventDefault(); }}>
        <DialogHeader className="assembly-head">
          <DialogTitle>Montagem do turno · {shiftName(board.shift_code)}, {brDate(board.date)}</DialogTitle>
          <DialogDescription>Arraste as pessoas entre os postos para ver como a linha fica. No celular, toque na pessoa e depois no posto. É só simulação: nada muda na escala nem na coleta.</DialogDescription>
        </DialogHeader>
        <AssemblyLoader board={board} setup={setup} sector={sector} scopeKey={scopeKey} planReady={planReady} start={start} generatedBy={generatedBy} escape={escape} scroller={scroller} />
      </DialogContent>
    </Dialog>
  );
}

function AssemblyLoader({ board, setup, planReady, scopeKey, ...rest }) {
  const context = useShiftPlan({ board, setup, scopeKey, planReady });
  const base = useMemo(() => {
    if (!context.data) return null;
    const moved = new Set(context.data.moves.map((move) => move.operator_id));
    const value = simulationBase({ board, setup: { ...setup, staffing: context.data.staffing }, absent: context.data.absent });
    // Como no plano automático: quem já foi remanejado hoje não entra na sugestão (mas pode ser arrastado).
    return { ...value, people: value.people.map((person) => (moved.has(person.id) ? { ...person, split: true } : person)) };
  }, [context.data, board, setup]);
  const original = useMemo(() => (base ? shiftAssembly(base, context.data) : null), [base, context.data]);
  if (context.isLoading || (!base && !context.error)) return <p role="status" className="assembly-status"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Montando o turno com a escala do dia…</p>;
  if (context.error || !base) return <p role="alert" className="assembly-status text-destructive">Não foi possível montar o turno. {context.error?.message}</p>;
  return <AssemblyBoard board={board} setup={setup} scopeKey={scopeKey} base={base} original={original} kinds={context.kinds} {...rest} />;
}

/** Arrastar com o mouse (depois de 6 px) ou com o dedo (segurando um instante, para não brigar com a rolagem). */
function useDragMove(onDrop, scroller) {
  const [drag, setDrag] = useState(null);
  const live = useRef(null), ghost = useRef(null), dropped = useRef(0), handler = useRef(onDrop);
  handler.current = onDrop;
  useEffect(() => () => live.current?.cleanup(), []);
  const targetAt = (x, y) => document.elementFromPoint(x, y)?.closest?.("[data-drop]")?.dataset.drop ?? null;

  function onPointerDown(event, item) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    live.current?.cleanup();
    const touch = event.pointerType !== "mouse";
    const s = { x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY, active: false, over: null, frame: 0, timer: 0 };
    const place = () => { if (ghost.current) ghost.current.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -130%) rotate(-2deg)`; };
    const scroll = () => {
      const box = scroller.current?.getBoundingClientRect();
      if (box && s.y < box.top + 72) scroller.current.scrollTop -= 14;
      else if (box && s.y > box.bottom - 72) scroller.current.scrollTop += 14;
      const over = targetAt(s.x, s.y);
      if (over !== s.over) { s.over = over; setDrag((current) => current && { ...current, over }); }
      place();
      s.frame = requestAnimationFrame(scroll);
    };
    const begin = () => { s.active = true; s.over = targetAt(s.x, s.y); navigator.vibrate?.(12); setDrag({ item, over: s.over, x: s.x, y: s.y }); s.frame = requestAnimationFrame(scroll); };
    const move = (e) => {
      s.x = e.clientX; s.y = e.clientY;
      if (s.active) return;
      const far = Math.hypot(s.x - s.x0, s.y - s.y0);
      if (touch && far > 10) cleanup(); // está rolando a tela
      else if (!touch && far > 6) begin();
    };
    const up = () => { const { active, over } = s; cleanup(); if (active) { dropped.current = Date.now(); handler.current(item, over); } };
    const block = (e) => { if (s.active) e.preventDefault(); };
    function cleanup() {
      clearTimeout(s.timer); cancelAnimationFrame(s.frame);
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", cleanup); window.removeEventListener("touchmove", block);
      live.current = null; setDrag(null);
    }
    s.cleanup = cleanup; live.current = s;
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", cleanup); window.addEventListener("touchmove", block, { passive: false });
    if (touch) s.timer = setTimeout(begin, 260);
  }
  return { drag, ghost, onPointerDown, justDropped: () => Date.now() - dropped.current < 400 };
}

let sequence = 0;
const changeId = () => { sequence += 1; return `m${Date.now().toString(36)}${sequence}`; };

function AssemblyBoard({ board, setup, sector, scopeKey, base, original, kinds, start, generatedBy, escape, scroller }) {
  const [changes, setChanges] = useState(start);
  const [history, setHistory] = useState([]);
  const [picked, setPicked] = useState(null);
  const [message, setMessage] = useState(start.length ? `${start.length} ${start.length === 1 ? "troca do plano automático" : "trocas do plano automático"} na simulação.` : "");
  const [manualText, setManualText] = useState(null);
  const names = useMemo(() => new Map([...(setup?.operators ?? []).map((item) => [item.id, item.name]), ...base.people.map((item) => [item.id, item.name])]), [setup, base]);
  const machineById = useMemo(() => new Map(base.machines.map((item) => [item.id, item])), [base]);
  const machineNames = useMemo(() => new Map(base.machines.map((item) => [item.id, item.name])), [base]);
  const current = useMemo(() => applyChanges(original, changes), [original, changes]);
  const events = simulationEvents(base, changes);
  // A mesma conta do banco que confere o plano automático (cap_simulate_v1, só leitura).
  const check = useQuery({
    queryKey: ["capacity-engine", "simulation", ...scopeKey, sector.id, base.date, base.shift, JSON.stringify(base.fractions), JSON.stringify(events)],
    queryFn: ({ signal }) => simulateShift({ sector: sector.id, base, changes, signal }),
    enabled: events.length > 0, staleTime: 60000, retry: false,
  });
  const checked = events.length > 0 && check.data ? check.data.after?.stages ?? null : null;
  const after = useMemo(() => simulatedBoard(board, base, changes, checked), [board, base, changes, checked]);
  const flowBefore = useMemo(() => lineFlow(board), [board]), flowAfter = useMemo(() => lineFlow(after), [after]);
  const coverBefore = assemblyCoverage(board), coverAfter = assemblyCoverage(after);
  const count = useMemo(() => headcount(base, changes), [base, changes]);
  const moved = new Set(changes.flatMap((change) => [change.from, change.to]).filter(Boolean));
  const nameOf = (entry) => (String(entry.person).startsWith(EXTRA) ? "Pessoa a mais" : names.get(entry.person) ?? "Pessoa");

  function commit(next, text) { setHistory((list) => [...list, changes]); setChanges(next); setMessage(text); setPicked(null); }
  function move(item, to) {
    if (!item || to === undefined || to === null) return;
    const target = to === FREE ? null : to;
    if ((item.from ?? null) === target) { setPicked(null); return; }
    const label = target ? machineNames.get(target) : "sem posto";
    if (item.person === EXTRA) {
      if (!target) { setPicked(null); return; }
      return commit([...changes, { id: changeId(), person: EXTRA, from: null, to: target, fraction: 1 }], `Pessoa a mais em ${label}.`);
    }
    if (String(item.person).startsWith(EXTRA)) {
      const id = String(item.person).slice(EXTRA.length + 1);
      const next = target ? changes.map((change) => (change.id === id ? { ...change, to: target } : change)) : changes.filter((change) => change.id !== id);
      return commit(next, target ? `Pessoa a mais em ${label}.` : "Pessoa a mais retirada da simulação.");
    }
    // Quem volta para onde estava desfaz a própria mudança: a lista guarda só o caminho de cada pessoa.
    const prior = changes.findLastIndex((change) => change.person === item.person && change.to === (item.from ?? null));
    let next = [...changes, { id: changeId(), person: item.person, from: item.from ?? null, to: target, fraction: item.fraction ?? 1 }];
    if (prior >= 0) {
      const merged = { ...changes[prior], to: target };
      next = merged.from === merged.to ? changes.filter((_, index) => index !== prior) : changes.map((change, index) => (index === prior ? merged : change));
    }
    commit(next, `${names.get(item.person)} ${target ? `foi para ${label}` : "ficou sem posto"}.`);
  }
  const { drag, ghost, onPointerDown, justDropped } = useDragMove(move, scroller);
  const holding = drag?.item ?? picked;
  escape.current = () => { if (!picked) return false; setPicked(null); setMessage("Seleção cancelada."); return true; };

  const undo = () => { const previous = history.at(-1); if (!previous) return; setHistory((list) => list.slice(0, -1)); setChanges(previous); setPicked(null); setMessage("Última mudança desfeita."); };
  const reset = () => commit([], "Montagem de volta à escala do dia.");
  function automatic() {
    const next = suggestChanges(base, changes), added = next.length - changes.length;
    if (added) commit(next, `${added} ${added === 1 ? "troca sugerida" : "trocas sugeridas"} pelo plano automático.`);
    else setMessage("O plano automático não acha troca que aumente a linha com estas pessoas.");
  }
  const pick = (item) => { if (justDropped()) return; setPicked((value) => (value?.key === item.key ? null : item)); setMessage(picked?.key === item.key ? "" : `${item.name} selecionada. Escolha o posto de destino.`); };

  // Relatório e mensagem das duas montagens.
  const view = (kind) => (kind === "simulada" ? { board: after, assembly: current, flow: flowAfter } : { board, assembly: original, flow: flowBefore });
  const reportFor = (kind) => createShiftAssemblyReport({ kind, setup, base, ...view(kind), flowToday: flowBefore, changes, names, machineNames, generatedBy });
  const textFor = (kind) => { const shown = view(kind); return assemblyText({ sectorName: sector.name, board: shown.board, assembly: shown.assembly, flowBefore, flowAfter: shown.flow, changes, names, machineNames, simulated: kind === "simulada" }); };
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast.success("Montagem copiada. Cole na conversa."); setManualText(null); }
    catch { setManualText(text); }
  }
  async function shareText(kind) {
    const text = textFor(kind);
    if (navigator.share) {
      try { await navigator.share({ title: "Montagem do turno", text }); return; } catch (error) { if (error?.name === "AbortError") return; }
    }
    await copy(text);
  }
  async function sharePdf(kind) {
    try {
      const { exportReport } = await import("@/lib/reports/reportEngine");
      const report = reportFor(kind);
      const result = await exportReport(report, "pdf", { download: false });
      if (!result?.buffer) throw new Error("Não foi possível gerar o PDF.");
      const file = new File([result.buffer], result.filename, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) { await navigator.share({ title: report.title, text: report.subtitle, files: [file] }); return; }
      const url = URL.createObjectURL(file), anchor = document.createElement("a");
      anchor.href = url; anchor.download = file.name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast.info("PDF baixado. Anexe na conversa de sua preferência.");
    } catch (error) { if (error?.name !== "AbortError") toast.error(error.message); }
  }

  const stageMap = new Map(flowAfter.stages.map((stage) => [stage.stage_code, stage])), todayMap = new Map(flowBefore.stages.map((stage) => [stage.stage_code, stage]));
  const weakest = (flow) => flow.stages.filter((stage) => stage.pieces != null).sort((a, b) => a.pieces - b.pieces)[0]?.stage_code;
  const changed = changes.length > 0, goal = flowAfter.goal ?? flowBefore.goal;
  const lineUp = (flowAfter.line ?? 0) - (flowBefore.line ?? 0);

  return (
    <div className={drag ? "assembly-root assembly-dragging" : "assembly-root"}>
      {/* No celular o resumo completo rola junto; fica presa só esta linha, para ver a conta enquanto move as pessoas. */}
      <div className="assembly-mini" aria-hidden="true">
        <span><small>Linha</small>{changed && Math.abs(lineUp) >= 0.5 && <s>{formatNumber(flowBefore.line)}</s>}<strong data-trend={changed && Math.abs(lineUp) >= 0.5 ? (lineUp > 0 ? "up" : "down") : undefined}>{flowAfter.line == null ? "—" : formatNumber(flowAfter.line)}</strong></span>
        <span><small>Gargalo</small><strong>{weakest(flowAfter) ? stageLabel(weakest(flowAfter)) : "—"}</strong></span>
        <button type="button" disabled={!history.length} onClick={undo} tabIndex={-1}><Undo2 className="size-4" />Desfazer</button>
      </div>
      <div className="assembly-sticky">
        <dl className="assembly-summary" aria-live="polite">
          <div data-trend={changed && Math.abs(lineUp) >= 0.5 ? (lineUp > 0 ? "up" : "down") : undefined}><dt>Linha do turno</dt>
            <dd>{changed && Math.abs(lineUp) >= 0.5 && <><s>{formatNumber(flowBefore.line)}</s><ArrowRight className="size-4" aria-label="passa para" /></>}<strong>{flowAfter.line == null ? "—" : formatNumber(flowAfter.line)}</strong><span>peças</span>
              <small>{goal ? `Meta da linha: ${formatNumber(goal)}` : "Sem meta da linha"}{changed && !checked ? " · estimativa" : ""}</small></dd></div>
          <div><dt>Gargalo</dt><dd>{changed && weakest(flowBefore) !== weakest(flowAfter) && <><s>{stageLabel(weakest(flowBefore))}</s><ArrowRight className="size-4" aria-label="passa para" /></>}<strong className="assembly-summary-text">{weakest(flowAfter) ? stageLabel(weakest(flowAfter)) : "—"}</strong><small>A etapa mais fraca segura a linha</small></dd></div>
          <div data-trend={changed && coverAfter.covered !== coverBefore.covered ? (coverAfter.covered > coverBefore.covered ? "up" : "down") : undefined}><dt>Postos completos</dt>
            <dd>{changed && coverAfter.covered !== coverBefore.covered && <><s>{coverBefore.covered}</s><ArrowRight className="size-4" aria-label="passa para" /></>}<strong>{coverAfter.covered}</strong><span>de {coverAfter.posts}</span><small>{coverAfter.empty.length ? `${coverAfter.empty.length} sem ninguém` : "Todos com gente"}</small></dd></div>
          <div><dt>Mudanças</dt><dd><strong>{changes.length}</strong><small>{changed ? `${current.free.length} sem posto · ${new Set(current.absent.map((item) => item.person)).size} ausentes` : "A montagem é a escala do dia"}</small></dd></div>
        </dl>
        <div className="assembly-toolbar">
          <span className="assembly-badge">{changed ? "Simulação: nada é gravado" : "Escala do dia"}</span>
          <span className="assembly-check" role="status">{!changed ? "" : check.isFetching ? <><Loader2 className="size-3.5 animate-spin" aria-hidden="true" />Conferindo no banco…</> : checked ? <><CheckCircle2 className="size-3.5" aria-hidden="true" />Conferido no banco</> : check.error ? "Estimativa: o banco não conferiu agora" : null}</span>
          <span className="assembly-spacer" />
          <Button type="button" size="sm" variant="outline" className="h-9" disabled={!history.length} onClick={undo}><Undo2 className="size-4" aria-hidden="true" />Desfazer</Button>
          <Button type="button" size="sm" variant="outline" className="h-9" disabled={!changed} onClick={reset}><RotateCcw className="size-4" aria-hidden="true" />Voltar ao original</Button>
          <Button type="button" size="sm" variant="outline" className="h-9" onClick={automatic}><Sparkles className="size-4" aria-hidden="true" />Plano automático</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" size="sm" className="h-9"><Share2 className="size-4" aria-hidden="true" />Compartilhar</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-1rem)]">
              {[["simulada", "Montagem simulada", "Com as mudanças desta tela"], ["definitiva", "Montagem definitiva", "Escala do dia, com ausências e remanejamentos gravados"]].map(([kind, label, description], index) => (
                <DropdownMenuGroup key={kind} aria-label={label}>
                  {index > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>{label}<span className="block text-[11px] font-normal text-muted-foreground">{kind === "simulada" && !changed ? "Faça uma mudança para compartilhar" : description}</span></DropdownMenuLabel>
                  <DropdownMenuItem disabled={kind === "simulada" && !changed} onSelect={() => shareText(kind)}><MessageCircle className="size-4" aria-hidden="true" />Enviar mensagem</DropdownMenuItem>
                  <DropdownMenuItem disabled={kind === "simulada" && !changed} onSelect={() => sharePdf(kind)}><FileText className="size-4" aria-hidden="true" />Enviar PDF</DropdownMenuItem>
                  <DropdownMenuItem disabled={kind === "simulada" && !changed} onSelect={() => copy(textFor(kind))}><Copy className="size-4" aria-hidden="true" />Copiar mensagem</DropdownMenuItem>
                </DropdownMenuGroup>))}
            </DropdownMenuContent>
          </DropdownMenu>
          <ExportReportMenu className="h-9 px-3 text-sm" formats={["pdf", "xlsx"]} reportGroups={[
            { id: "simulada", label: "Montagem simulada", description: "Com as mudanças desta tela", disabled: !changed, getReport: () => reportFor("simulada") },
            { id: "definitiva", label: "Montagem definitiva", description: `Escala de ${brDate(board.date)}, com ausências e remanejamentos gravados`, getReport: () => reportFor("definitiva") },
          ]} />
        </div>
        {message && <p className="assembly-message" role="status">{message}</p>}
        {manualText && <div className="assembly-manual"><p>O navegador não deixou copiar. Selecione o texto e copie:</p><textarea readOnly value={manualText} aria-label="Texto da montagem" rows={6} onFocus={(event) => event.target.select()} /><Button type="button" size="sm" variant="ghost" onClick={() => setManualText(null)}>Fechar</Button></div>}
      </div>

      <div className="assembly-body">
        <aside className="assembly-pool" aria-label="Pessoas fora dos postos">
          <section className="assembly-lane" data-drop={FREE} data-over={drag?.over === FREE}>
            <h4>Sem posto hoje <b>{current.free.length}</b></h4>
            <p>Arraste para cá para tirar alguém do posto.</p>
            <ul className="assembly-chips">{current.free.map((entry) => { const item = { key: `free|${entry.person}`, person: entry.person, from: null, fraction: 1, name: nameOf(entry) }; return (
              <li key={item.key}><PersonChip item={item} entry={entry} picked={picked?.key === item.key} lifted={drag?.item.key === item.key} onPick={pick} onPointerDown={onPointerDown} /></li>); })}
              {!current.free.length && <li className="assembly-none">Todos do turno estão em algum posto.</li>}</ul>
            {holding && holding.from && <button type="button" className="assembly-drop-here" onClick={() => move(holding, FREE)}>Deixar {holding.name} sem posto</button>}
          </section>
          <section className="assembly-lane">
            <h4><UserPlus className="size-4" aria-hidden="true" />Pessoa a mais</h4>
            <p>Reposição ou contratação: arraste para o posto que precisa.</p>
            <PersonChip item={{ key: "extra", person: EXTRA, from: null, fraction: 1, name: "Pessoa a mais" }} entry={{ person: EXTRA, source: "extra" }} tag="" picked={picked?.key === "extra"} lifted={drag?.item.key === "extra"} onPick={pick} onPointerDown={onPointerDown} />
          </section>
          <section className="assembly-lane" data-tone="absent">
            <h4><UserX className="size-4" aria-hidden="true" />Ausentes no turno <b>{new Set(current.absent.map((item) => item.person)).size}</b></h4>
            {current.absent.length ? <ul className="assembly-absent-list">{current.absent.map((entry) => (
              <li key={`${entry.person}|${entry.machine}`}><span className="assembly-avatar" aria-hidden="true">{initials(names.get(entry.person))}</span><span><strong>{names.get(entry.person)}</strong><small>{machineNames.get(entry.machine)} · {ABSENCE_BY_KIND[kinds.get(entry.person)]?.label ?? "ausência lançada"}</small></span></li>))}</ul>
              : <p>Ninguém da escala com ausência lançada neste turno.</p>}
          </section>
        </aside>

        <div className="assembly-stages">
          {assemblyStages(board).map((code) => {
            const stage = stageMap.get(code), today = todayMap.get(code), posts = base.machines.filter((item) => item.stage === code);
            const bottleneck = weakest(flowAfter) === code;
            return (
              <section key={code} className="assembly-stage" data-state={stage?.reason ?? "outside"} data-bottleneck={bottleneck} aria-label={stageLabel(code)}>
                <header><VisualIcon category="cell" name={stageLabel(code)} className="size-9 rounded-xl" />
                  <div><h4>{stageLabel(code)}{bottleneck && <span className="assembly-tag">gargalo</span>}</h4>
                    <p>{stage?.pieces == null ? (stage ? "Sem capacidade cadastrada: fica fora da conta" : "Não entra na linha destes lotes")
                      : <>passa {today?.pieces != null && Math.abs(today.pieces - stage.pieces) >= 0.5 && <s>{formatNumber(today.pieces)}</s>} <strong>{formatNumber(stage.pieces)}</strong>{goal && stage.pieces < goal - 0.5 ? ` de ${formatNumber(goal)}` : ""} peças{goal && stage.pieces >= goal - 0.5 ? ` · passa a meta de ${formatNumber(goal)}` : ""}</>}</p></div></header>
                <div className="assembly-posts">{posts.map((post) => (
                  <PostCard key={post.id} post={post} list={current.slots.get(post.id) ?? []} absent={current.absent.filter((entry) => entry.machine === post.id)} people={count.get(post.id) ?? 0}
                    changed={moved.has(post.id)} over={drag?.over === post.id} dragging={Boolean(drag)} holding={picked} level={holding && holding.person !== EXTRA && !String(holding.person).startsWith(EXTRA) ? levelFor(base, holding.person, machineById.get(post.id)) : null}
                    nameOf={nameOf} names={names} picked={picked} drag={drag} onPick={pick} onPointerDown={onPointerDown} onMoveHere={() => move(holding, post.id)} />))}</div>
              </section>);
          })}
        </div>
      </div>

      {picked && <div className="assembly-picked" role="status"><span><strong>{picked.name}</strong> selecionada. Toque no posto de destino ou em “Sem posto hoje”.</span>
        <Button type="button" size="sm" variant="secondary" onClick={() => { setPicked(null); setMessage("Seleção cancelada."); }}><X className="size-4" aria-hidden="true" />Cancelar</Button></div>}
      {drag && <div ref={ghost} className="assembly-ghost" aria-hidden="true" style={{ transform: `translate(${drag.x}px, ${drag.y}px) translate(-50%, -130%) rotate(-2deg)` }}><span className="assembly-avatar">{initials(drag.item.name)}</span>{drag.item.name}</div>}
    </div>
  );
}

function PersonChip({ item, entry, picked, lifted, onPick, onPointerDown, tag }) {
  const note = tag ?? (entry.source === "remanejado" ? "remanejado hoje" : entry.source === "simulado" ? "simulado" : entry.source === "extra" ? "a mais" : entry.fraction < 0.999 ? `${Math.round(entry.fraction * 100)}%` : "");
  return (
    <button type="button" className="assembly-chip" data-source={entry.source} data-lifted={lifted} aria-pressed={picked}
      aria-label={`${item.name}${note ? `, ${note}` : ""}. ${picked ? "Selecionada: escolha o posto de destino." : "Arraste ou toque para mover."}`}
      onPointerDown={(event) => onPointerDown(event, item)} onClick={() => onPick(item)} onContextMenu={(event) => event.preventDefault()}>
      <span className="assembly-avatar" aria-hidden="true">{item.person === EXTRA ? "+" : initials(item.name)}</span>
      <span className="assembly-chip-name">{item.name}</span>{note && <small>{note}</small>}<GripVertical className="assembly-grip" aria-hidden="true" />
    </button>
  );
}

function PostCard({ post, list, absent, people, changed, over, dragging, holding, level, nameOf, names, picked, drag, onPick, onPointerDown, onMoveHere }) {
  const coverage = Math.min(1, people / post.crew), missing = Math.max(0, Math.ceil(post.crew - people - 0.001)), spare = people - post.crew;
  const state = people < 0.001 ? "empty" : missing ? "short" : spare > 0.001 ? "over" : "ok";
  const pill = state === "empty" ? "sem ninguém" : state === "short" ? `falta ${missing}` : state === "over" ? `sobra ${formatNumber(spare, spare % 1 ? 1 : 0)}` : "completo";
  const here = holding && holding.from === post.id;
  return (
    <article className="assembly-post" data-drop={post.id} data-state={state} data-over={over} data-changed={changed} aria-label={`${post.name}: ${pill}`}>
      <header><strong>{post.name}</strong><span className="assembly-pill" data-state={state}>{pill}</span></header>
      {dragging && over && level != null && <em className="assembly-level assembly-level-float" data-level={level >= 3 ? 3 : level >= MIN_LEVEL ? 2 : 0}>{levelText(level)}</em>}
      <span className="assembly-meter" aria-hidden="true"><i style={{ width: `${coverage * 100}%` }} /></span>
      <ul className="assembly-chips">
        {list.map((entry) => { const item = { key: `${post.id}|${entry.person}`, person: entry.person, from: post.id, fraction: entry.fraction, name: nameOf(entry) }; return (
          <li key={item.key}><PersonChip item={item} entry={entry} picked={picked?.key === item.key} lifted={drag?.item.key === item.key} onPick={onPick} onPointerDown={onPointerDown} /></li>); })}
        {absent.map((entry) => <li key={`a|${entry.person}`}><span className="assembly-absent" title="Ausente neste turno"><UserX className="size-3.5" aria-hidden="true" />{names.get(entry.person)}<small>ausente</small></span></li>)}
        {Array.from({ length: Math.min(missing, 4) }, (_, index) => <li key={`v${index}`}><span className="assembly-slot">vaga</span></li>)}
      </ul>
      {holding && !here && <button type="button" className="assembly-drop-here" onClick={onMoveHere}>
        <span>Colocar {holding.name} aqui</span>{level != null && <em className="assembly-level" data-level={level >= 3 ? 3 : level >= MIN_LEVEL ? 2 : 0}>{levelText(level)}</em>}</button>}
    </article>
  );
}
