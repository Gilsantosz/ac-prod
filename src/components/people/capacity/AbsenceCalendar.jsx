import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { capacityUrl } from "@/lib/capacityEngineNavigation";
import { toast } from "sonner";
import { CalendarRange, ChevronLeft, ChevronRight, ExternalLink, Loader2, X } from "lucide-react";
import "./capacityEngine.css";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/people/PeopleShared";
import {
  ABSENCE_BY_KEY,
  ABSENCE_BY_KIND,
  ABSENCE_KINDS,
  absencesByOperatorDay,
  addDaysIso,
  buildAbsencePayload,
  calendarImpact,
  dayRange,
  executeCapacityCommand,
  fetchCapacityCalendar,
  formatNumber,
  mondayOf,
  newId,
  stageLabel,
  todayIso,
} from "@/lib/capacityEngineService";

const DAYS_SHOWN = 14;
const WEEKDAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dayLabel = (iso) => `${WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const shortDate = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
// Cada tipo tem uma só origem. Férias: Planejamento de férias. Faltas, atrasos, saídas, atestados e afastamentos:
// apontamentos de absenteísmo (página Ausências e relatório diário). O calendário mostra o que veio de lá e leva até lá;
// só folga e treinamento, que não existem nos apontamentos, são lançados aqui.
const VACATIONS = { path: "/ferias", create: "ferias", name: "Planejamento de férias", action: "Planejar férias" };
const ABSENTEEISM = { path: "/ausencias", create: "ausencia", name: "apontamentos de absenteísmo", action: "Registrar ausência" };
const ABSENTEEISM_TYPE = { falta: "falta", atestado: "falta", atraso: "falta_parcial", falta_parcial: "falta_parcial", saida_antecipada: "falta_parcial", afastamento: "afastamento" };
export const sourceOfKind = (kind) => (kind === "ferias" ? VACATIONS : ABSENTEEISM_TYPE[kind] ? ABSENTEEISM : null);
export const LOCAL_KINDS = ABSENCE_KINDS.filter((k) => !sourceOfKind(k.kind));

/** Endereço da tela de origem do tipo: para registrar (create) ou para conferir o registro. */
export function sourcePageUrl({ kind, operatorId, sectorId, date, create = false } = {}) {
  const source = sourceOfKind(kind);
  if (!source) return null;
  const params = new URLSearchParams();
  if (create) params.set("novo", source.create);
  if (operatorId) params.set("operator", operatorId);
  if (source === ABSENTEEISM && date) {
    if (create) { params.set("dia", date); params.set("tipo", ABSENTEEISM_TYPE[kind]); }
    else { params.set("from", date); params.set("to", date); }
  }
  if (sectorId) params.set("sector", sectorId);
  return `${source.path}?${params}`;
}
const joinLabels = (labels) => (labels.length > 1 ? `${labels.slice(0, -1).join(", ")} ou ${labels[labels.length - 1]}` : labels[0] ?? "");

/** Quantas ausências de cada tipo aparecem no período e quem tem alguma dos tipos escolhidos. */
export function summarizeAbsenceKinds(cells, kinds = new Set()) {
  const ids = new Map();
  const operators = new Set();
  for (const [key, list] of cells) {
    for (const absence of list) {
      if (!ids.has(absence.kind)) ids.set(absence.kind, new Set());
      ids.get(absence.kind).add(absence.id);
      if (kinds.has(absence.kind)) operators.add(key.slice(0, key.lastIndexOf("|")));
    }
  }
  return { counts: new Map([...ids].map(([kind, set]) => [kind, set.size])), operators };
}

// Pessoas agrupadas pela etapa da máquina em que estão na escala de hoje.
export function groupOperatorsByStage(state, today = todayIso()) {
  const typeStage = new Map((state.machine_types ?? []).map((t) => [t.id, { code: t.stage_code, order: t.stage_order ?? 99 }]));
  const machineStage = new Map((state.machines ?? []).map((m) => [m.machine_id, typeStage.get(m.machine_type_id)]));
  const stageOf = new Map();
  for (const s of state.staffing ?? []) {
    if (s.valid_from > today || (s.valid_until && s.valid_until < today)) continue;
    const stage = machineStage.get(s.machine_id);
    if (stage && !stageOf.has(s.operator_id)) stageOf.set(s.operator_id, stage);
  }
  const groups = new Map();
  for (const op of state.operators ?? []) {
    const stage = stageOf.get(op.id) ?? { code: null, order: 999 };
    const key = stage.code ?? "_sem";
    if (!groups.has(key)) groups.set(key, { code: stage.code, order: stage.order, label: stage.code ? stageLabel(stage.code) : "Sem máquina na escala", operators: [] });
    groups.get(key).operators.push(op);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, operators: g.operators.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) }))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, "pt-BR"));
}

export default function AbsenceCalendar({ state, scopeKey }) {
  const [from, setFrom] = useState(() => mondayOf(todayIso()));
  const [selected, setSelected] = useState(null); // { operatorId, date }
  const [draft, setDraft] = useState(null);
  const [detail, setDetail] = useState(null);
  const [routing, setRouting] = useState(null); // { kind, operatorId, date }: tipo que se registra na tela de origem
  const [picking, setPicking] = useState(null);
  const [saving, setSaving] = useState(false);
  // Tipos marcados na legenda: com algum marcado, só aparecem as pessoas e as marcas desses tipos.
  const [kinds, setKinds] = useState(() => new Set());
  const requestRef = useRef({ fingerprint: null, id: null });
  const canManage = state.permissions?.manage === true;
  const canApprove = state.permissions?.approve === true;
  const days = useMemo(() => dayRange(from, DAYS_SHOWN), [from]);
  const to = days[days.length - 1];

  const calendar = useQuery({
    queryKey: ["capacity-engine", "calendar", ...scopeKey, from, to],
    queryFn: ({ signal }) => fetchCapacityCalendar({ from, to, signal }),
    staleTime: 30000,
    retry: false,
  });
  const timeZone = calendar.data?.timezone ?? "America/Sao_Paulo";
  const groups = useMemo(() => groupOperatorsByStage(state), [state]);
  const cells = useMemo(() => absencesByOperatorDay(calendar.data?.absences ?? [], days, timeZone), [calendar.data, days, timeZone]);
  const filtering = kinds.size > 0;
  const kindSummary = useMemo(() => summarizeAbsenceKinds(cells, kinds), [cells, kinds]);
  const shownGroups = useMemo(() => (filtering
    ? groups.map((g) => ({ ...g, operators: g.operators.filter((op) => kindSummary.operators.has(op.id)) })).filter((g) => g.operators.length)
    : groups), [filtering, groups, kindSummary]);
  const shownCount = shownGroups.reduce((sum, g) => sum + g.operators.length, 0);
  const kindLabels = ABSENCE_KINDS.filter((k) => kinds.has(k.kind)).map((k) => k.label);
  const toggleKind = (kind) => setKinds((current) => {
    const next = new Set(current);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    return next;
  });
  const dayTotals = useMemo(() => {
    const totals = new Map();
    for (const d of calendar.data?.days ?? []) {
      const t = totals.get(d.date) ?? { line: 0, nominal: 0, target: 0, hasTarget: true };
      t.line += Number(d.line_capacity ?? 0);
      t.nominal += Number(d.nominal_line ?? 0);
      if (d.target_line == null) t.hasTarget = false;
      else t.target += Number(d.target_line);
      totals.set(d.date, t);
    }
    return totals;
  }, [calendar.data]);
  const operatorsById = useMemo(() => new Map((state.operators ?? []).map((o) => [o.id, o])), [state.operators]);
  const shiftOf = (operatorId) => {
    const code = operatorsById.get(operatorId)?.shift_code ?? "T1";
    return (state.shift_templates ?? []).find((s) => s.code === code) ?? (state.shift_templates ?? [])[0];
  };

  function startDraft(kind, operatorId, date) {
    if (!canManage) return;
    const meta = ABSENCE_BY_KIND[kind];
    setDetail(null);
    setPicking(null);
    if (sourceOfKind(kind)) {
      setDraft(null);
      setRouting({ kind, operatorId, date });
      return;
    }
    setRouting(null);
    setDraft({ kind, operatorId, date, days: 1, minutes: meta.mode === "minutes" ? 30 : "", time: String(shiftOf(operatorId)?.starts ?? "06:00").slice(0, 5), note: "" });
  }

  function onCellKey(event, operatorId, date) {
    const meta = ABSENCE_BY_KEY[event.key.toUpperCase()];
    if (meta && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      startDraft(meta.kind, operatorId, date);
    }
  }

  async function saveDraft() {
    let payload;
    try {
      payload = buildAbsencePayload({ ...draft, id: undefined, shift: shiftOf(draft.operatorId) }, timeZone);
    } catch (error) {
      toast.error(error.message);
      return;
    }
    const fingerprint = JSON.stringify(payload);
    if (requestRef.current.fingerprint !== fingerprint) requestRef.current = { fingerprint, id: newId() };
    setSaving(true);
    const before = calendar.data?.days ?? [];
    try {
      await executeCapacityCommand({ entity: "absence", payload: { ...payload, id: newId() }, requestId: requestRef.current.id, workspace: state.workspace });
      requestRef.current = { fingerprint: null, id: null };
      const name = operatorsById.get(draft.operatorId)?.name ?? "Pessoa";
      const label = ABSENCE_BY_KIND[draft.kind].label;
      setDraft(null);
      const { data } = await calendar.refetch();
      const impact = calendarImpact(before, data?.days ?? []).filter((d) => d.loss > 0);
      const total = impact.reduce((sum, d) => sum + d.loss, 0);
      toast.success(
        total > 0
          ? `${label} de ${name}: menos ${formatNumber(total)} peças na linha (${impact.slice(0, 3).map((d) => `${shortDate(d.date)} ${d.shift_code}`).join(", ")}${impact.length > 3 ? "…" : ""}).`
          : `${label} de ${name} lançada. A linha não muda (a pessoa não está na escala ou a etapa não é gargalo).`,
      );
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function act(absence, operation, payload = {}) {
    setSaving(true);
    const before = calendar.data?.days ?? [];
    try {
      await executeCapacityCommand({ entity: "absence", operation, payload: { id: absence.id, ...payload }, expectedRevision: absence.revision, requestId: newId(), workspace: state.workspace });
      setDetail(null);
      const { data } = await calendar.refetch();
      const change = calendarImpact(before, data?.days ?? []).reduce((sum, d) => sum + d.loss, 0);
      toast.success(operation === "cancel" ? `Ausência cancelada${change < 0 ? `: a linha recupera ${formatNumber(-change)} peças` : ""}.` : `Ausência confirmada${change > 0 ? `: menos ${formatNumber(change)} peças na linha` : ""}.`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  const draftMeta = draft ? ABSENCE_BY_KIND[draft.kind] : null;
  return (
    <div className="space-y-3 pb-24">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" aria-label="Semana anterior" onClick={() => setFrom(addDaysIso(from, -7))}><ChevronLeft className="size-4" /></Button>
        <span className="text-sm font-medium tabular-nums">{shortDate(from)} a {shortDate(to)}</span>
        <Button size="sm" variant="outline" aria-label="Próxima semana" onClick={() => setFrom(addDaysIso(from, 7))}><ChevronRight className="size-4" /></Button>
        <Button size="sm" variant="ghost" onClick={() => setFrom(mondayOf(todayIso()))}>Hoje</Button>
        {calendar.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Atualizando" />}
        <ul className="capacity-legend ml-auto" aria-label="Filtrar por tipo de ausência">
          {ABSENCE_KINDS.map((k) => {
            const count = kindSummary.counts.get(k.kind) ?? 0;
            return (
              <li key={k.kind}>
                <button type="button" aria-pressed={kinds.has(k.kind)} onClick={() => toggleKind(k.kind)} aria-label={`${k.label} (${k.key}): ${count} no período`}
                  title={`${kinds.has(k.kind) ? "Tirar" : "Mostrar só"} ${k.label.toLowerCase()} (pode marcar vários tipos)`}>
                  <span aria-hidden="true" className={`inline-block size-2.5 rounded-full ${k.color}`} />
                  {k.label}
                  <kbd>{k.key}</kbd>
                  <span className="capacity-legend-count">{count}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {filtering && (
        <div className="capacity-filter-summary">
          <span role="status">{shownCount ? `${shownCount} pessoa(s) com ${joinLabels(kindLabels).toLowerCase()} de ${shortDate(from)} a ${shortDate(to)}` : `Ninguém com ${joinLabels(kindLabels).toLowerCase()} de ${shortDate(from)} a ${shortDate(to)}`}</span>
          <button type="button" onClick={() => setKinds(new Set())}>Mostrar todos os tipos</button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Toque nos tipos da legenda para ver só essas ausências; dá para marcar vários de uma vez.
        {" Faltas, atrasos, atestados e afastamentos vêm dos apontamentos de absenteísmo (Ausências e relatório diário); férias vêm do Planejamento de férias, e as que aguardam aprovação ficam tracejadas."}
        {canManage && " Toque num dia para escolher o tipo, ou tecle a letra dele: F, A, P, S, T e X abrem o registro em Ausências, V abre o Planejamento de férias, já com a pessoa e o dia; G (folga) e R (treinamento) são lançados aqui."}
      </p>

      {calendar.error ? (
        <Notice warning title="Não foi possível carregar o calendário" text={calendar.error.message} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[960px] border-collapse text-sm">
            <caption className="sr-only">Ausências por pessoa e dia</caption>
            <thead>
              <tr className="bg-muted/40">
                <th scope="col" className="sticky left-0 z-10 bg-muted p-2 text-left font-medium">Pessoa</th>
                {days.map((d) => <th key={d} scope="col" className={`p-1 text-center text-xs font-medium ${d === todayIso() ? "text-primary" : "text-muted-foreground"}`}>{dayLabel(d)}</th>)}
              </tr>
              <tr className="border-t border-border">
                <th scope="row" className="sticky left-0 z-10 bg-card p-2 text-left text-xs font-medium text-muted-foreground">Linha prevista{dayTotals.size && [...dayTotals.values()].some((t) => t.hasTarget) ? " × meta" : " × todos presentes"}</th>
                {days.map((d) => {
                  const t = dayTotals.get(d);
                  if (!t || (!t.line && !t.nominal)) return <td key={d} className="p-1 text-center text-xs text-muted-foreground">—</td>;
                  const goal = t.hasTarget && t.target ? t.target : t.nominal;
                  const short = goal > 0 && t.line < goal * 0.95;
                  return (
                    <td key={d} className={`p-1 text-center text-xs tabular-nums ${short ? "bg-destructive/10 font-semibold text-destructive" : ""}`} title={`Linha ${formatNumber(t.line)} de ${formatNumber(goal)} ${t.hasTarget ? "(meta)" : "(todos presentes)"}`}>
                      <Link className="block min-h-9 rounded-md px-1 py-0.5 hover:bg-primary/10 focus-visible:outline focus-visible:outline-2" to={capacityUrl({ date: d })} aria-label={`${dayLabel(d)}: linha ${formatNumber(t.line)} de ${formatNumber(goal)}. Abrir o painel do dia`}>
                        {t.line ? formatNumber(t.line) : "Parada"}
                        <span className="block font-normal text-muted-foreground">/ {formatNumber(goal)}</span>
                      </Link>
                    </td>
                  );
                })}
              </tr>
            </thead>
            {filtering && !shownCount && (
              <tbody><tr><td colSpan={days.length + 1} className="p-4 text-center text-sm text-muted-foreground">Nenhuma ausência desses tipos nestas duas semanas.</td></tr></tbody>
            )}
            {shownGroups.map((g) => (
              <tbody key={g.label}>
                <tr><th colSpan={days.length + 1} scope="colgroup" className="bg-muted/60 px-2 py-1 text-left text-xs font-semibold uppercase tracking-wide">{g.label}</th></tr>
                {g.operators.map((op) => (
                  <tr key={op.id} className="border-t border-border">
                    <th scope="row" className="sticky left-0 z-10 max-w-48 truncate bg-card p-2 text-left font-normal">{op.name}<span className="ml-1 text-xs text-muted-foreground">{op.shift_code}</span></th>
                    {days.map((d) => {
                      const all = cells.get(`${op.id}|${d}`) ?? [];
                      const list = filtering ? all.filter((a) => kinds.has(a.kind)) : all;
                      const isSel = selected?.operatorId === op.id && selected?.date === d;
                      return (
                        <td key={d} className="p-0.5">
                          <div
                            role="gridcell"
                            tabIndex={0}
                            aria-label={`${op.name}, ${dayLabel(d)}${list.length ? `: ${list.map((a) => ABSENCE_BY_KIND[a.kind]?.label ?? "ausência").join(", ")}` : ""}`}
                            aria-selected={isSel}
                            onFocus={() => setSelected({ operatorId: op.id, date: d })}
                            onClick={() => { setSelected({ operatorId: op.id, date: d }); setDraft(null); setRouting(null); setDetail(list[0] ?? null); setPicking(!list.length && canManage ? { operatorId: op.id, date: d } : null); }}
                            onKeyDown={(e) => onCellKey(e, op.id, d)}
                            className={`flex h-8 min-w-[3.25rem] items-center justify-center gap-0.5 rounded outline-none ${isSel ? "ring-2 ring-primary" : "focus-visible:ring-2 focus-visible:ring-primary"} ${list.length || canManage ? "cursor-pointer hover:bg-primary/10" : ""}`}
                          >
                            {list.map((a) => {
                              const meta = ABSENCE_BY_KIND[a.kind];
                              const tentative = a.status === "previa";
                              return (
                                <span key={a.id} className={`inline-flex size-6 items-center justify-center rounded text-[11px] font-bold ${meta ? meta.color : "bg-slate-400"} ${tentative ? "border-2 border-dashed border-foreground/60 opacity-60" : ""} text-white`}>
                                  {meta?.key ?? "•"}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {picking && (
        <section aria-label="Escolher o tipo de ausência" className="absence-picker">
          <header>
            <p><strong>{operatorsById.get(picking.operatorId)?.name ?? "Pessoa"}</strong><span>{dayLabel(picking.date)} · o que aconteceu?</span></p>
            <Button size="icon" variant="ghost" aria-label="Fechar" onClick={() => setPicking(null)}><X className="size-4" /></Button>
          </header>
          <div>{ABSENCE_KINDS.map((k) => (
            <button key={k.kind} type="button" onClick={() => startDraft(k.kind, picking.operatorId, picking.date)}>
              <span aria-hidden="true" className={k.color}>{k.key}</span>{k.label}
            </button>))}</div>
        </section>
      )}

      {routing && (() => {
        const source = sourceOfKind(routing.kind);
        const name = operatorsById.get(routing.operatorId)?.name ?? "Pessoa";
        const label = ABSENCE_BY_KIND[routing.kind]?.label ?? "Ausência";
        return (
          <section aria-label="Registrar na tela de origem" className="rounded-lg border border-primary/40 bg-card p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-start gap-2">
                <CalendarRange className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  <strong>{label} de {name} em {dayLabel(routing.date)}</strong> é registrada nos {source.name === "Planejamento de férias" ? "planos do Planejamento de férias, com saldo, período aquisitivo e aprovação" : "apontamentos de absenteísmo, a mesma base do relatório de ausências"}.
                  {" "}Depois de salva lá, aparece aqui e entra no cálculo da linha.
                </span>
              </p>
              <div className="flex gap-2">
                <Button asChild size="sm">
                  <Link to={sourcePageUrl({ kind: routing.kind, operatorId: routing.operatorId, sectorId: state.workspace?.id ?? state.sector_id, date: routing.date, create: true })}>
                    <ExternalLink className="size-4" />{source.action}
                  </Link>
                </Button>
                <Button size="sm" variant="ghost" aria-label="Fechar" onClick={() => setRouting(null)}><X className="size-4" /></Button>
              </div>
            </div>
          </section>
        );
      })()}

      {draft && (
        <section aria-label="Lançar ausência" className="rounded-lg border border-primary/50 bg-card p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{draftMeta.label} de {operatorsById.get(draft.operatorId)?.name} em {dayLabel(draft.date)}</h3>
            <Button size="sm" variant="ghost" aria-label="Fechar" onClick={() => setDraft(null)}><X className="size-4" /></Button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">Tipo
              <select className="mt-1 block h-9 rounded-md border border-border bg-background px-2" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value, days: draft.days || 1, minutes: ABSENCE_BY_KIND[e.target.value].mode === "minutes" ? draft.minutes || 30 : draft.minutes })}>
                {LOCAL_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
              </select>
            </label>
            <label className="text-sm">{draftMeta.mode === "days" ? "Início" : "Dia"}
              <input type="date" className="mt-1 block h-9 rounded-md border border-border bg-background px-2" value={draft.date} onChange={(e) => e.target.value && setDraft({ ...draft, date: e.target.value })} />
            </label>
            {draftMeta.mode === "days" ? (
              <label className="text-sm">Dias
                <input type="number" min="1" max="366" className="mt-1 block h-9 w-24 rounded-md border border-border bg-background px-2" value={draft.days} onChange={(e) => setDraft({ ...draft, days: e.target.value })} />
              </label>
            ) : (
              <>
                {draft.kind === "falta_parcial" && (
                  <label className="text-sm">A partir de
                    <input type="time" className="mt-1 block h-9 rounded-md border border-border bg-background px-2" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
                  </label>
                )}
                <label className="text-sm">Minutos
                  <input type="number" min="1" max="1440" className="mt-1 block h-9 w-24 rounded-md border border-border bg-background px-2" value={draft.minutes} onChange={(e) => setDraft({ ...draft, minutes: e.target.value })} />
                </label>
              </>
            )}
            <label className="min-w-48 flex-1 text-sm">Observação (opcional, sem CID)
              <input maxLength={280} className="mt-1 block h-9 w-full rounded-md border border-border bg-background px-2" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            </label>
            <Button onClick={saveDraft} disabled={saving}>{saving && <Loader2 className="size-4 animate-spin" />}Lançar</Button>
          </div>
          {draftMeta.mode === "days" && Number(draft.days) >= 1 && (
            <p className="mt-2 text-xs text-muted-foreground">
              De {shortDate(draft.date)} a {shortDate(addDaysIso(draft.date, Math.round(Number(draft.days)) - 1))}, volta em {shortDate(addDaysIso(draft.date, Math.round(Number(draft.days))))}.
              {["ferias", "folga"].includes(draft.kind) && !canApprove ? " Entra como prévia até um aprovador confirmar." : ""}
            </p>
          )}
        </section>
      )}

      {detail && (
        <section aria-label="Ausência selecionada" className="rounded-lg border border-border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p>
              <strong>{ABSENCE_BY_KIND[detail.kind]?.label ?? "Ausência"}</strong> de {detail.operator_name}: {new Date(detail.starts_at).toLocaleString("pt-BR", { timeZone, dateStyle: "short", timeStyle: "short" })} até {new Date(detail.ends_at).toLocaleString("pt-BR", { timeZone, dateStyle: "short", timeStyle: "short" })}
              {detail.status === "previa" && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">prévia</span>}
              {detail.imported && <span className="ml-2 text-xs text-muted-foreground">({detail.kind === "ferias" ? "do Planejamento de férias" : "dos apontamentos de absenteísmo"})</span>}
              {detail.note && <span className="block text-xs text-muted-foreground">{detail.note}</span>}
            </p>
            <div className="flex gap-2">
              {detail.imported ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={sourcePageUrl({ kind: detail.kind, operatorId: detail.operator_id, sectorId: state.workspace?.id ?? state.sector_id, date: selected?.date })}>
                    <ExternalLink className="size-4" />
                    {detail.kind === "ferias" ? (detail.status === "previa" ? "Aprovar no Planejamento de férias" : "Abrir no Planejamento de férias") : "Abrir nos apontamentos de absenteísmo"}
                  </Link>
                </Button>
              ) : (
                <>
                  {canApprove && detail.status === "previa" && <Button size="sm" disabled={saving} onClick={() => act(detail, "save", { status: "confirmada", kind: detail.kind })}>Confirmar</Button>}
                  {canManage && <Button size="sm" variant="outline" disabled={saving} onClick={() => act(detail, "cancel")}>Cancelar ausência</Button>}
                </>
              )}
              <Button size="sm" variant="ghost" aria-label="Fechar" onClick={() => setDetail(null)}><X className="size-4" /></Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
